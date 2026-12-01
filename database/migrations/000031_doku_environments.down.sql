ALTER TABLE payment_attempts DROP COLUMN environment;
DROP TABLE store_doku_settings;
DELETE FROM store_doku_credentials WHERE environment='production';
UPDATE store_doku_credentials SET mcp_api_key_ciphertext=decode('','hex')
WHERE mcp_api_key_ciphertext IS NULL;
ALTER TABLE store_doku_credentials ALTER COLUMN mcp_api_key_ciphertext SET NOT NULL;
ALTER TABLE store_doku_credentials DROP CONSTRAINT store_doku_credentials_pkey;
ALTER TABLE store_doku_credentials DROP CONSTRAINT store_doku_credentials_environment_check;
ALTER TABLE store_doku_credentials ADD CONSTRAINT store_doku_credentials_environment_check
    CHECK (environment IN ('sandbox'));
ALTER TABLE store_doku_credentials ADD PRIMARY KEY (store_id);
