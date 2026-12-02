package connie

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// Conversations belong to one merchant user within one store. Tool calls and
// provider credentials are never persisted in the chat transcript.
type ConversationMessage struct {
	Role         string          `json:"role"`
	Content      string          `json:"content"`
	PaymentCheck json.RawMessage `json:"payment_check,omitempty"`
}

type Conversation struct {
	ID        uuid.UUID             `json:"id"`
	Title     string                `json:"title"`
	Messages  []ConversationMessage `json:"messages"`
	CreatedAt time.Time             `json:"created_at"`
	UpdatedAt time.Time             `json:"updated_at"`
}

type ConversationSummary struct {
	ID        uuid.UUID `json:"id"`
	Title     string    `json:"title"`
	UpdatedAt time.Time `json:"updated_at"`
}

func (s *Service) ListConversations(ctx context.Context, cc CallContext) ([]ConversationSummary, error) {
	rows, err := s.DB.Query(ctx, `SELECT id,title,updated_at FROM connie_conversations
		WHERE store_id=$1 AND user_id=$2 ORDER BY updated_at DESC LIMIT 100`, cc.StoreID, cc.UserID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]ConversationSummary, 0)
	for rows.Next() {
		var item ConversationSummary
		if err := rows.Scan(&item.ID, &item.Title, &item.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (s *Service) GetConversation(ctx context.Context, cc CallContext, id uuid.UUID) (*Conversation, error) {
	var item Conversation
	var raw []byte
	err := s.DB.QueryRow(ctx, `SELECT id,title,messages,created_at,updated_at FROM connie_conversations
		WHERE id=$1 AND store_id=$2 AND user_id=$3`, id, cc.StoreID, cc.UserID).
		Scan(&item.ID, &item.Title, &raw, &item.CreatedAt, &item.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(raw, &item.Messages); err != nil {
		return nil, err
	}
	return &item, nil
}

func conversationTitle(content string) string {
	title := strings.Join(strings.Fields(content), " ")
	if utf8.RuneCountInString(title) > 72 {
		return string([]rune(title)[:72]) + "…"
	}
	return title
}

func (s *Service) SaveConversationTurn(ctx context.Context, cc CallContext, id *uuid.UUID, userText string, response *ChatResponse) (uuid.UUID, error) {
	msgs := []ConversationMessage{{Role: "user", Content: userText}, {Role: "assistant", Content: response.Message.Content}}
	for _, result := range response.ToolResults {
		if result.Name == "check_doku_payment" && result.OK {
			msgs[1].PaymentCheck, _ = json.Marshal(result.Result)
			break
		}
	}
	raw, err := json.Marshal(msgs)
	if err != nil {
		return uuid.Nil, err
	}
	if id == nil {
		var created uuid.UUID
		err = s.DB.QueryRow(ctx, `INSERT INTO connie_conversations (store_id,user_id,title,messages)
			VALUES ($1,$2,$3,$4::jsonb) RETURNING id`, cc.StoreID, cc.UserID, conversationTitle(userText), raw).Scan(&created)
		return created, err
	}
	var updated uuid.UUID
	err = s.DB.QueryRow(ctx, `UPDATE connie_conversations SET messages=messages || $1::jsonb,updated_at=now()
		WHERE id=$2 AND store_id=$3 AND user_id=$4 RETURNING id`, raw, *id, cc.StoreID, cc.UserID).Scan(&updated)
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, ErrNotFound
	}
	return updated, err
}
