package commerce

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/rubicahq/pikko/services/api/internal/config"
	"github.com/rubicahq/pikko/services/api/internal/email"
	"github.com/rubicahq/pikko/services/api/internal/files"
	"github.com/rubicahq/pikko/services/api/internal/jobs"
	"github.com/rubicahq/pikko/services/api/internal/storage"
	"github.com/rubicahq/pikko/services/api/internal/urls"
)

type Service struct {
	DB       *pgxpool.Pool
	Cfg      *config.Config
	Files    *files.Service
	Storage  storage.ObjectStore
	Email    *email.Service
	Outbox   *jobs.Outbox
	URLs     *urls.Generator
	Logger   *slog.Logger
	Notifier Notifier
}

func (s *Service) refreshCheckoutEnabled(ctx context.Context, storeID uuid.UUID) error {
	var hasPayment bool
	err := s.DB.QueryRow(ctx, `
		SELECT EXISTS(
			SELECT 1 FROM store_payment_methods pm
			WHERE pm.store_id=$1 AND pm.is_enabled=true
			  AND (pm.method_type <> 'doku_checkout' OR EXISTS (
				SELECT 1 FROM store_doku_credentials dc
				WHERE dc.store_id=$1 AND dc.environment=COALESCE(
					(SELECT active_environment FROM store_doku_settings WHERE store_id=$1), 'sandbox')
				  AND dc.checkout_client_id <> ''
				  AND octet_length(dc.checkout_secret_ciphertext) > 0
			  ))
		)
	`, storeID).Scan(&hasPayment)
	if err != nil {
		return err
	}
	var ship, freeShip, pickup bool
	err = s.DB.QueryRow(ctx, `
		SELECT COALESCE(shipping_enabled,false), COALESCE(free_shipping_enabled,false), COALESCE(pickup_enabled,false)
		FROM store_fulfillment_settings WHERE store_id=$1
	`, storeID).Scan(&ship, &freeShip, &pickup)
	if errors.Is(err, pgx.ErrNoRows) {
		// no row → fulfillment not configured
		ship, freeShip, pickup = false, false, false
	} else if err != nil {
		return err
	}
	hasFulfillment := ship || freeShip || pickup
	enabled := hasPayment && hasFulfillment
	_, err = s.DB.Exec(ctx, `
		UPDATE stores SET checkout_enabled=($2 AND archived_at IS NULL), updated_at=now() WHERE id=$1
	`, storeID, enabled)
	return err
}

// RefreshCheckoutStatus recalculates the persisted flag from saved payment and
// fulfillment settings. It is used when older stores have a stale flag.
func (s *Service) RefreshCheckoutStatus(ctx context.Context, storeID uuid.UUID) (bool, error) {
	if err := s.refreshCheckoutEnabled(ctx, storeID); err != nil {
		return false, err
	}
	var enabled bool
	err := s.DB.QueryRow(ctx, `SELECT checkout_enabled FROM stores WHERE id=$1`, storeID).Scan(&enabled)
	return enabled, err
}

func normalizeEmail(emailAddr string) string {
	return strings.ToLower(strings.TrimSpace(emailAddr))
}

func ptrStr(s string) *string {
	s = strings.TrimSpace(s)
	if s == "" {
		return nil
	}
	return &s
}

func derefStr(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

func (s *Service) now() time.Time {
	return time.Now().UTC()
}
