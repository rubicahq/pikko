"""One opt-in Rick Store sandbox checkout smoke test. Never sends live payments."""

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

BASE = "https://app.pikko.site/api/v1/public"
STORE = "rick-store"


def call(method, path, payload=None):
    body = None if payload is None else json.dumps(payload).encode()
    request = urllib.request.Request(
        BASE + path,
        data=body,
        method=method,
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=45) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        detail = error.read(1000).decode(errors="replace")
        safe_path = path.split('?')[0]
        if "/tracking/" in safe_path:
            safe_path = safe_path.split("/tracking/")[0] + "/tracking/[redacted]"
        raise RuntimeError(f"{method} {safe_path}: HTTP {error.code}: {detail}") from error


def run():
    banks = call("GET", f"/stores/{STORE}/checkout/doku-va/banks")
    if banks.get("reason") != "ready_sandbox" or "BCA" not in banks.get("banks", []):
        raise RuntimeError("Rick Store must have active sandbox mode and BCA VA before creating a demo order")

    products = call("GET", f"/stores/{STORE}/products").get("products", [])
    selected = None
    for product in products:
        if not product.get("ready_stock_eligible") or product.get("availability") != "available":
            continue
        if product.get("contact_for_price") or product.get("base_price_idr", 0) <= 0:
            continue
        detail = call("GET", f"/stores/{STORE}/products/{urllib.parse.quote(product['slug'])}").get("product", {})
        variants = detail.get("variants") or []
        candidates = [variant for variant in variants if variant.get("availability") == "available" and (variant.get("stock_quantity") is None or variant["stock_quantity"] > 0)]
        if variants and not candidates:
            continue
        item = {"product_id": product["id"], "quantity": 1}
        if candidates:
            item["variant_id"] = candidates[0]["id"]
        try:
            preview = call("POST", f"/stores/{STORE}/checkout/preview", {"items": [item]}).get("preview", {})
        except RuntimeError:
            continue
        fulfillment = preview.get("fulfillment") or {}
        method = "pickup" if fulfillment.get("pickup_enabled") else "free_shipping" if fulfillment.get("free_shipping_enabled") else "shipping"
        if method == "shipping" and not fulfillment.get("shipping_enabled"):
            continue
        try:
            preview = call("POST", f"/stores/{STORE}/checkout/preview", {"items": [item], "fulfillment_method": method}).get("preview", {})
        except RuntimeError:
            continue
        payment = next((m for m in preview.get("payment_methods") or [] if m.get("method_type") == "doku_checkout" and m.get("is_enabled")), None)
        if preview.get("checkout_enabled") and preview.get("minimum_ok") and payment:
            selected = item, method, preview, payment
            break
    if not selected:
        raise RuntimeError("No eligible Rick Store product, fulfillment, and DOKU payment combination")

    item, method, preview, payment = selected
    payload = {
        "items": [item],
        "customer_name": "Rick VA Sandbox Demo",
        "customer_email": "rick.va.sandbox.demo@example.com",
        "fulfillment_method": method,
        "payment_method_id": payment["id"],
        "doku_va_bank": "BCA",
        "idempotency_key": "rick-va-sandbox-smoke-" + os.environ["PIKKO_SMOKE_RUN_ID"],
        "client_expected_total_idr": preview["total_idr"],
    }
    if method != "pickup":
        payload["shipping_address"] = {"recipient_name": "Rick VA Sandbox Demo", "line1": "Jl. Contoh 1", "city": "Jakarta", "country": "ID"}
    result = call("POST", f"/stores/{STORE}/checkout/submit", payload)
    va = result.get("virtual_account") or {}
    if result.get("checkout_url") or va.get("bank") != "BCA" or not (va.get("number") or "").isdigit():
        raise RuntimeError("DOKU did not return a BCA VA; order may have been created. Inspect the API error before retrying")
    token = result.get("tracking_token")
    if not token:
        raise RuntimeError("VA created but no tracking token returned")
    tracking = call("GET", f"/tracking/{urllib.parse.quote(token)}").get("tracking", {})
    saved = (tracking.get("payment") or {}).get("account_number_snapshot")
    if saved != va["number"]:
        raise RuntimeError("DOKU VA and tracking payment number differ")
    order_number = (result.get("order") or {}).get("order_number", "unknown")
    print(f"::notice title=Rick Store sandbox BCA VA::order={order_number} VA_last4={va['number'][-4:]} status={tracking.get('order', {}).get('payment_status', 'unknown')}")


if __name__ == "__main__":
    try:
        run()
    except Exception as error:
        print(f"::error title=Rick Store sandbox BCA VA smoke::{error}", file=sys.stderr)
        sys.exit(1)
