ALTER TABLE store_doku_credentials DROP CONSTRAINT store_doku_credentials_pkey;
ALTER TABLE store_doku_credentials DROP CONSTRAINT store_doku_credentials_environment_check;
ALTER TABLE store_doku_credentials ADD CONSTRAINT store_doku_credentials_environment_check
    CHECK (environment IN ('sandbox', 'production'));
ALTER TABLE store_doku_credentials ADD PRIMARY KEY (store_id, environment);
ALTER TABLE store_doku_credentials ALTER COLUMN mcp_api_key_ciphertext DROP NOT NULL;

CREATE TABLE store_doku_settings (
    store_id UUID PRIMARY KEY REFERENCES stores(id) ON DELETE CASCADE,
    active_environment TEXT NOT NULL DEFAULT 'sandbox'
        CHECK (active_environment IN ('sandbox', 'production')),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE payment_attempts ADD COLUMN environment TEXT NOT NULL DEFAULT 'sandbox'
    CHECK (environment IN ('sandbox', 'production'));
