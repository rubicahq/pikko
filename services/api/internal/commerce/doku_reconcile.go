package commerce

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func dokuGETSignature(clientID, requestID, timestamp, target, secret string) string {
	component := "Client-Id:" + clientID + "\nRequest-Id:" + requestID +
		"\nRequest-Timestamp:" + timestamp + "\nRequest-Target:" + target
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(component))
	return "HMACSHA256=" + base64.StdEncoding.EncodeToString(mac.Sum(nil))
}

// ReconcileDOKUPayment checks DOKU directly when a notification was missed.
// The response must be signed and match this store's stored invoice and amount.
func (s *Service) ReconcileDOKUPayment(ctx context.Context, storeID, orderID uuid.UUID) (*Order, error) {
	order, err := s.GetOrder(ctx, storeID, orderID)
	if err != nil {
		return nil, err
	}
	attempt, err := s.GetLatestPaymentAttempt(ctx, storeID, orderID)
	if err != nil {
		return nil, err
	}
	if attempt.Provider != "doku" || attempt.ProviderInvoiceNumber == nil {
		return nil, ErrNotFound
	}
	credentials, err := s.LoadDOKUCredentialsForEnvironment(ctx, storeID, attempt.Environment)
	if err != nil {
		return nil, ErrDOKUUnavailable
	}
	if attempt.CheckoutURL == nil {
		if err := s.reconcileDOKUViaMCP(ctx, order, attempt); err != nil {
			return nil, err
		}
		return s.GetOrder(ctx, storeID, orderID)
	}
	target := "/orders/v1/status/" + url.PathEscape(*attempt.ProviderInvoiceNumber)
	baseURL := s.Cfg.DOKUCheckoutBaseURL
	if attempt.Environment == DOKUProduction {
		baseURL = "https://api.doku.com"
	}
	requestID, timestamp := uuid.NewString(), time.Now().UTC().Format(time.RFC3339)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(baseURL, "/")+target, nil)
	if err != nil {
		return nil, ErrDOKUUnavailable
	}
	req.Header.Set("Client-Id", credentials.CheckoutClientID)
	req.Header.Set("Request-Id", requestID)
	req.Header.Set("Request-Timestamp", timestamp)
	req.Header.Set("Signature", dokuGETSignature(credentials.CheckoutClientID, requestID, timestamp, target, credentials.CheckoutSecret))
	res, err := (&http.Client{Timeout: 12 * time.Second}).Do(req)
	if err != nil {
		return nil, fmt.Errorf("%w: status inquiry failed", ErrDOKUUnavailable)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%w: status %d", ErrDOKUUnavailable, res.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return nil, ErrDOKUUnavailable
	}
	responseTimestamp := res.Header.Get("Response-Timestamp")
	if responseTimestamp == "" {
		return nil, ErrDOKUUnavailable
	}
	component := "Client-Id:" + credentials.CheckoutClientID + "\nRequest-Id:" + requestID +
		"\nResponse-Timestamp:" + responseTimestamp + "\nRequest-Target:" + target
	mac := hmac.New(sha256.New, []byte(credentials.CheckoutSecret))
	_, _ = mac.Write([]byte(component))
	expected := "HMACSHA256=" + base64.StdEncoding.EncodeToString(mac.Sum(nil))
	if !hmac.Equal([]byte(expected), []byte(res.Header.Get("Signature"))) {
		return nil, ErrForbidden
	}
	var result struct {
		Order struct {
			InvoiceNumber string `json:"invoice_number"`
			Amount        any    `json:"amount"`
		} `json:"order"`
		Transaction struct {
			Status string `json:"status"`
		} `json:"transaction"`
	}
	if json.Unmarshal(body, &result) != nil {
		return nil, ErrDOKUUnavailable
	}
	amount, err := dokuAmount(result.Order.Amount)
	if err != nil || result.Order.InvoiceNumber != *attempt.ProviderInvoiceNumber || amount != attempt.AmountIDR || amount != order.TotalIDR {
		return nil, ErrForbidden
	}
	if err := s.applyDOKUStatus(ctx, storeID, attempt.ID, result.Order.InvoiceNumber, amount, result.Transaction.Status); err != nil {
		return nil, err
	}
	return s.GetOrder(ctx, storeID, orderID)
}

func (s *Service) applyDOKUStatus(ctx context.Context, storeID, attemptID uuid.UUID, invoice string, amount int64, status string) error {
	status = strings.ToUpper(strings.TrimSpace(status))
	if status == "" {
		return ErrInvalidInput
	}
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var orderID uuid.UUID
	var paymentID *uuid.UUID
	var storedInvoice string
	var expectedAmount int64
	err = tx.QueryRow(ctx, `SELECT order_id,payment_id,provider_invoice_number,amount_idr FROM payment_attempts WHERE id=$1 AND store_id=$2 AND provider='doku' FOR UPDATE`, attemptID, storeID).Scan(&orderID, &paymentID, &storedInvoice, &expectedAmount)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if invoice != storedInvoice || amount != expectedAmount {
		return ErrForbidden
	}
	if _, err := tx.Exec(ctx, `UPDATE payment_attempts SET status=$2, updated_at=now() WHERE id=$1`, attemptID, strings.ToLower(status)); err != nil {
		return err
	}
	if status == "SUCCESS" {
		if paymentID == nil {
			return ErrForbidden
		}
		paymentTag, err := tx.Exec(ctx, `UPDATE payments SET status='verified', verified_at=COALESCE(verified_at,now()), updated_at=now() WHERE id=$1 AND store_id=$2 AND order_id=$3 AND amount_idr=$4`, *paymentID, storeID, orderID, amount)
		if err != nil {
			return err
		}
		if paymentTag.RowsAffected() != 1 {
			return ErrForbidden
		}
		orderTag, err := tx.Exec(ctx, `UPDATE orders SET payment_status='paid', updated_at=now() WHERE id=$1 AND store_id=$2 AND total_idr=$3 AND payment_status<>'paid'`, orderID, storeID, amount)
		if err != nil {
			return err
		}
		if orderTag.RowsAffected() == 0 {
			var existingStatus string
			if err := tx.QueryRow(ctx, `SELECT payment_status FROM orders WHERE id=$1 AND store_id=$2 AND total_idr=$3`, orderID, storeID, amount).Scan(&existingStatus); err != nil || existingStatus != "paid" {
				return ErrForbidden
			}
		}
	}
	return tx.Commit(ctx)
}
