#!/usr/bin/env python3
"""Refresh Jasti Kicks demo catalog, branding, and 20 DOKU Sandbox orders.

Run on the Pikko VPS after assets are copied to /tmp/jastikicks-assets-20261202.
The old fictional products are archived, never deleted, preserving earlier orders.
"""

import json
import pathlib
import subprocess
import sys
import urllib.error
import urllib.request
import uuid


ASSETS = pathlib.Path("/tmp/jastikicks-assets-20261202")
PRODUCTS = [
    ("Onitsuka Tiger Mexico 66 Yellow/Black", "onitsuka-tiger-mexico-66-yellow-black", "Onitsuka Tiger", 2150000, "onitsuka-mexico66", "OT-M66-YB"),
    ("ASICS GEL-KAYANO 14 White/Graphite Grey", "asics-gel-kayano-14-white-graphite", "ASICS", 2650000, "asics-kayano14", "AS-K14-WG"),
    ("ASICS GEL-1130 Cream/Blue", "asics-gel-1130-cream-blue", "ASICS", 1850000, "asics-gel1130", "AS-1130-CB"),
    ("New Balance 996 Grey", "new-balance-996-grey", "New Balance", 1950000, "newbalance-996", "NB-996-GR"),
    ("New Balance 2002R Rain Cloud", "new-balance-2002r-rain-cloud", "New Balance", 2750000, "newbalance-2002r", "NB-2002R-RC"),
    ("adidas Samba OG White/Black/Gum", "adidas-samba-og-white-black-gum", "adidas", 1999000, "adidas-samba", "AD-SAMBA-WB"),
    ("Nike Air Max 95 Black/Neon", "nike-air-max-95-black-neon", "Nike", 3350000, "nike-airmax95", "NK-AM95-BN"),
    ("Nike Dunk Low Retro White/Black", "nike-dunk-low-retro-white-black", "Nike", 2100000, "nike-dunklow", "NK-DUNK-WB"),
    ("Salomon XT-6 Black", "salomon-xt-6-black", "Salomon", 3250000, "salomon-xt6", "SL-XT6-BK"),
    ("Converse Chuck 70 Hi Black", "converse-chuck-70-hi-black", "Converse", 1450000, "converse-chuck70", "CV-C70-BK"),
]
OLD_SLUGS = [
    "tokyo-retro-runner-84", "kyoto-canvas-low", "osaka-suede-court",
    "harajuku-mesh-runner", "shibuya-leather-low", "sapporo-trail-sneaker",
    "kobe-nylon-cap", "ueno-crossbody-bag", "nagoya-boxy-tee", "fukuoka-street-socks",
]
SIZES = ["26", "26.5", "27", "27.5", "28"]


def sql(query):
    proc = subprocess.run(
        ["sudo", "-n", "docker", "exec", "-i", "pikko-postgres", "sh", "-c",
         'psql -X -A -t -F "|" -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'],
        input=query, text=True, capture_output=True, check=False,
    )
    if proc.returncode:
        raise RuntimeError("Database query failed in " + query[:180] + ": " + proc.stderr.strip()[:500])
    return [line for line in proc.stdout.splitlines() if line and not line.startswith(("INSERT ", "UPDATE "))]


def lit(value):
    return "'" + str(value).replace("'", "''") + "'"


def one(query):
    rows = sql(query)
    if len(rows) != 1:
        raise RuntimeError("Expected one row, got " + str(len(rows)))
    return rows[0].split("|")


def http_get(url):
    with urllib.request.urlopen(url, timeout=15) as response:
        return response.status, response.headers.get("Content-Type", "")


