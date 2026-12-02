package commerce

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
)

// DOKUVirtualAccount contains only payment instructions returned by DOKU.
type DOKUVirtualAccount struct {
	Bank          string `json:"bank"`
	Number        string `json:"number"`
	InvoiceNumber string `json:"invoice_number"`
	Environment   string `json:"environment,omitempty"`
}

func DOKUVAErrorCode(err error) string {
	if err == nil {
		return ""
	}
	message := err.Error()
	switch {
	case strings.Contains(message, "DOKU sandbox temporarily unavailable"):
		return "doku_va_sandbox_unavailable"
	case strings.Contains(message, "DOKU tool returned an error"):
		return "doku_va_tool_error"
	case strings.Contains(message, "shape="):
		return "doku_va_number_missing_shape_" + strings.TrimPrefix(message[strings.Index(message, "shape="):], "shape=")
	case strings.Contains(message, "MCP status "):
		return "doku_va_provider_http_error"
	case strings.Contains(message, "MCP tool failed"):
		return "doku_va_tool_rejected"
	case strings.Contains(message, "did not return a VA number"):
		return "doku_va_number_missing"
	case strings.Contains(message, "unsupported VA field"):
		return "doku_va_schema_unsupported"
	default:
		return "doku_va_unavailable"
	}
}

type dokuMCP struct {
	endpoint, clientID, key string
	client                  *http.Client
	session                 string
}
type dokuMCPResponse struct {
	Result json.RawMessage `json:"result"`
	Error  *struct {
		Code int `json:"code"`
	} `json:"error"`
}
type dokuMCPTool struct {
	Name        string          `json:"name"`
	InputSchema dokuMCPProperty `json:"inputSchema"`
}

type dokuMCPProperty struct {
	Type       string                     `json:"type"`
	Enum       []string                   `json:"enum"`
	MaxLength  int                        `json:"maxLength"`
	Required   []string                   `json:"required"`
	Properties map[string]dokuMCPProperty `json:"properties"`
}

func (c *dokuMCP) listTools(ctx context.Context) ([]dokuMCPTool, error) {
	var all []dokuMCPTool
	cursor := ""
	seen := map[string]bool{}
	for page := 0; page < 10; page++ {
		params := map[string]any{}
		if cursor != "" {
			params["cursor"] = cursor
		}
		listed, err := c.request(ctx, "tools/list", params, 2+page)
		if err != nil {
			return nil, err
		}
		var response struct {
			Tools      []dokuMCPTool `json:"tools"`
			NextCursor string        `json:"nextCursor"`
		}
		if json.Unmarshal(listed, &response) != nil {
			return nil, ErrDOKUUnavailable
		}
		all = append(all, response.Tools...)
		if response.NextCursor == "" {
			return all, nil
		}
		if seen[response.NextCursor] {
			return nil, ErrDOKUUnavailable
		}
		seen[response.NextCursor] = true
		cursor = response.NextCursor
	}
	return nil, ErrDOKUUnavailable
}

func (c *dokuMCP) request(ctx context.Context, method string, params any, id int) (json.RawMessage, error) {
	payload := map[string]any{"jsonrpc": "2.0", "method": method}
	if id != 0 {
		payload["id"] = id
		payload["params"] = params
	}
	raw, _ := json.Marshal(payload)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.endpoint, bytes.NewReader(raw))
	if err != nil {
		return nil, ErrDOKUUnavailable
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	req.Header.Set("Client-Id", c.clientID)
	req.Header.Set("Authorization", "Basic "+base64.StdEncoding.EncodeToString([]byte(c.key+":")))
	if c.session != "" {
		req.Header.Set("Mcp-Session-Id", c.session)
	}
	res, err := c.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%w: MCP request failed", ErrDOKUUnavailable)
	}
	defer res.Body.Close()
	if res.StatusCode >= 300 {
		return nil, fmt.Errorf("%w: MCP status %d", ErrDOKUUnavailable, res.StatusCode)
	}
	if session := res.Header.Get("Mcp-Session-Id"); session != "" {
		c.session = session
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, 2<<20))
	if err != nil {
		return nil, ErrDOKUUnavailable
	}
	if strings.Contains(res.Header.Get("Content-Type"), "text/event-stream") {
		scanner := bufio.NewScanner(bytes.NewReader(body))
		var data []byte
		for scanner.Scan() {
			if strings.HasPrefix(scanner.Text(), "data:") {
				data = []byte(strings.TrimSpace(strings.TrimPrefix(scanner.Text(), "data:")))
			}
		}
		body = data
	}
	if id == 0 {
		return nil, nil
	}
	var out dokuMCPResponse
	if json.Unmarshal(body, &out) != nil || out.Error != nil || len(out.Result) == 0 {
		return nil, fmt.Errorf("%w: MCP tool failed", ErrDOKUUnavailable)
	}
	return out.Result, nil
}

