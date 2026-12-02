package commerce

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestDOKUVAArgumentsUseServerOrder(t *testing.T) {
	var tool dokuMCPTool
	tool.Name = "generate_payment_virtual_account"
	tool.InputSchema.Properties = map[string]dokuMCPProperty{"invoice_number": {}, "amount": {}, "bank_code": {Enum: []string{"BCA", "BNI"}}, "customer_email": {}}
	tool.InputSchema.Required = []string{"invoice_number", "amount", "bank_code"}
	order := &Order{ID: uuid.New(), CustomerEmail: "buyer@example.com"}
	payment := &Payment{AmountIDR: 2598000}
	args, err := dokuVAArguments(&tool, order, payment, "BCA")
	if err != nil {
		t.Fatal(err)
	}
	if args["invoice_number"] != "DOKU-"+order.ID.String() || args["amount"] != int64(2598000) || args["bank_code"] != "BCA" {
		t.Fatalf("unexpected args: %#v", args)
	}
	if _, err = dokuVAArguments(&tool, order, payment, "BNI"); err == nil {
		t.Fatal("unsupported bank accepted")
	}
	tool.InputSchema.Required = append(tool.InputSchema.Required, "unrecognized")
	if _, err = dokuVAArguments(&tool, order, payment, "BCA"); err == nil {
		t.Fatal("unknown required field accepted")
	}
}

func TestDOKUVAArgumentsNestedRequest(t *testing.T) {
	var tool dokuMCPTool
	tool.InputSchema.Required = []string{"toolRequest"}
	tool.InputSchema.Properties = map[string]dokuMCPProperty{"toolRequest": {Type: "object", Required: []string{"invoiceNumber", "amount", "bank"}, Properties: map[string]dokuMCPProperty{"invoiceNumber": {Type: "string"}, "amount": {Type: "number"}, "bank": {Type: "string"}}}}
	order := &Order{ID: uuid.New()}
	payment := &Payment{AmountIDR: 25000}
	args, err := dokuVAArguments(&tool, order, payment, "BCA")
	if err != nil {
		t.Fatal(err)
	}
	request, ok := args["toolRequest"].(map[string]any)
	if !ok || request["bank"] != "BCA" || request["amount"] != int64(25000) {
		t.Fatalf("bad nested args: %#v", args)
	}
}

func TestDOKUVAArgumentsLiveFieldNames(t *testing.T) {
	var tool dokuMCPTool
	tool.InputSchema.Required = []string{"toolRequest"}
	tool.InputSchema.Properties = map[string]dokuMCPProperty{"toolRequest": {Type: "object", Required: []string{"amount", "cartId", "channel", "trxId", "virtualAccountName"}, Properties: map[string]dokuMCPProperty{"amount": {Type: "string"}, "cartId": {Type: "string"}, "channel": {Type: "string"}, "trxId": {Type: "string"}, "virtualAccountName": {Type: "string"}, "settlement": {Type: "array"}}}}
	order := &Order{ID: uuid.New(), CustomerName: "Demo Buyer"}
	payment := &Payment{AmountIDR: 25000}
	args, err := dokuVAArguments(&tool, order, payment, "BCA")
	if err != nil {
		t.Fatal(err)
	}
	request := args["toolRequest"].(map[string]any)
	if request["amount"] != "25000.00" || request["trxId"] != "DOKU-"+order.ID.String() || request["channel"] != "BANK_TRANSFER_BCA" || request["virtualAccountName"] != "Demo Buyer" {
		t.Fatalf("bad live args: %#v", request)
	}
}

func TestDOKUVARecognizesLiveAlias(t *testing.T) {
	tools := []dokuMCPTool{{Name: "create_virtual_account_payment"}}
	if got := dokuVATool(tools); got == nil || got.Name != "create_virtual_account_payment" {
		t.Fatalf("alias not recognized: %#v", got)
	}
}