def checkout(payload):
    req = urllib.request.Request(
        "http://127.0.0.1:8100/api/v1/public/stores/rick-store/checkout/submit",
        data=json.dumps(payload).encode(), headers={"Content-Type": "application/json"}, method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as response:
            return json.load(response)
    except urllib.error.HTTPError as exc:
        raise RuntimeError(f"Checkout failed ({exc.code}): " + exc.read().decode(errors="replace")[:500]) from exc


def main():
    store_id, store_name, status, checkout_enabled = one(
        "SELECT id,name,publication_status,checkout_enabled FROM stores WHERE slug='rick-store';"
    )
    environment, credential_count = one(
        "SELECT COALESCE((SELECT active_environment FROM store_doku_settings WHERE store_id="
        + lit(store_id) + "),'sandbox'), "
        "(SELECT count(*) FROM store_doku_credentials WHERE store_id=" + lit(store_id)
        + " AND environment='sandbox' AND length(checkout_client_id)>0 AND length(checkout_secret_ciphertext)>0);"
    )
    if environment != "sandbox" or credential_count != "1":
        raise RuntimeError("Refusing refresh: DOKU Sandbox is not active and configured")
    if status != "published":
        raise RuntimeError("Jasti Kicks storefront is not published")
    payment_id = one("SELECT id FROM store_payment_methods WHERE store_id=" + lit(store_id)
                     + " AND method_type='doku_checkout' AND is_enabled=true LIMIT 1;")[0]
    pickup = one("SELECT pickup_enabled FROM store_fulfillment_settings WHERE store_id=" + lit(store_id) + ";")[0]
    if pickup != "t":
        raise RuntimeError("Pickup checkout is not enabled")
    for _, _, _, _, image_name, _ in PRODUCTS:
        path = ASSETS / (image_name + ".webp")
        if not path.is_file() or path.stat().st_size < 10000:
            raise RuntimeError("Missing catalog image: " + str(path))
    print(f"STORE_READY={store_name}|{store_id}|sandbox", flush=True)

    # The draft already has the Jasti Kicks logo. Published still points to an
    # unrelated older merchant's logo. Use the draft logo and icon consistently.
    logo_id, icon_id = one("SELECT logo_file_id,store_icon_file_id FROM storefront_configs "
                           "WHERE store_id=" + lit(store_id) + " AND channel='draft';")
    if not logo_id or not icon_id:
        raise RuntimeError("Jasti Kicks draft logo/icon is missing")
    logo_type, icon_type = one(
        "SELECT (SELECT content_type FROM stored_files WHERE id=" + lit(logo_id)
        + " AND store_id=" + lit(store_id) + "),(SELECT content_type FROM stored_files WHERE id="
        + lit(icon_id) + " AND store_id=" + lit(store_id) + ");"
    )
    if logo_type != "image/png" or icon_type != "image/png":
        raise RuntimeError("Expected PNG draft logo and icon")
    description = ("Jasti Kicks — jastip sneakers pilihan dari Jepang. "
                   "Model populer, ukuran pilihan, dan update pesanan dalam satu tempat. "
                   "Katalog ini adalah simulasi; foto produk berupa ilustrasi AI dan harga merupakan contoh.")
    sql("UPDATE storefront_configs SET logo_file_id=" + lit(logo_id)
        + ",favicon_file_id=" + lit(icon_id) + ",store_icon_file_id=" + lit(icon_id)
        + ",description=" + lit(description) + ",updated_at=now() WHERE store_id="
        + lit(store_id) + " AND channel='published';")
    print("BRANDING_PUBLISHED_SYNCED=1", flush=True)

    mount = subprocess.run(
        ["sudo", "-n", "docker", "inspect", "pikko-api", "--format",
         '{{range .Mounts}}{{if eq .Destination "/data/storage"}}{{.Source}}{{end}}{{end}}'],
        text=True, capture_output=True, check=True,
    ).stdout.strip()
    if not mount.startswith("/var/lib/docker/volumes/"):
        raise RuntimeError("Unexpected API storage mount")

    product_ids = []
    for name, slug, brand, price, image_name, sku in PRODUCTS:
        description = (f"Jastip Jepang • {brand} {name}. Pilih ukuran dalam cm. "
                       "Ketersediaan dan detail barang dikonfirmasi sebelum pembelian. "
                       "Foto ilustrasi AI, bukan foto resmi produk. Harga simulasi katalog demo.")
        sql("INSERT INTO products (store_id,name,slug,description,sku,brand,base_price_idr,"
            "ready_stock_eligible,preorder_eligible,availability,inventory_mode,status) VALUES ("
            + ",".join(map(lit, [store_id, name, slug, description, "JK-DEMO-" + sku, brand]))
            + f",{price},true,true,'available','unlimited','published') "
            "ON CONFLICT (store_id,slug) DO UPDATE SET name=EXCLUDED.name,description=EXCLUDED.description,"
            "brand=EXCLUDED.brand,base_price_idr=EXCLUDED.base_price_idr,status='published',updated_at=now';")
        product_id = one("SELECT id FROM products WHERE store_id=" + lit(store_id)
                         + " AND slug=" + lit(slug) + ";")[0]
        product_ids.append(product_id)

        option_name = "Ukuran (cm)"
        sql("INSERT INTO product_options (store_id,product_id,name) VALUES ("
            + ",".join(map(lit, [store_id, product_id, option_name]))
            + ") ON CONFLICT (product_id,name) DO NOTHING;")
        option_id = one("SELECT id FROM product_options WHERE product_id=" + lit(product_id)
                        + " AND name=" + lit(option_name) + ";")[0]
        for size in SIZES:
            sql("INSERT INTO product_option_values (store_id,option_id,value) VALUES ("
                + ",".join(map(lit, [store_id, option_id, size]))
                + ") ON CONFLICT (option_id,value) DO NOTHING;")
            value_id = one("SELECT id FROM product_option_values WHERE option_id=" + lit(option_id)
                           + " AND value=" + lit(size) + ";")[0]
            key = option_name + "=" + size
            sql("INSERT INTO product_variants (store_id,product_id,sku,availability,option_key) VALUES ("
                + ",".join(map(lit, [store_id, product_id, "JK-" + sku + "-" + size.replace(".", ""), "available", key]))
                + ") ON CONFLICT (product_id,option_key) DO NOTHING;")
            variant_id = one("SELECT id FROM product_variants WHERE product_id=" + lit(product_id)
                             + " AND option_key=" + lit(key) + ";")[0]
            sql("INSERT INTO variant_option_values (variant_id,option_value_id,store_id) VALUES ("
                + ",".join(map(lit, [variant_id, value_id, store_id])) + ") ON CONFLICT DO NOTHING;")

        existing = one("SELECT count(*) FROM product_images WHERE store_id=" + lit(store_id)
                       + " AND product_id=" + lit(product_id) + ";")[0]
        if existing == "0":
            file_id = str(uuid.uuid4())
            filename = image_name + ".webp"
            key = f"stores/{store_id}/product/{file_id}.webp"
            destination = pathlib.Path(mount) / key
            subprocess.run(["sudo", "-n", "install", "-D", "-m", "644", str(ASSETS / filename), str(destination)], check=True)
            size_bytes = (ASSETS / filename).stat().st_size
            sql("INSERT INTO stored_files (id,store_id,purpose,storage_key,content_type,size_bytes,original_filename) VALUES ("
                + ",".join(map(lit, [file_id, store_id, "product", key, "image/webp", size_bytes, filename])) + ");")
            sql("INSERT INTO product_images (store_id,product_id,file_id,display_order,is_primary) VALUES ("
                + ",".join(map(lit, [store_id, product_id, file_id])) + ",0,true);")
        print("PRODUCT_READY=" + slug, flush=True)

    old_list = ",".join(map(lit, OLD_SLUGS))
    sql("UPDATE products SET status='archived',updated_at=now() WHERE store_id=" + lit(store_id)
        + " AND slug IN (" + old_list + ");")
    print("OLD_DEMO_PRODUCTS_ARCHIVED=10", flush=True)

    image_count = int(one("SELECT count(*) FROM product_images pi JOIN products p ON p.id=pi.product_id "
                          "WHERE p.store_id=" + lit(store_id) + " AND p.slug IN ("
                          + ",".join(map(lit, [p[1] for p in PRODUCTS])) + ");")[0])
    if image_count < 10:
        raise RuntimeError("Expected 10 catalog images, found " + str(image_count))
    with urllib.request.urlopen("http://127.0.0.1:8100/api/v1/public/stores/rick-store", timeout=15) as response:
        public_store = json.load(response)["store"]
    if public_store["storefront"]["logo_file_id"] != logo_id:
        raise RuntimeError("Public storefront still has an outdated logo")
    with urllib.request.urlopen("http://127.0.0.1:8100/api/v1/public/stores/rick-store/products", timeout=15) as response:
        public_products = json.load(response)
    if public_products["total"] != 10 or any(not product.get("images") for product in public_products["products"]):
        raise RuntimeError("Public catalog did not show all 10 products with images")
    print("PUBLIC_STOREFRONT_LOGO_AND_CATALOG_OK=1", flush=True)
    image_id = one("SELECT pi.file_id FROM product_images pi WHERE pi.product_id=" + lit(product_ids[0])
                   + " LIMIT 1;")[0]
    code, content_type = http_get(f"http://127.0.0.1:8100/api/v1/public/files/{store_id}/{image_id}")
    if code != 200 or "image/webp" not in content_type:
        raise RuntimeError("Public product image endpoint did not serve WebP")
    print("PUBLIC_PRODUCT_IMAGE_OK=1", flush=True)

    sql("UPDATE stores SET checkout_enabled=true WHERE id=" + lit(store_id) + ";")
    results = []
    try:
        for index in range(20):
            number = index + 1
            product_id = product_ids[index % len(product_ids)]
            key = "Ukuran (cm)=" + SIZES[index % len(SIZES)]
            variant_id = one("SELECT id FROM product_variants WHERE product_id=" + lit(product_id)
                             + " AND option_key=" + lit(key) + ";")[0]
            payload = {
                "items": [{"product_id": product_id, "variant_id": variant_id, "quantity": 1}],
                "customer_name": f"Demo Jasti Kicks {number:02d}",
                "customer_email": f"jastikicks.demo{number:02d}@example.com",
                "fulfillment_method": "pickup", "payment_method_id": payment_id,
                "idempotency_key": f"jastikicks-real-demo-20261202-{number:02d}",
                "customer_notes": "Simulasi jastip sneakers Jepang dan DOKU Sandbox.",
            }
            result = checkout(payload)
            if not result.get("checkout_url"):
                raise RuntimeError("DOKU checkout URL missing for order " + str(number))
            results.append((result["order"]["order_number"], result["checkout_url"]))
            print(f"NEW_CHECKOUT_READY={number:02d}/20", flush=True)
    finally:
        sql("UPDATE stores SET checkout_enabled=" + ("true" if checkout_enabled == "t" else "false")
            + " WHERE id=" + lit(store_id) + ";")
        print("CHECKOUT_SETTING_RESTORED=1", flush=True)

    count = int(one("SELECT count(*) FROM payment_attempts pa JOIN orders o ON o.id=pa.order_id "
                    "WHERE o.store_id=" + lit(store_id)
                    + " AND o.idempotency_key LIKE 'jastikicks-real-demo-20261202-%' "
                    "AND pa.provider='doku' AND pa.environment='sandbox' AND pa.checkout_url IS NOT NULL;")[0])
    if count != 20:
        raise RuntimeError("Expected 20 new Sandbox checkouts, found " + str(count))
    print(f"VERIFIED_PRODUCTS=10 VERIFIED_IMAGES={image_count} VERIFIED_NEW_ORDERS={count}", flush=True)
    for number, url in results:
        print("NEW_ORDER=" + number + "|" + url, flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("REFRESH_ERROR: " + str(exc), file=sys.stderr)
        sys.exit(1)
