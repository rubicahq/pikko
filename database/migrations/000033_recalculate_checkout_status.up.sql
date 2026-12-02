-- Reconcile stores created before checkout readiness was refreshed after
-- payment or fulfillment setup. Sandbox credentials are valid for test checkout.
WITH readiness AS (
  SELECT s.id, s.archived_at IS NULL
    AND EXISTS (
        SELECT 1 FROM store_payment_methods pm
        WHERE pm.store_id = s.id AND pm.is_enabled = true
          AND (pm.method_type <> 'doku_checkout' OR EXISTS (
              SELECT 1 FROM store_doku_credentials dc
              WHERE dc.store_id = s.id
                AND dc.environment = COALESCE(
                    (SELECT active_environment FROM store_doku_settings WHERE store_id = s.id),
                    'sandbox'
                )
                AND dc.checkout_client_id <> ''
                AND octet_length(dc.checkout_secret_ciphertext) > 0
          ))
    )
    AND EXISTS (
        SELECT 1 FROM store_fulfillment_settings f
        WHERE f.store_id = s.id
          AND (f.shipping_enabled OR f.free_shipping_enabled OR f.pickup_enabled)
    ) AS enabled
  FROM stores s
)
UPDATE stores s
SET checkout_enabled = r.enabled, updated_at = now()
FROM readiness r
WHERE s.id = r.id AND s.checkout_enabled IS DISTINCT FROM r.enabled;
