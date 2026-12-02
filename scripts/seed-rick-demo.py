#!/usr/bin/env python3
"""Seed Rick Store with fictional jastip catalog and DOKU Sandbox checkouts.

Run on the production VPS. Refuses to mutate when DOKU Production is active.
Safe to rerun: product slugs and checkout idempotency keys are stable.
"""

import json
import subprocess
import sys
import urllib.error
import urllib.request


PRODUCTS = [
    ("Tokyo Retro Runner 84", "tokyo-retro-runner-84", 1299000, "TRR84"),
    ("Kyoto Canvas Low", "kyoto-canvas-low", 899000, "KCL"),
    ("Osaka Suede Court", "osaka-suede-court", 1199000, "OSC"),
    ("Harajuku Mesh Runner", "harajuku-mesh-runner", 1399000, "HMR"),
    ("Shibuya Leather Low", "shibuya-leather-low", 1499000, "SLL"),
    ("Sapporo Trail Sneaker", "sapporo-trail-sneaker", 1599000, "STS"),
    ("Kobe Nylon Cap", "kobe-nylon-cap", 349000, "KNC"),
    ("Ueno Crossbody Bag", "ueno-crossbody-bag", 549000, "UCB"),
    ("Nagoya Boxy Tee", "nagoya-boxy-tee", 429000, "NBT"),
    ("Fukuoka Street Socks", "fukuoka-street-socks", 149000, "FSS"),
]


def sql(query):
    proc = subprocess.run(
        ["sudo", "-n", "docker", "exec", "-i", "pikko-postgres", "sh", "-c",
         'psql -X -A -t -F "|" -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'],
        input=query, text=True, capture_output=True, check=False,
    )
    if proc.returncode:
        raise RuntimeError("Database query failed: " + proc.stderr.strip()[:500])
    return [line for line in proc.stdout.splitlines() if line and not line.startswith("INSERT ")]


def literal(value):
    return "'" + value.replace("'", "''") + "'"


def one(query):
    rows = sql(query)
    if len(rows) != 1:
        raise RuntimeError("Expected exactly one database row; got " + str(len(rows)))
    return rows[0].split("|")


