package commerce

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type DOKUCredentialInput struct {
	Environment      string `json:"environment"`
	CheckoutClientID string `json:"checkout_client_id"`
	CheckoutSecret   string `json:"checkout_secret"`
	MCPClientID      string `json:"mcp_client_id"`
	MCPAPIKey        string `json:"mcp_api_key"`
}

type DOKUCredentialStatus struct {
	CheckoutClientID   string    `json:"checkout_client_id"`
	MCPClientID        string    `json:"mcp_client_id"`
	CheckoutConfigured bool      `json:"checkout_configured"`
	MCPConfigured      bool      `json:"mcp_configured"`
	Environment        string    `json:"environment"`
	ActiveEnvironment  string    `json:"active_environment"`
	UpdatedAt          time.Time `json:"updated_at"`
}

type DOKUCredentials struct {
	StoreID          uuid.UUID
	Environment      string
	CheckoutClientID string
	CheckoutSecret   string
	MCPClientID      string
	MCPAPIKey        string
}

const (
	DOKUSandbox    = "sandbox"
	DOKUProduction = "production"
)

func validDOKUEnvironment(environment string) bool {
	return environment == DOKUSandbox || environment == DOKUProduction
}

func credentialAAD(storeID uuid.UUID, environment, kind string) string {
	if environment == DOKUSandbox {
		return storeID.String() + ":" + kind // preserve existing sandbox ciphertext
	}
	return storeID.String() + ":" + environment + ":" + kind
}

func (s *Service) GetDOKUActiveEnvironment(ctx context.Context, storeID uuid.UUID) (string, error) {
	var environment string
	err := s.DB.QueryRow(ctx, `SELECT active_environment FROM store_doku_settings WHERE store_id=$1`, storeID).Scan(&environment)
	if errors.Is(err, pgx.ErrNoRows) {
		return DOKUSandbox, nil
	}
	return environment, err
}

func (s *Service) SetDOKUActiveEnvironment(ctx context.Context, storeID uuid.UUID, environment string) (*DOKUCredentialStatus, error) {
	if !validDOKUEnvironment(environment) {
		return nil, ErrInvalidInput
	}
	if _, err := s.LoadDOKUCredentialsForEnvironment(ctx, storeID, environment); err != nil {
		return nil, ErrDOKUUnavailable
	}
	_, err := s.DB.Exec(ctx, `INSERT INTO store_doku_settings (store_id,active_environment)
		VALUES ($1,$2) ON CONFLICT (store_id) DO UPDATE SET active_environment=EXCLUDED.active_environment,updated_at=now()`, storeID, environment)
	if err != nil {
		return nil, err
	}
	if err := s.refreshCheckoutEnabled(ctx, storeID); err != nil {
		return nil, err
	}
	return s.GetDOKUCredentialStatusForEnvironment(ctx, storeID, environment)
}