func (s *Service) dokuVAClient(ctx context.Context, storeID uuid.UUID) (*dokuMCP, []dokuMCPTool, string, error) {
	credentials, err := s.LoadDOKUCredentials(ctx, storeID)
	if err != nil || credentials.MCPClientID == "" || credentials.MCPAPIKey == "" {
		return nil, nil, "", ErrDOKUUnavailable
	}
	endpoint := s.Cfg.DOKUMCPEndpoint
	if credentials.Environment == DOKUProduction {
		endpoint = "https://mcp.doku.com/mcp"
	}
	timeout := s.Cfg.DOKUMCPTimeout
	if timeout <= 0 {
		timeout = 12 * time.Second
	}
	c := &dokuMCP{endpoint: endpoint, clientID: credentials.MCPClientID, key: credentials.MCPAPIKey, client: &http.Client{Timeout: timeout}}
	_, err = c.request(ctx, "initialize", map[string]any{"protocolVersion": "2025-03-26", "capabilities": map[string]any{}, "clientInfo": map[string]string{"name": "pikko-storefront", "version": "1.0"}}, 1)
	if err != nil {
		return nil, nil, "", err
	}
	if _, err = c.request(ctx, "notifications/initialized", nil, 0); err != nil {
		return nil, nil, "", err
	}
	tools, err := c.listTools(ctx)
	if err != nil {
		return nil, nil, "", err
	}
	return c, tools, credentials.Environment, nil
}

func dokuVATool(tools []dokuMCPTool) *dokuMCPTool {
	for i := range tools {
		if tools[i].Name == "generate_payment_virtual_account" || tools[i].Name == "create_virtual_account_payment" {
			return &tools[i]
		}
	}
	return nil
}

// AvailableDOKUVABanks exposes only channels reported by this merchant's MCP
// connection and understood by the server-side VA generator.
func (s *Service) AvailableDOKUVABanks(ctx context.Context, slug string) ([]string, string, error) {
	store, err := s.loadPublicStore(ctx, slug)
	if err != nil {
		return nil, "", err
	}
	c, tools, environment, err := s.dokuVAClient(ctx, store.ID)
	if err != nil {
		return []string{}, "mcp_unavailable", nil
	}
	if dokuVATool(tools) == nil {
		var related []string
		for _, tool := range tools {
			name := strings.ToLower(tool.Name)
			if strings.Contains(name, "virtual") || strings.Contains(name, "_va") {
				related = append(related, tool.Name)
			}
		}
		return []string{}, fmt.Sprintf("va_tool_missing_%d_tools_related_%s", len(tools), strings.Join(related, ",")), nil
	}
	if _, err := dokuVAArguments(dokuVATool(tools), &Order{ID: uuid.Nil}, &Payment{AmountIDR: 1}, "BCA"); err != nil {
		var fields []string
		var inspect func(string, dokuMCPProperty)
		inspect = func(prefix string, schema dokuMCPProperty) {
			for name, prop := range schema.Properties {
				path := prefix + name
				label := path + ":" + prop.Type
				for _, required := range schema.Required {
					if name == required {
						label += "!"
						break
					}
				}
				if prop.MaxLength > 0 {
					label += fmt.Sprintf("(max%d)", prop.MaxLength)
				}
				if len(prop.Enum) > 0 {
					label += "[" + strings.Join(prop.Enum, "|") + "]"
				}
				fields = append(fields, label)
				inspect(path+".", prop)
			}
		}
		inspect("", dokuVATool(tools).InputSchema)
		sort.Strings(fields)
		return []string{}, "va_schema_unsupported_fields_" + strings.Join(fields, ","), nil
	}
	found := false
	for _, tool := range tools {
		if tool.Name == "get_merchant_payment_methods" {
			found = true
			break
		}
	}
	if !found {
		var related []string
		for _, tool := range tools {
			if strings.Contains(strings.ToLower(tool.Name), "method") {
				related = append(related, tool.Name)
			}
		}
		return []string{}, "methods_tool_missing_related_" + strings.Join(related, ","), nil
	}
	result, err := c.request(ctx, "tools/call", map[string]any{"name": "get_merchant_payment_methods", "arguments": map[string]any{}}, 3)
	if err != nil {
		return []string{}, "methods_unavailable", nil
	}
	if strings.Contains(strings.ToUpper(string(result)), "BCA") {
		return []string{"BCA"}, "ready_" + environment, nil
	}
	return []string{}, "bca_not_active", nil
}