def main():
    store_id, status, checkout = one(
        "SELECT id, publication_status, checkout_enabled FROM stores WHERE slug='rick-store';"
    )
    environment, credential_count = one(
        "SELECT COALESCE((SELECT active_environment FROM store_doku_settings WHERE store_id="
        + literal(store_id) + "),'sandbox'), "
        "(SELECT count(*) FROM store_doku_credentials WHERE store_id="
        + literal(store_id) + " AND environment='sandbox' "
        "AND length(checkout_client_id)>0 AND length(checkout_secret_ciphertext)>0);"
    )
    if environment != "sandbox" or credential_count != "1":
        raise RuntimeError("Refusing seed: DOKU Sandbox is not active and configured")
    print("Checking DOKU payment method", flush=True)
    payment_id = one(
        "SELECT id FROM store_payment_methods WHERE store_id=" + literal(store_id)
        + " AND method_type='doku_checkout' AND is_enabled=true ORDER BY display_order,id LIMIT 1;"
    )[0]
    print("Checking fulfillment settings", flush=True)
    sql("INSERT INTO store_fulfillment_settings (store_id,pickup_enabled,pickup_instructions) "
        "VALUES (" + literal(store_id) + ",true,'Demo jastip: ambil pesanan setelah barang tiba di Indonesia') "
        "ON CONFLICT (store_id) DO NOTHING;")
    pickup, free_shipping, shipping = one(
        "SELECT pickup_enabled,free_shipping_enabled,shipping_enabled "
        "FROM store_fulfillment_settings WHERE store_id=" + literal(store_id) + ";"
    )
    fulfillment = ("pickup" if pickup == "t" else
                   "free_shipping" if free_shipping == "t" else
                   "shipping" if shipping == "t" else None)
    if not fulfillment:
        raise RuntimeError("No fulfillment method enabled for Rick Store")
    print(f"Rick Store verified: DOKU Sandbox active; original publication={status}, checkout={checkout}", flush=True)

    ids = []
    for name, slug, price, sku in PRODUCTS:
        description = "Demo jastip sneakers dan streetwear pria dari Jepang. Barang dan harga fiktif untuk simulasi DOKU Sandbox."
        sql(
            "INSERT INTO products (store_id,name,slug,description,sku,brand,base_price_idr,"
            "ready_stock_eligible,preorder_eligible,availability,inventory_mode,status) VALUES ("
            + ",".join(map(literal, [store_id, name, slug, description, "RICK-DEMO-" + sku, "Rick Japan Demo"]))
            + f",{price},true,true,'available','unlimited','published') "
            "ON CONFLICT (store_id,slug) DO NOTHING;"
        )
        ids.append(one("SELECT id FROM products WHERE store_id=" + literal(store_id)
                       + " AND slug=" + literal(slug) + ";")[0])
    print("Demo products ready: " + str(len(ids)), flush=True)

    # Public checkout requires both flags. Restore their exact previous values,
    # including when a DOKU request fails partway through the batch.
    sql("UPDATE stores SET publication_status='published', checkout_enabled=true WHERE id="
        + literal(store_id) + ";")
    results = []
    try:
        create_orders(ids, payment_id, fulfillment, results)
    finally:
        sql("UPDATE stores SET publication_status=" + literal(status)
            + ", checkout_enabled=" + ("true" if checkout == "t" else "false")
            + " WHERE id=" + literal(store_id) + ";")
        print("Rick Store publication and checkout settings restored", flush=True)

    count = one(
        "SELECT count(*) FROM payment_attempts pa JOIN orders o ON o.id=pa.order_id "
        "WHERE o.store_id=" + literal(store_id) + " AND o.idempotency_key LIKE "
        "'rick-jastip-jp-demo-20261202-%' AND pa.provider='doku' "
        "AND pa.environment='sandbox' AND pa.checkout_url IS NOT NULL;"
    )[0]
    if int(count) < 20:
        raise RuntimeError(f"Expected 20 persisted Sandbox checkout links, found {count}")
    print("VERIFIED_SANDBOX_CHECKOUTS=" + count, flush=True)
    for number, order_number, url in results:
        print(f"RICK_DEMO_ORDER_{number:02d}={order_number}|{url}", flush=True)


def create_orders(ids, payment_id, fulfillment, results):
    for index in range(20):
        number = index + 1
        payload = {
            "items": [{"product_id": ids[index % len(ids)], "quantity": 1 + (index % 3 == 0)}],
            "customer_name": f"Demo Jastip {number:02d}",
            "customer_email": f"rick.jastip.demo{number:02d}@example.com",
            "fulfillment_method": fulfillment,
            "payment_method_id": payment_id,
            "idempotency_key": f"rick-jastip-jp-demo-20261202-{number:02d}",
            "customer_notes": "Fiktif: jastip Jepang, simulasi checkout Sandbox.",
        }
        if fulfillment != "pickup":
            payload["shipping_address"] = {
                "recipient_name": payload["customer_name"], "line1": "Jl. Demo No. 1",
                "city": "Jakarta", "province": "DKI Jakarta", "postal_code": "10110", "country": "ID",
            }
        request = urllib.request.Request(
            "http://127.0.0.1:8100/api/v1/public/stores/rick-store/checkout/submit",
            data=json.dumps(payload).encode(), headers={"Content-Type": "application/json"}, method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                result = json.load(response)
        except urllib.error.HTTPError as exc:
            raise RuntimeError(f"Checkout {number:02d} failed ({exc.code}): "
                               + exc.read().decode(errors="replace")[:500]) from exc
        url = result.get("checkout_url")
        if not url:
            raise RuntimeError(f"Checkout {number:02d} returned no DOKU URL")
        order = result.get("order") or {}
        results.append((number, order.get("order_number", ""), url))
        print(f"Checkout ready: {number:02d}/20", flush=True)

if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("SEED_ERROR: " + str(exc), file=sys.stderr)
        sys.exit(1)
