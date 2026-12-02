package httpapi

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/google/uuid"

	"github.com/rubicahq/pikko/services/api/internal/connie"
)

type ConnieHandlers struct {
	Connie *connie.Service
}

func (h *ConnieHandlers) ListTools(w http.ResponseWriter, r *http.Request) {
	tools := h.Connie.ListTools(MembershipRole(r))
	writeJSON(w, http.StatusOK, map[string]any{
		"tools":         tools,
		"count":         len(tools),
		"primary_cap":   31,
		"ai_configured": h.Connie.AIConfigured(),
	})
}

func (h *ConnieHandlers) CallTool(w http.ResponseWriter, r *http.Request) {
	var req connie.CallRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, r, http.StatusBadRequest, "invalid_input", "Invalid JSON.")
		return
	}
	if req.Name == "" {
		writeError(w, r, http.StatusBadRequest, "invalid_input", "Tool name is required.")
		return
	}
	cc := connie.CallContext{
		StoreID: StoreID(r),
		UserID:  UserID(r),
		Role:    MembershipRole(r),
	}
	res := h.Connie.Call(r.Context(), cc, req)
	status := http.StatusOK
	if !res.OK {
		switch res.Code {
		case "unknown_tool":
			status = http.StatusNotFound
		case "forbidden":
			status = http.StatusForbidden
		case "invalid_arguments":
			status = http.StatusBadRequest
		case "not_found":
			status = http.StatusNotFound
		case "conflict":
			status = http.StatusConflict
		default:
			status = http.StatusBadRequest
		}
	}
	writeJSON(w, status, res)
}

func (h *ConnieHandlers) Chat(w http.ResponseWriter, r *http.Request) {
	var req connie.ChatRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, r, http.StatusBadRequest, "invalid_input", "Invalid JSON.")
		return
	}
	cc := connie.CallContext{
		StoreID: StoreID(r),
		UserID:  UserID(r),
		Role:    MembershipRole(r),
	}
	if len(req.Messages) == 0 || req.Messages[len(req.Messages)-1].Role != "user" || strings.TrimSpace(req.Messages[len(req.Messages)-1].Content) == "" {
		writeError(w, r, http.StatusBadRequest, "invalid_input", "A user message is required.")
		return
	}
	userText := strings.TrimSpace(req.Messages[len(req.Messages)-1].Content)
	if len(userText) > 10000 {
		writeError(w, r, http.StatusBadRequest, "invalid_input", "Message is too long.")
		return
	}
	if req.ConversationID != nil {
		conversation, err := h.Connie.GetConversation(r.Context(), cc, *req.ConversationID)
		if errors.Is(err, connie.ErrNotFound) {
			writeError(w, r, http.StatusNotFound, "not_found", "Conversation not found.")
			return
		}
		if err != nil {
			writeError(w, r, http.StatusInternalServerError, "internal_error", "Could not load conversation.")
			return
		}
		req.Messages = make([]connie.ChatMessage, 0, len(conversation.Messages)+1)
		for _, message := range conversation.Messages {
			req.Messages = append(req.Messages, connie.ChatMessage{Role: message.Role, Content: message.Content})
		}
	} else {
		req.Messages = nil
	}
	req.Messages = append(req.Messages, connie.ChatMessage{Role: "user", Content: userText})
	res, err := h.Connie.Chat(r.Context(), cc, req)
	if err != nil {
		if errors.Is(err, connie.ErrInvalidArgs) {
			writeError(w, r, http.StatusBadRequest, "invalid_input", "Chat messages are required.")
			return
		}
		if errors.Is(err, connie.ErrAIUnavailable) {
			writeError(w, r, http.StatusBadGateway, "ai_unavailable", "Connie AI provider is temporarily unavailable.")
			return
		}
		writeError(w, r, http.StatusInternalServerError, "internal_error", "Connie chat failed.")
		return
	}
	conversationID, err := h.Connie.SaveConversationTurn(r.Context(), cc, req.ConversationID, userText, res)
	if err != nil {
		writeError(w, r, http.StatusInternalServerError, "internal_error", "Could not save conversation.")
		return
	}
	res.ConversationID = conversationID
	writeJSON(w, http.StatusOK, res)
}

func (h *ConnieHandlers) ListConversations(w http.ResponseWriter, r *http.Request) {
	cc := connie.CallContext{StoreID: StoreID(r), UserID: UserID(r), Role: MembershipRole(r)}
	items, err := h.Connie.ListConversations(r.Context(), cc)
	if err != nil {
		writeError(w, r, http.StatusInternalServerError, "internal_error", "Could not list conversations.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"conversations": items})
}

func (h *ConnieHandlers) GetConversation(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(r.PathValue("conversationID"))
	if err != nil {
		writeError(w, r, http.StatusBadRequest, "invalid_input", "Invalid conversation ID.")
		return
	}
	cc := connie.CallContext{StoreID: StoreID(r), UserID: UserID(r), Role: MembershipRole(r)}
	item, err := h.Connie.GetConversation(r.Context(), cc, id)
	if errors.Is(err, connie.ErrNotFound) {
		writeError(w, r, http.StatusNotFound, "not_found", "Conversation not found.")
		return
	}
	if err != nil {
		writeError(w, r, http.StatusInternalServerError, "internal_error", "Could not load conversation.")
		return
	}
	writeJSON(w, http.StatusOK, item)
}
