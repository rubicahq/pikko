#!/usr/bin/env python3
"""Read-only catalog and storefront inspection on the production VPS."""

import subprocess


def query(statement):
    result = subprocess.run(
        ["sudo", "-n", "docker", "exec", "-i", "pikko-postgres", "sh", "-c",
         'psql -X -A -t -F "|" -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'],
        input=statement, text=True, capture_output=True, check=True,
    )
    return result.stdout.strip()


print("STORE")
print(query("SELECT id,name,slug,publication_status,checkout_enabled FROM stores WHERE slug='rick-store';"))
print("STOREFRONT")
print(query("""SELECT sc.channel,sc.theme_id,sc.background_color,sc.text_color,sc.primary_color,
    COALESCE(sc.logo_file_id::text,''),COALESCE(sc.favicon_file_id::text,''),
    COALESCE(sc.store_icon_file_id::text,''),left(COALESCE(sc.description,''),150)
    FROM storefront_configs sc JOIN stores s ON s.id=sc.store_id
    WHERE s.slug='rick-store' ORDER BY sc.channel;"""))
print("BRANDING_FILES")
print(query("""SELECT f.id,f.purpose,f.content_type,f.size_bytes,f.original_filename,f.storage_key
    FROM stored_files f JOIN stores s ON s.id=f.store_id WHERE s.slug='rick-store'
    AND f.purpose IN ('logo','favicon','store_icon') ORDER BY f.created_at DESC LIMIT 15;"""))
print("PRODUCTS")
print(query("""SELECT p.id,p.name,p.slug,p.brand,p.base_price_idr,p.status,
    (SELECT count(*) FROM product_images pi WHERE pi.product_id=p.id)
    FROM products p JOIN stores s ON s.id=p.store_id WHERE s.slug='rick-store'
    ORDER BY p.created_at,p.name LIMIT 100;"""))