// Only fields with known payment semantics are populated. Unknown required MCP
// fields fail closed instead of asking the model or customer to invent values.
func dokuVAArguments(tool *dokuMCPTool, order *Order, payment *Payment, bank string) (map[string]any, error) {
	if tool == nil || bank != "BCA" {
		return nil, ErrDOKUUnavailable
	}
	var hasInvoice, hasAmount, hasBank bool
	var build func(dokuMCPProperty) (map[string]any, error)
	build = func(schema dokuMCPProperty) (map[string]any, error) {
		args := map[string]any{}
		for name, prop := range schema.Properties {
			if len(prop.Properties) > 0 {
				child, err := build(prop)
				if err != nil {
					return nil, err
				}
				if len(child) > 0 {
					args[name] = child
				}
				continue
			}
			normalized := strings.ToLower(strings.ReplaceAll(strings.ReplaceAll(name, "_", ""), "-", ""))
			switch normalized {
			case "invoicenumber", "invoice", "trxid":
				invoice := "DOKU-" + order.ID.String()
				if prop.MaxLength > 0 && len(invoice) > prop.MaxLength {
					return nil, ErrDOKUUnavailable
				}
				args[name] = invoice
				hasInvoice = true
			case "cartid":
				required := false
				for _, field := range schema.Required {
					if field == name {
						required = true
						break
					}
				}
				if required {
					args[name] = "DOKU-" + order.ID.String()
				}
			case "amount", "amountidr":
				if prop.Type == "string" {
					args[name] = strconv.FormatInt(payment.AmountIDR, 10) + ".00"
				} else {
					args[name] = payment.AmountIDR
				}
				hasAmount = true
			case "bank", "bankcode", "bankname", "paymentchannel", "channel":
				choice := "BCA"
				if normalized == "channel" || normalized == "paymentchannel" {
					choice = "BANK_TRANSFER_BCA"
				}
				if len(prop.Enum) > 0 {
					choice = ""
					for _, v := range prop.Enum {
						if strings.Contains(strings.ToUpper(v), "BCA") {
							choice = v
							break
						}
					}
					if choice == "" {
						return nil, ErrDOKUUnavailable
					}
				}
				args[name] = choice
				hasBank = true
			case "customername", "name", "virtualaccountname":
				args[name] = order.CustomerName
			case "customeremail", "email":
				args[name] = order.CustomerEmail
			case "currency":
				args[name] = "IDR"
			}
		}
		for _, name := range schema.Required {
			if _, ok := args[name]; !ok {
				return nil, fmt.Errorf("%w: unsupported VA field %s", ErrDOKUUnavailable, name)
			}
		}
		return args, nil
	}
	args, err := build(tool.InputSchema)
	if err != nil {
		return nil, err
	}
	if !hasInvoice || !hasAmount || !hasBank {
		return nil, ErrDOKUUnavailable
	}
	return args, nil
}

