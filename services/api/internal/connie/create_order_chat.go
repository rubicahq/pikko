package connie

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/rubicahq/pikko/services/api/internal/catalog"
	"github.com/rubicahq/pikko/services/api/internal/commerce"
	"github.com/rubicahq/pikko/services/api/internal/rbac"
)

var orderEmailPattern = regexp.MustCompile(`(?i)\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b`)
var orderBrandPattern = regexp.MustCompile(`(?i)\b(asics|salomon|nike|adidas|new balance|onitsuka|converse)\b`)
var orderWordPattern = regexp.MustCompile(`[a-z0-9]+`)

// chatCreateOrder resolves an explicit merchant order request across chat turns.
// It asks for ambiguous catalog options instead of inventing a model, EU size mapping, or delivery address.
func (s *Service) chatCreateOrder(ctx context.Context, cc CallContext, req ChatRequest, msgs []ChatMessage) (*ChatResponse, error) {
	if cc.AllowedTools != nil || s.Catalog == nil || s.Commerce == nil || s.DB == nil || len(msgs) == 0 {
		return nil, nil
	}
	start := -1
	for i := len(msgs) - 1; i >= 0; i-- {
		if msgs[i].Role != "user" {
			continue
		}
		q := strings.ToLower(msgs[i].Content)
		if (strings.Contains(q, "buat") || strings.Contains(q, "create")) && (strings.Contains(q, "order") || strings.Contains(q, "pesanan")) && orderEmailPattern.MatchString(q) {
			start = i
			break
		}
	}
	if start < 0 {
		return nil, nil
	}
	for _, message := range msgs[start+1:] {
		if message.Role == "assistant" && strings.Contains(message.Content, "Order berhasil dibuat:") {
			return nil, nil
		}
	}
	answer := func(text string, results ...CallResult) *ChatResponse {
		names := make([]string, 0, len(results))
		for _, result := range results {
			names = append(names, result.Name)
		}
		return &ChatResponse{Message: ChatMessage{Role: "assistant", Content: text}, ToolResults: results, ToolsUsed: uniqueStrings(names), AIConfigured: s.AIConfigured(), Mode: "order_assistant"}
	}
	if !rbac.HasPermission(cc.Role, rbac.PermOrdersWrite) {
		return answer("Akun ini belum memiliki izin membuat order."), nil
	}
	intent := msgs[start].Content
	emailAddr := strings.ToLower(orderEmailPattern.FindString(intent))
	brand := strings.ToLower(orderBrandPattern.FindString(intent))
	query := brand
	listArgs, _ := json.Marshal(map[string]any{"query": query, "status": "published", "limit": 100})
	listed := s.Call(ctx, cc, CallRequest{Name: "list_products", Arguments: listArgs})
	if !listed.OK {
		return answer("Katalog belum dapat diperiksa. Coba lagi nanti.", listed), nil
	}
	products, ok := listed.Result.(map[string]any)["products"].([]catalog.Product)
	if !ok || len(products) == 0 {
		return answer("Saya belum menemukan produk yang cocok di katalog toko ini. Sebutkan nama modelnya.", listed), nil
	}
	userText := ""
	for _, message := range msgs[start:] {
		if message.Role == "user" {
			userText += " " + message.Content
		}
	}
	product, tied := bestOrderProduct(products, userText)
	if tied || product == nil {
		choices := make([]string, 0, min(len(products), 5))
		for i, candidate := range products {
			if i >= 5 {
				break
			}
			choices = append(choices, candidate.Name)
		}
		return answer("Ada beberapa pilihan. Model mana yang dimaksud?\n- "+strings.Join(choices, "\n- "), listed), nil
	}
	productArgs, _ := json.Marshal(map[string]string{"product_id": product.ID.String()})
	detailed := s.Call(ctx, cc, CallRequest{Name: "get_product", Arguments: productArgs})
	if !detailed.OK {
		return answer("Detail model belum dapat dibuka.", listed, detailed), nil
	}
	detail, ok := detailed.Result.(map[string]any)["product"].(*catalog.Product)
	if !ok {
		return answer("Detail model belum tersedia.", listed, detailed), nil
	}
	results := []CallResult{listed, detailed}
	if detail.Status != "published" || detail.Availability != "available" || !detail.ReadyStockEligible {
		return answer("Model ini belum tersedia untuk order siap bayar. Pilih model lain.", results...), nil
	}
	var selected *catalog.Variant
	if len(detail.Variants) > 0 {
		selected = matchOrderVariant(detail.Variants, msgs[start:])
		if selected == nil {
			options := make([]string, 0, len(detail.Variants))
			for _, variant := range detail.Variants {
				if variant.Availability == "available" && (variant.StockQuantity == nil || *variant.StockQuantity > 0) {
					options = append(options, strings.TrimSpace(strings.TrimPrefix(variant.OptionKey, "Ukuran (cm)=")))
				}
			}
			if len(options) == 0 {
				return answer("Varian model ini sedang tidak tersedia.", results...), nil
			}
			return answer(fmt.Sprintf("%s tersedia dalam ukuran katalog %s. Permintaan EU 42 belum bisa saya samakan otomatis dengan ukuran cm. Pilih salah satu ukuran katalog yang pasti cocok, ya.", detail.Name, strings.Join(options, ", ")), results...), nil
		}
	}
	var customerName string
	err := s.DB.QueryRow(ctx, `SELECT name FROM customers WHERE store_id=$1 AND lower(email)=lower($2) LIMIT 1`, cc.StoreID, emailAddr).Scan(&customerName)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	if customerName == "" {
		for i := start + 1; i < len(msgs)-1; i++ {
			if msgs[i].Role == "assistant" && strings.Contains(msgs[i].Content, "Nama pelanggan") && msgs[i+1].Role == "user" {
				customerName = strings.TrimSpace(msgs[i+1].Content)
			}
		}
		if customerName == "" || strings.Contains(customerName, "@") || len(customerName) > 100 {
			return answer("Nama pelanggan untuk "+emailAddr+" siapa? Saya perlu nama yang benar untuk invoice.", results...), nil
		}
	}
	fulfillment, err := s.Commerce.GetFulfillmentSettings(ctx, cc.StoreID)
	if err != nil {
		return nil, err
	}
	method := matchOrderFulfillment(msgs[start:], fulfillment)
	if method == "" {
		options := []string{}
		if fulfillment.PickupEnabled {
			options = append(options, "ambil di toko")
		}
		if fulfillment.ShippingEnabled || fulfillment.FreeShippingEnabled {
			options = append(options, "kirim ke alamat")
		}
		if len(options) == 0 {
			return answer("Pengiriman toko ini belum diatur, jadi order belum bisa dibuat.", results...), nil
		}
		return answer("Untuk order ini, pilih "+strings.Join(options, " atau ")+". Jika dikirim, balas juga alamat dengan format `Alamat lengkap | Kota`.", results...), nil
	}
	var address *commerce.CheckoutAddress
	if method != "pickup" {
		address = matchOrderAddress(msgs[start:], customerName)
		if address == nil {
			return answer("Kirim alamat pelanggan dengan format `Alamat lengkap | Kota` agar saya bisa membuat order.", results...), nil
		}
	}
	line := commerce.CartLineInput{ProductID: detail.ID, Quantity: 1}
	if selected != nil {
		line.VariantID = &selected.ID
	}
	keySource := intent
	if req.ConversationID != nil {
		keySource = req.ConversationID.String()
	}
	idempotency := uuid.NewSHA1(uuid.NameSpaceURL, []byte(cc.StoreID.String()+":"+cc.UserID.String()+":"+keySource)).String()
	createArgs, _ := json.Marshal(commerce.CheckoutSubmitInput{Items: []commerce.CartLineInput{line}, CustomerName: customerName, CustomerEmail: emailAddr, FulfillmentMethod: method, ShippingAddress: address, IdempotencyKey: idempotency})
	created := s.Call(ctx, cc, CallRequest{Name: "create_doku_checkout_order", Arguments: createArgs})
	results = append(results, created)
	if !created.OK {
		return answer("Order belum dapat dibuat: "+created.Error+". Periksa pengaturan checkout atau coba lagi.", results...), nil
	}
	out, ok := created.Result.(map[string]any)
	if !ok {
		return answer("Order dibuat, tetapi hasil checkout belum dapat dibaca. Periksa daftar order.", results...), nil
	}
	orderNumber, _ := out["order_number"].(string)
	checkoutURL, _ := out["checkout_url"].(string)
	trackingURL, _ := out["tracking_url"].(string)
	invoiceNumber, _ := out["invoice_number"].(string)
	emailQueued, _ := out["customer_email_queued"].(bool)
	emailNote := "Email invoice belum masuk antrean; periksa layanan email."
	if emailQueued {
		emailNote = "Email invoice berisi link bayar sudah masuk antrean pengiriman ke " + emailAddr + "."
	}
	message := fmt.Sprintf("Order berhasil dibuat: **%s** untuk %s (%s).\n\nInvoice DOKU: **%s**.\n[Link pembayaran DOKU](%s) · [Lacak order](%s)\n\n%s", orderNumber, customerName, emailAddr, invoiceNumber, checkoutURL, trackingURL, emailNote)
	return answer(message, results...), nil
}