func (s *Service) credentialAEAD() (cipher.AEAD, error) {
	if s == nil || s.Cfg == nil || strings.TrimSpace(s.Cfg.DOKUCredentialEncryptionKey) == "" {
		return nil, ErrDOKUUnavailable
	}
	key, err := base64.StdEncoding.DecodeString(strings.TrimSpace(s.Cfg.DOKUCredentialEncryptionKey))
	if err != nil || len(key) != 32 {
		return nil, fmt.Errorf("%w: invalid credential encryption key", ErrDOKUUnavailable)
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

func (s *Service) encryptCredential(plain, aad string) ([]byte, error) {
	aead, err := s.credentialAEAD()
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, aead.NonceSize())
	if _, err = io.ReadFull(rand.Reader, nonce); err != nil {
		return nil, err
	}
	return aead.Seal(nonce, nonce, []byte(plain), []byte(aad)), nil
}

func (s *Service) decryptCredential(ciphertext []byte, aad string) (string, error) {
	aead, err := s.credentialAEAD()
	if err != nil {
		return "", err
	}
	if len(ciphertext) < aead.NonceSize() {
		return "", ErrDOKUUnavailable
	}
	plain, err := aead.Open(nil, ciphertext[:aead.NonceSize()], ciphertext[aead.NonceSize():], []byte(aad))
	if err != nil {
		return "", ErrDOKUUnavailable
	}
	return string(plain), nil
}

func (s *Service) UpsertDOKUCredentials(ctx context.Context, storeID uuid.UUID, in DOKUCredentialInput) (*DOKUCredentialStatus, error) {
	if in.Environment == "" {
		in.Environment = DOKUSandbox
	}
	if !validDOKUEnvironment(in.Environment) {
		return nil, ErrInvalidInput
	}
	in.CheckoutClientID = strings.TrimSpace(in.CheckoutClientID)
	in.CheckoutSecret = strings.TrimSpace(in.CheckoutSecret)
	in.MCPClientID = strings.TrimSpace(in.MCPClientID)
	in.MCPAPIKey = strings.TrimSpace(in.MCPAPIKey)
	if in.CheckoutClientID == "" || in.CheckoutSecret == "" || (in.MCPClientID == "") != (in.MCPAPIKey == "") {
		return nil, ErrInvalidInput
	}
	checkoutCipher, err := s.encryptCredential(in.CheckoutSecret, credentialAAD(storeID, in.Environment, "checkout"))
	if err != nil {
		return nil, err
	}
	var mcpCipher []byte
	if in.MCPAPIKey != "" {
		mcpCipher, err = s.encryptCredential(in.MCPAPIKey, credentialAAD(storeID, in.Environment, "mcp"))
		if err != nil {
			return nil, err
		}
	}
	_, err = s.DB.Exec(ctx, `INSERT INTO store_doku_credentials (store_id,checkout_client_id,checkout_secret_ciphertext,mcp_client_id,mcp_api_key_ciphertext,environment)
		VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (store_id,environment) DO UPDATE SET checkout_client_id=EXCLUDED.checkout_client_id,
		checkout_secret_ciphertext=EXCLUDED.checkout_secret_ciphertext,mcp_client_id=EXCLUDED.mcp_client_id,mcp_api_key_ciphertext=EXCLUDED.mcp_api_key_ciphertext,updated_at=now()`, storeID, in.CheckoutClientID, checkoutCipher, in.MCPClientID, mcpCipher, in.Environment)
	if err != nil {
		return nil, err
	}
	if err := s.refreshCheckoutEnabled(ctx, storeID); err != nil {
		return nil, err
	}
	return s.GetDOKUCredentialStatusForEnvironment(ctx, storeID, in.Environment)
}

func (s *Service) GetDOKUCredentialStatus(ctx context.Context, storeID uuid.UUID) (*DOKUCredentialStatus, error) {
	environment, err := s.GetDOKUActiveEnvironment(ctx, storeID)
	if err != nil {
		return nil, err
	}
	return s.GetDOKUCredentialStatusForEnvironment(ctx, storeID, environment)
}

func (s *Service) GetDOKUCredentialStatusForEnvironment(ctx context.Context, storeID uuid.UUID, environment string) (*DOKUCredentialStatus, error) {
	if !validDOKUEnvironment(environment) {
		return nil, ErrInvalidInput
	}
	active, err := s.GetDOKUActiveEnvironment(ctx, storeID)
	if err != nil {
		return nil, err
	}
	var out DOKUCredentialStatus
	var checkoutCipher, mcpCipher []byte
	err = s.DB.QueryRow(ctx, `SELECT checkout_client_id,checkout_secret_ciphertext,mcp_client_id,mcp_api_key_ciphertext,environment,updated_at FROM store_doku_credentials WHERE store_id=$1 AND environment=$2`, storeID, environment).Scan(&out.CheckoutClientID, &checkoutCipher, &out.MCPClientID, &mcpCipher, &out.Environment, &out.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return &DOKUCredentialStatus{Environment: environment, ActiveEnvironment: active}, nil
	}
	if err != nil {
		return nil, err
	}
	out.CheckoutConfigured = len(checkoutCipher) > 0
	out.MCPConfigured = len(mcpCipher) > 0
	out.ActiveEnvironment = active
	return &out, nil
}

func (s *Service) LoadDOKUCredentials(ctx context.Context, storeID uuid.UUID) (*DOKUCredentials, error) {
	environment, err := s.GetDOKUActiveEnvironment(ctx, storeID)
	if err != nil {
		return nil, err
	}
	return s.LoadDOKUCredentialsForEnvironment(ctx, storeID, environment)
}

func (s *Service) LoadDOKUCredentialsForEnvironment(ctx context.Context, storeID uuid.UUID, environment string) (*DOKUCredentials, error) {
	if !validDOKUEnvironment(environment) {
		return nil, ErrInvalidInput
	}
	var out DOKUCredentials
	var checkoutCipher, mcpCipher []byte
	out.StoreID = storeID
	out.Environment = environment
	err := s.DB.QueryRow(ctx, `SELECT checkout_client_id,checkout_secret_ciphertext,mcp_client_id,mcp_api_key_ciphertext FROM store_doku_credentials WHERE store_id=$1 AND environment=$2`, storeID, environment).Scan(&out.CheckoutClientID, &checkoutCipher, &out.MCPClientID, &mcpCipher)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrDOKUUnavailable
	}
	if err != nil {
		return nil, err
	}
	out.CheckoutSecret, err = s.decryptCredential(checkoutCipher, credentialAAD(storeID, environment, "checkout"))
	if err != nil {
		return nil, err
	}
	if len(mcpCipher) > 0 {
		out.MCPAPIKey, err = s.decryptCredential(mcpCipher, credentialAAD(storeID, environment, "mcp"))
		if err != nil {
			return nil, err
		}
	}
	return &out, nil
}

func (s *Service) LoadDOKUCredentialsByCheckoutClient(ctx context.Context, clientID string) (*DOKUCredentials, error) {
	var storeID uuid.UUID
	var environment string
	err := s.DB.QueryRow(ctx, `SELECT store_id,environment FROM store_doku_credentials WHERE checkout_client_id=$1`, strings.TrimSpace(clientID)).Scan(&storeID, &environment)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return s.LoadDOKUCredentialsForEnvironment(ctx, storeID, environment)
}