func dokuVAResult(raw json.RawMessage) string {
	var root any
	if json.Unmarshal(raw, &root) != nil {
		return ""
	}
	var walk func(any) string
	walk = func(v any) string {
		switch x := v.(type) {
		case map[string]any:
			if x["isError"] == true {
				return ""
			}
			for _, key := range []string{"virtual_account_number", "virtualAccountNumber", "virtualAccountNo", "virtual_account_no", "va_number", "vaNumber", "payment_code", "paymentCode"} {
				if s, ok := x[key].(string); ok && s != "" {
					return s
				}
			}
			for _, child := range x {
				if out := walk(child); out != "" {
					return out
				}
			}
		case []any:
			for _, child := range x {
				if out := walk(child); out != "" {
					return out
				}
			}
		case string:
			var nested any
			if json.Unmarshal([]byte(x), &nested) == nil {
				return walk(nested)
			}
		}
		return ""
	}
	return walk(root)
}

func dokuVAMissingReason(raw json.RawMessage) string {
	if bytes.Contains(bytes.ToLower(raw), []byte("temporarily unavailable")) {
		return "DOKU sandbox temporarily unavailable"
	}
	if bytes.Contains(raw, []byte(`"isError":true`)) {
		return "DOKU tool returned an error"
	}
	var root any
	if json.Unmarshal(raw, &root) != nil {
		return "shape=invalid_json"
	}
	keys := map[string]bool{}
	var walk func(any)
	walk = func(v any) {
		switch x := v.(type) {
		case map[string]any:
			for k, child := range x {
				if len(k) <= 32 && strings.Trim(k, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_") == "" {
					keys[k] = true
				}
				walk(child)
			}
		case []any:
			for _, child := range x {
				walk(child)
			}
		case string:
			var parsed any
			if json.Unmarshal([]byte(x), &parsed) == nil {
				walk(parsed)
			}
		}
	}
	walk(root)
	var names []string
	for key := range keys {
		names = append(names, key)
	}
	sort.Strings(names)
	if len(names) > 8 {
		names = names[:8]
	}
	if len(names) == 0 {
		return "shape=empty"
	}
	return "shape=" + strings.Join(names, "_")
}

func (s *Service) CreateDOKUVirtualAccount(ctx context.Context, order *Order, payment *Payment, bank string) (*DOKUVirtualAccount, error) {
	if order == nil || payment == nil || payment.MethodType != MethodTypeDOKUCheckout || bank != "BCA" {
		return nil, ErrInvalidInput
	}
	if attempt, err := s.GetLatestPaymentAttempt(ctx, order.StoreID, order.ID); err == nil && attempt.ProviderInvoiceNumber != nil {
		if attempt.CheckoutURL == nil && payment.AccountNumberSnapshot != nil && *payment.AccountNumberSnapshot != "" {
			return &DOKUVirtualAccount{Bank: bank, Number: *payment.AccountNumberSnapshot, InvoiceNumber: *attempt.ProviderInvoiceNumber, Environment: attempt.Environment}, nil
		}
		return nil, ErrDOKUUnavailable
	}
	c, tools, environment, err := s.dokuVAClient(ctx, order.StoreID)
	if err != nil {
		return nil, err
	}
	args, err := dokuVAArguments(dokuVATool(tools), order, payment, bank)
	if err != nil {
		return nil, err
	}
	result, err := c.request(ctx, "tools/call", map[string]any{"name": dokuVATool(tools).Name, "arguments": args}, 3)
	if err != nil {
		return nil, err
	}
	number := dokuVAResult(result)
	if len(number) < 10 || len(number) > 23 || strings.Trim(number, "0123456789") != "" {
		return nil, fmt.Errorf("%w: DOKU did not return a VA number: %s", ErrDOKUUnavailable, dokuVAMissingReason(result))
	}
	invoice := "DOKU-" + order.ID.String()
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	_, err = tx.Exec(ctx, `INSERT INTO payment_attempts (store_id,order_id,payment_id,provider,provider_invoice_number,amount_idr,status,request_id,environment) VALUES ($1,$2,$3,'doku',$4,$5,'pending',$6,$7)`, order.StoreID, order.ID, payment.ID, invoice, payment.AmountIDR, uuid.NewString(), environment)
	if err != nil {
		return nil, err
	}
	instructions := "Bayar ke Virtual Account DOKU sebelum batas pembayaran. Status akan diperbarui otomatis."
	if environment == DOKUSandbox {
		instructions = "Sandbox DOKU: nomor VA ini hanya untuk simulasi pembayaran."
	}
	_, err = tx.Exec(ctx, `UPDATE payments SET bank_name_snapshot=$1,account_number_snapshot=$2,instructions_snapshot=$3,updated_at=now() WHERE id=$4 AND store_id=$5`, bank, number, instructions, payment.ID, order.StoreID)
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &DOKUVirtualAccount{Bank: bank, Number: number, InvoiceNumber: invoice, Environment: environment}, nil
}