func bestOrderProduct(products []catalog.Product, userText string) (*catalog.Product, bool) {
	if len(products) == 1 {
		return &products[0], false
	}
	words := map[string]bool{}
	for _, word := range orderWordPattern.FindAllString(strings.ToLower(userText), -1) {
		words[word] = true
	}
	best, second := 0, 0
	index := -1
	for i, product := range products {
		score := 0
		for _, word := range orderWordPattern.FindAllString(strings.ToLower(product.Name), -1) {
			if len(word) > 2 && words[word] {
				score++
			}
		}
		if score > best {
			second, best, index = best, score, i
		} else if score > second {
			second = score
		}
	}
	if index < 0 || best == second {
		return nil, true
	}
	return &products[index], false
}

func matchOrderVariant(variants []catalog.Variant, msgs []ChatMessage) *catalog.Variant {
	sort.Slice(variants, func(i, j int) bool { return len(variants[i].OptionKey) > len(variants[j].OptionKey) })
	for i := len(msgs) - 1; i >= 0; i-- {
		if msgs[i].Role != "user" {
			continue
		}
		text := strings.ToLower(msgs[i].Content)
		for j := range variants {
			variant := &variants[j]
			if variant.Availability != "available" || (variant.StockQuantity != nil && *variant.StockQuantity <= 0) {
				continue
			}
			parts := strings.Split(variant.OptionKey, "=")
			value := strings.ToLower(strings.TrimSpace(parts[len(parts)-1]))
			if value != "" && regexp.MustCompile(`(^|[^0-9.])`+regexp.QuoteMeta(value)+`($|[^0-9.])`).MatchString(text) {
				return variant
			}
		}
	}
	return nil
}

