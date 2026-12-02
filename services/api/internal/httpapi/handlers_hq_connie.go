package httpapi

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/google/uuid"

	"github.com/rubicahq/pikko/services/api/internal/connie"
	"github.com/rubicahq/pikko/services/api/internal/rbac"
)

var btsConnieTools = map[string]bool{
	"get_store": true, "get_storefront_status": true,
	"list_products": true, "get_product": true,
	"list_orders": true, "get_order": true, "list_order_payments": true,
	"get_doku_invoice": true, "check_doku_payment": true,
	"get_analytics_overview": true, "get_finance_workspace": true,
	"get_order_finance": true, "get_subscription_usage": true,
}

type btsToolTrace struct {
	Source string `json:"source"`
	Name   string `json:"name"`
	Status string `json:"status"`
	Detail string `json:"detail,omitempty"`
}

// BTSConnieChat runs the real Connie tool loop for the fixed demo merchant.
// The HQ allowlist permits read-only tools only and never returns raw tool payloads.
func (h *HQHandlers) BTSConnieChat(w http.ResponseWriter, r *http.Request) {
	if err := h.Connie.Commerce.AllowPublicRateLimit(r.Context(), "hq:bts-connie:"+UserID(r).String(), 60); err != nil {
		writeError(w, r, http.StatusTooManyRequests, "rate_limited", "Too many demo messages. Try again later.")
		return
	}
	var input struct {
		Messages []connie.ChatMessage `json:"messages"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&input); err != nil || len(input.Messages) == 0 || len(input.Messages) > 12 {
		writeError(w, r, http.StatusBadRequest, "invalid_request", "Send up to 12 messages.")
		return
	}
	for i, message := range input.Messages {
		if (message.Role != "user" && message.Role != "assistant") || strings.TrimSpace(message.Content) == "" || len(message.Content) > 1500 || (i == len(input.Messages)-1 && message.Role != "user") {
			writeError(w, r, http.StatusBadRequest, "invalid_request", "Invalid chat messages.")
			return
		}
		input.Messages[i] = connie.ChatMessage{Role: message.Role, Content: message.Content}
	}
	var storeID uuid.UUID
	if err := h.Connie.DB.QueryRow(r.Context(), `SELECT id FROM stores WHERE slug='jastikicks'`).Scan(&storeID); err != nil {
		writeError(w, r, http.StatusNotFound, "demo_store_missing", "JastiKicks demo store is unavailable.")
		return
	}
	cc := connie.CallContext{StoreID: storeID, UserID: UserID(r), Role: rbac.RoleOwner, AllowedTools: btsConnieTools}
	messages := append([]connie.ChatMessage{{Role: "system", Content: "HQ read-only simulator for JastiKicks. Use only available tools. Never claim a tool or DOKU MCP was called unless it was. Do not create or modify data."}}, input.Messages...)
	response, err := h.Connie.Chat(r.Context(), cc, connie.ChatRequest{Messages: messages})
	if err != nil {
		writeError(w, r, http.StatusBadGateway, "connie_unavailable", "Connie could not answer right now.")
		return
	}
	trace := make([]btsToolTrace, 0, len(response.ToolResults)+1)
	for _, result := range response.ToolResults {
		entry := btsToolTrace{Source: "Pikko MCP", Name: result.Name, Status: "success"}
		if !result.OK {
			entry.Status = "error"
			entry.Detail = result.Code
		}
		trace = append(trace, entry)
		if result.Name == "check_doku_payment" && result.OK {
			var check struct {
				MCPAttempted bool   `json:"mcp_attempted"`
				DOKUStatus   string `json:"doku_status"`
			}
			if raw, err := json.Marshal(result.Result); err == nil && json.Unmarshal(raw, &check) == nil && check.MCPAttempted {
				provider := btsToolTrace{Source: "DOKU MCP", Name: "get_transaction_by_invoice_number", Status: "success"}
				if check.DOKUStatus == "" {
					provider.Status = "error"
					provider.Detail = "DOKU belum dapat diverifikasi"
				}
				trace = append(trace, provider)
			}
		}
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{
		"reply": response.Message.Content, "trace": trace,
		"mode": response.Mode, "ai_configured": response.AIConfigured,
		"store": "JastiKicks",
	})
}
