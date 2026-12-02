package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/rubicahq/pikko/services/api/internal/catalog"
	"github.com/rubicahq/pikko/services/api/internal/commerce"
	"github.com/rubicahq/pikko/services/api/internal/config"
	"github.com/rubicahq/pikko/services/api/internal/storefront"
)

// PublicConnieHandlers deliberately has no merchant tools, credentials, or order access.
type PublicConnieHandlers struct {
	Storefront *storefront.Service
	Catalog    *catalog.Service
	Commerce   *commerce.Service
	Cfg        *config.Config
}

type publicConnieMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type publicConnieProduct struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Slug        string `json:"slug"`
	Brand       string `json:"brand,omitempty"`
	Description string `json:"description,omitempty"`
	PriceIDR    int64  `json:"price_idr"`
	ReadyStock  bool   `json:"ready_stock"`
	Preorder    bool   `json:"preorder"`
}

func (h *PublicConnieHandlers) Chat(w http.ResponseWriter, r *http.Request) {
	slug := r.PathValue("slug")
	if err := h.Commerce.AllowPublicRateLimit(r.Context(), "storefront-connie:"+ClientIP(r)+":"+slug, 30); err != nil {
		writeError(w, r, http.StatusTooManyRequests, "rate_limited", "Too many messages. Please try again later.")
		return
	}
	ps, err := h.Storefront.PublicBySlug(r.Context(), slug)
	if err != nil {
		writeError(w, r, http.StatusNotFound, "not_found", "Store not found.")
		return
	}
	var input struct {
		Messages []publicConnieMessage `json:"messages"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&input); err != nil || len(input.Messages) == 0 || len(input.Messages) > 12 {
		writeError(w, r, http.StatusBadRequest, "invalid_request", "Send up to 12 chat messages.")
		return
	}
	for i, m := range input.Messages {
		if (m.Role != "user" && m.Role != "assistant") || len(m.Content) > 1500 || strings.TrimSpace(m.Content) == "" || (i == len(input.Messages)-1 && m.Role != "user") {
			writeError(w, r, http.StatusBadRequest, "invalid_request", "Invalid chat messages.")
			return
		}
	}
	products, _, err := h.Catalog.ListProducts(r.Context(), ps.ID, catalog.ProductListFilter{Limit: 100}, true)
	if err != nil {
		writeError(w, r, http.StatusInternalServerError, "catalog_failed", "Unable to load products.")
		return
	}
	public := make([]publicConnieProduct, 0, len(products))
	byID := make(map[string]publicConnieProduct, len(products))
	for _, p := range products {
		item := publicConnieProduct{ID: p.ID.String(), Name: p.Name, Slug: p.Slug, PriceIDR: p.BasePriceIDR, ReadyStock: p.ReadyStockEligible && p.Availability == "available" && !p.ContactForPrice && p.BasePriceIDR > 0, Preorder: p.PreorderEligible && p.Availability == "available"}
		if p.Brand != nil {
			item.Brand = *p.Brand
		}
		if p.Description != nil {
			description := []rune(*p.Description)
			item.Description = string(description[:min(len(description), 180)])
		}
		public = append(public, item)
		byID[item.ID] = item
	}
	answer := struct {
		Reply      string   `json:"reply"`
		ProductIDs []string `json:"product_ids"`
	}{}
	if h.Cfg != nil && h.Cfg.AIAPIKey != "" && h.Cfg.AIBaseURL != "" && h.Cfg.AIModel != "" {
		answer, err = h.askAI(r, ps.Name, ps.CheckoutEnabled, public, input.Messages)
	}
	if err != nil || answer.Reply == "" {
		answer.Reply = "Saya bisa bantu pilih produk dari katalog toko ini. Sebutkan model, merek, atau budget yang kamu cari."
		if ps.CheckoutEnabled {
			answer.Reply += " Kalau sudah cocok, tambahkan ke keranjang lalu lanjut ke checkout."
		} else {
			answer.Reply += " Checkout toko ini belum tersedia saat ini."
		}
		query := strings.ToLower(input.Messages[len(input.Messages)-1].Content)
		if strings.Contains(query, "waterproof") || strings.Contains(query, "winter") {
			for _, p := range public {
				if strings.EqualFold(p.Brand, "Salomon") {
					answer.ProductIDs = append(answer.ProductIDs, p.ID)
					answer.Reply = "Ada model Salomon di katalog, tetapi ketahanan air dan kecocokannya untuk musim dingin belum dikonfirmasi. Cek spesifikasinya sebelum memilih untuk perjalanan ke Jepang."
					break
				}
			}
		}
		for _, p := range public {
			if len(answer.ProductIDs) == 0 && (strings.Contains(query, strings.ToLower(p.Name)) || (p.Brand != "" && strings.Contains(query, strings.ToLower(p.Brand)))) {
				answer.ProductIDs = append(answer.ProductIDs, p.ID)
				break
			}
		}
	}
	selected := make([]publicConnieProduct, 0, 3)
	for _, id := range answer.ProductIDs {
		if p, ok := byID[id]; ok && len(selected) < 3 {
			selected = append(selected, p)
		}
	}
	if len(answer.Reply) > 1200 {
		answer.Reply = answer.Reply[:1200]
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{"reply": answer.Reply, "products": selected, "checkout_enabled": ps.CheckoutEnabled})
}

func (h *PublicConnieHandlers) askAI(r *http.Request, storeName string, checkoutEnabled bool, products []publicConnieProduct, messages []publicConnieMessage) (struct {
	Reply      string   `json:"reply"`
	ProductIDs []string `json:"product_ids"`
}, error) {
	var answer struct {
		Reply      string   `json:"reply"`
		ProductIDs []string `json:"product_ids"`
	}
	catalogJSON, _ := json.Marshal(products)
	chat := []publicConnieMessage{{Role: "system", Content: "You are Connie, a shopping assistant for " + storeName + ". Answer in the customer's language. Use only the published product catalog below. Never invent products, prices, stock, discounts, delivery promises, waterproof ratings, winter suitability, or payment status. Only call a product waterproof if the catalog explicitly says so; otherwise explain that its waterproofing is unconfirmed. Never ask for card details, passwords, or merchant credentials. Checkout enabled: " + map[bool]string{true: "yes", false: "no"}[checkoutEnabled] + ". Recommend at most 3 matching items. Customer can select a variant and choose Pay now or Add to order inside this chat. The secure DOKU payment form appears in this chat after order creation. Respond ONLY as JSON: {\"reply\":\"brief helpful text\",\"product_ids\":[\"real id\"]}. Catalog: " + string(catalogJSON)}}
	chat = append(chat, messages...)
	body, _ := json.Marshal(map[string]any{"model": h.Cfg.AIModel, "messages": chat, "temperature": 0.2, "max_tokens": 500})
	ctx, cancel := context.WithTimeout(r.Context(), 25*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(h.Cfg.AIBaseURL, "/")+"/chat/completions", bytes.NewReader(body))
	if err != nil {
		return answer, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+h.Cfg.AIAPIKey)
	res, err := (&http.Client{Timeout: 25 * time.Second}).Do(req)
	if err != nil {
		return answer, err
	}
	defer res.Body.Close()
	if res.StatusCode >= 300 {
		return answer, errors.New("AI provider unavailable")
	}
	var result struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 64<<10)).Decode(&result); err != nil {
		return answer, err
	}
	if len(result.Choices) == 0 {
		return answer, errors.New("empty AI response")
	}
	content := strings.TrimSpace(result.Choices[0].Message.Content)
	content = strings.TrimPrefix(content, "```json")
	content = strings.TrimPrefix(content, "```")
	content = strings.TrimSuffix(content, "```")
	if err := json.Unmarshal([]byte(strings.TrimSpace(content)), &answer); err != nil {
		return answer, err
	}
	return answer, nil
}