func matchOrderFulfillment(msgs []ChatMessage, settings *commerce.FulfillmentSettings) string {
	for i := len(msgs) - 1; i >= 0; i-- {
		if msgs[i].Role != "user" {
			continue
		}
		text := strings.ToLower(strings.TrimSpace(msgs[i].Content))
		if settings.PickupEnabled && (strings.Contains(text, "ambil di toko") || text == "pickup" || text == "ambil") {
			return "pickup"
		}
		if strings.Contains(text, "kirim ke alamat") || strings.Contains(text, "dikirim ke") || text == "kirim" || text == "shipping" {
			if settings.ShippingEnabled {
				return "shipping"
			}
			if settings.FreeShippingEnabled {
				return "free_shipping"
			}
		}
	}
	return ""
}

func matchOrderAddress(msgs []ChatMessage, customerName string) *commerce.CheckoutAddress {
	for i := len(msgs) - 1; i >= 0; i-- {
		if msgs[i].Role != "user" {
			continue
		}
		parts := strings.Split(msgs[i].Content, "|")
		if len(parts) != 2 {
			continue
		}
		line := strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(parts[0]), "Alamat:"))
		city := strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(parts[1]), "Kota:"))
		if line != "" && city != "" {
			return &commerce.CheckoutAddress{RecipientName: customerName, Line1: line, City: city, Country: "ID"}
		}
	}
	return nil
}