func TestDOKUVAErrorCodeDoesNotExposeProviderDetails(t *testing.T) {
	if got := DOKUVAErrorCode(errors.New("doku checkout unavailable: MCP status 400")); got != "doku_va_provider_http_error" {
		t.Fatal(got)
	}
	if got := DOKUVAErrorCode(errors.New("doku checkout unavailable: DOKU did not return a VA number")); got != "doku_va_number_missing" {
		t.Fatal(got)
	}
}

func TestDOKUMCPRequestMaintainsSession(t *testing.T) {
	calls := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.Header.Get("Authorization") == "" || r.Header.Get("Client-Id") != "merchant" {
			t.Error("missing auth headers")
		}
		if calls > 1 && r.Header.Get("Mcp-Session-Id") != "session-1" {
			t.Error("missing MCP session")
		}
		w.Header().Set("Mcp-Session-Id", "session-1")
		w.Header().Set("Content-Type", "text/event-stream")
		var request map[string]any
		_ = json.NewDecoder(r.Body).Decode(&request)
		if request["method"] == "tools/list" {
			_, _ = w.Write([]byte("data: {\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"tools\":[]}}\n\n"))
			return
		}
		_, _ = w.Write([]byte("data: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}\n\n"))
	}))
	defer server.Close()
	c := &dokuMCP{endpoint: server.URL, clientID: "merchant", key: "secret", client: &http.Client{Timeout: time.Second}}
	if _, err := c.request(context.Background(), "initialize", map[string]any{}, 1); err != nil {
		t.Fatal(err)
	}
	if _, err := c.request(context.Background(), "tools/list", map[string]any{}, 2); err != nil {
		t.Fatal(err)
	}
	if calls != 2 || c.session != "session-1" {
		t.Fatalf("calls=%d session=%q", calls, c.session)
	}
}

func TestDOKUMCPListsAllPages(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request struct {
			Params struct {
				Cursor string `json:"cursor"`
			} `json:"params"`
		}
		_ = json.NewDecoder(r.Body).Decode(&request)
		if request.Params.Cursor == "" {
			_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"get_merchant_payment_methods"}],"nextCursor":"page-2"}}`))
		} else {
			_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":3,"result":{"tools":[{"name":"generate_payment_virtual_account"}]}}`))
		}
	}))
	defer server.Close()
	c := &dokuMCP{endpoint: server.URL, clientID: "merchant", key: "secret", client: &http.Client{Timeout: time.Second}}
	tools, err := c.listTools(context.Background())
	if err != nil || len(tools) != 2 || tools[1].Name != "generate_payment_virtual_account" {
		t.Fatalf("tools=%v err=%v", tools, err)
	}
}

func TestDOKUVAResultRejectsMissingNumber(t *testing.T) {
	if got := dokuVAResult(json.RawMessage(`{"content":[{"type":"text","text":"{\"virtual_account_number\":\"1234567890123456\"}"}]}`)); got != "1234567890123456" {
		t.Fatalf("got %q", got)
	}
	if got := dokuVAResult(json.RawMessage(`{"isError":true,"content":[{"text":"{\"virtual_account_number\":\"1234567890123456\"}"}]}`)); got != "" {
		t.Fatalf("error returned VA %q", got)
	}
	if got := dokuVAResult(json.RawMessage(`{"content":[{"text":"pending"}]}`)); strings.TrimSpace(got) != "" {
		t.Fatalf("missing VA returned %q", got)
	}
}

func TestDOKUVAReadsSNAPAccountNumber(t *testing.T) {
	response := json.RawMessage(`{"content":[{"type":"text","text":"{\"virtualAccountData\":{\"virtualAccountNo\":\"1234567890123456\"}}"}]}`)
	if got := dokuVAResult(response); got != "1234567890123456" {
		t.Fatalf("got %q", got)
	}
	if code := DOKUVAErrorCode(errors.New("doku checkout unavailable: DOKU did not return a VA number: DOKU sandbox temporarily unavailable")); code != "doku_va_sandbox_unavailable" {
		t.Fatal(code)
	}
}