func (s *Service) reconcileDOKUViaMCP(ctx context.Context, order *Order, attempt *PaymentAttempt) error {
	if attempt.ProviderInvoiceNumber == nil {
		return ErrDOKUUnavailable
	}
	credentials, err := s.LoadDOKUCredentialsForEnvironment(ctx, order.StoreID, attempt.Environment)
	if err != nil || credentials.MCPClientID == "" || credentials.MCPAPIKey == "" {
		return ErrDOKUUnavailable
	}
	endpoint := s.Cfg.DOKUMCPEndpoint
	if attempt.Environment == DOKUProduction {
		endpoint = "https://mcp.doku.com/mcp"
	}
	timeout := s.Cfg.DOKUMCPTimeout
	if timeout <= 0 {
		timeout = 12 * time.Second
	}
	c := &dokuMCP{endpoint: endpoint, clientID: credentials.MCPClientID, key: credentials.MCPAPIKey, client: &http.Client{Timeout: timeout}}
	if _, err = c.request(ctx, "initialize", map[string]any{"protocolVersion": "2025-03-26", "capabilities": map[string]any{}, "clientInfo": map[string]string{"name": "pikko-storefront", "version": "1.0"}}, 1); err != nil {
		return err
	}
	if _, err = c.request(ctx, "notifications/initialized", nil, 0); err != nil {
		return err
	}
	tools, err := c.listTools(ctx)
	if err != nil {
		return err
	}
	argName := ""
	for _, tool := range tools {
		if tool.Name == "get_transaction_by_invoice_number" {
			for name := range tool.InputSchema.Properties {
				n := strings.ToLower(strings.ReplaceAll(name, "_", ""))
				if n == "invoicenumber" || n == "invoice" {
					argName = name
					break
				}
			}
		}
	}
	if argName == "" {
		return ErrDOKUUnavailable
	}
	result, err := c.request(ctx, "tools/call", map[string]any{"name": "get_transaction_by_invoice_number", "arguments": map[string]any{argName: *attempt.ProviderInvoiceNumber}}, 3)
	if err != nil {
		return err
	}
	var root any
	if json.Unmarshal(result, &root) != nil {
		return ErrDOKUUnavailable
	}
	flat := map[string]any{}
	var walk func(any)
	walk = func(v any) {
		switch x := v.(type) {
		case map[string]any:
			for k, child := range x {
				flat[k] = child
				walk(child)
			}
		case []any:
			for _, child := range x {
				walk(child)
			}
		case string:
			var parsed any
			if json.Unmarshal([]byte(x), &parsed) == nil {
				walk(parsed)
			}
		}
	}
	walk(root)
	invoice, _ := flat["invoice_number"].(string)
	if invoice == "" {
		invoice, _ = flat["invoiceNumber"].(string)
	}
	status, _ := flat["status"].(string)
	if status == "" {
		status, _ = flat["transaction_status"].(string)
	}
	amount, err := dokuAmount(flat["amount"])
	if err != nil {
		amount, err = dokuAmount(flat["amount_idr"])
	}
	if err != nil || invoice != *attempt.ProviderInvoiceNumber || amount != attempt.AmountIDR || amount != order.TotalIDR || status == "" {
		return ErrForbidden
	}
	return s.applyDOKUStatus(ctx, order.StoreID, attempt.ID, invoice, amount, status)
}
