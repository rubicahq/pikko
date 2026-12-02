"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { apiFetch, formatIDR } from "@/lib/api";
import { clearCart, onCartChanged, readCart, type CartLine } from "@/lib/cart";

type Preview = {
  total_idr: number;
  checkout_enabled: boolean;
  minimum_ok: boolean;
  minimum_message?: string;
  fulfillment?: { pickup_enabled: boolean; shipping_enabled: boolean; free_shipping_enabled: boolean; shipping_fee_idr: number };
  payment_methods?: { id: string; method_type: string; is_enabled: boolean }[];
  lines?: { product_name: string; quantity: number }[];
};

export type ConnieCheckoutResult = { checkoutUrl?: string; trackingToken: string; orderNumber: string };

export function ConnieCheckout({ storeSlug, onBack, onComplete }: {
  storeSlug: string;
  onBack: () => void;
  onComplete: (result: ConnieCheckoutResult) => void;
}) {
  const [cart, setCart] = useState<CartLine[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [method, setMethod] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [recipient, setRecipient] = useState("");
  const [line1, setLine1] = useState("");
  const [city, setCity] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submitKey = useRef<string | null>(null);

  useEffect(() => {
    setCart(readCart(storeSlug));
    return onCartChanged(storeSlug, setCart);
  }, [storeSlug]);

  const groupKey = cart[0]?.batchId ? `preorder:${cart[0].batchId}` : "ready_stock";
  const lines = useMemo(() => cart.filter((line) => (line.batchId ? `preorder:${line.batchId}` : "ready_stock") === groupKey), [cart, groupKey]);
  const items = useMemo(() => lines.map((line) => ({ product_id: line.productId, variant_id: line.variantId || undefined, batch_id: line.batchId || undefined, quantity: line.quantity })), [lines]);

  useEffect(() => {
    if (!items.length) return;
    let cancelled = false;
    apiFetch<{ preview: Preview }>(`/api/v1/public/stores/${storeSlug}/checkout/preview`, {
      method: "POST",
      body: { items, fulfillment_method: method || undefined },
    }).then(({ preview: next }) => {
      if (cancelled) return;
      setPreview(next);
      setError("");
      if (!method && next.fulfillment) {
        if (next.fulfillment.shipping_enabled) setMethod("shipping");
        else if (next.fulfillment.free_shipping_enabled) setMethod("free_shipping");
        else if (next.fulfillment.pickup_enabled) setMethod("pickup");
      }
    }).catch((cause) => { if (!cancelled) setError(cause instanceof Error ? cause.message : "Checkout belum tersedia."); });
    return () => { cancelled = true; };
  }, [items, method, storeSlug]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const paymentMethod = preview?.payment_methods?.find((item) => item.method_type === "doku_checkout" && item.is_enabled);
    if (!preview || !paymentMethod || !method || busy) return;
    setBusy(true);
    setError("");
    const idempotencyKey = submitKey.current || crypto.randomUUID();
    submitKey.current = idempotencyKey;
    try {
      const needsAddress = method === "shipping" || method === "free_shipping";
      const result = await apiFetch<{ order: { order_number: string }; checkout_url?: string; tracking_token: string }>(
        `/api/v1/public/stores/${storeSlug}/checkout/submit`,
        { method: "POST", body: {
          items,
          customer_name: name,
          customer_email: email,
          customer_phone: phone || undefined,
          fulfillment_method: method,
          shipping_address: needsAddress ? { recipient_name: recipient || name, line1, city, country: "ID" } : undefined,
          payment_method_id: paymentMethod.id,
          idempotency_key: idempotencyKey,
          client_expected_total_idr: preview.total_idr,
        } },
      );
      clearCart(storeSlug, groupKey);
      submitKey.current = null;
      onComplete({ checkoutUrl: result.checkout_url, trackingToken: result.tracking_token, orderNumber: result.order.order_number });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Pesanan belum dapat dibuat. Coba lagi.");
    } finally { setBusy(false); }
  }

  const f = preview?.fulfillment;
  const needsAddress = method === "shipping" || method === "free_shipping";
  const hasDOKU = preview?.payment_methods?.some((item) => item.method_type === "doku_checkout" && item.is_enabled);

  return <div className="space-y-4 text-sm">
    <button type="button" onClick={onBack} className="text-foreground-secondary hover:underline">← Kembali ke chat</button>
    <div><h3 className="text-base font-semibold">Checkout bersama Connie</h3><p className="mt-1 text-foreground-secondary">Isi data pesanan. DOKU akan membuka pembayaran di halaman ini.</p></div>
    {!lines.length ? <p>Keranjang kosong. <Link href={`/${storeSlug}`} className="underline">Lihat produk</Link></p> : null}
    {error ? <p role="alert" className="rounded-md bg-error/5 p-3 text-error">{error}</p> : null}
    {lines.length > 0 && preview ? <form onSubmit={submit} className="space-y-4">
      <div className="space-y-1 rounded-lg bg-surface p-3">{(preview.lines || []).map((line, index) => <p key={index}>{line.product_name} × {line.quantity}</p>)}<p className="border-t border-border pt-2 font-semibold">Total {formatIDR(preview.total_idr)}</p></div>
      <label className="block space-y-1"><span>Nama lengkap</span><input required minLength={2} value={name} onChange={(event) => setName(event.target.value)} className="w-full rounded-md border border-border bg-background px-3 py-2" /></label>
      <label className="block space-y-1"><span>Email untuk pembayaran</span><input required type="email" value={email} onChange={(event) => setEmail(event.target.value)} className="w-full rounded-md border border-border bg-background px-3 py-2" /></label>
      <label className="block space-y-1"><span>Nomor WhatsApp (opsional)</span><input value={phone} onChange={(event) => setPhone(event.target.value)} className="w-full rounded-md border border-border bg-background px-3 py-2" /></label>
      <fieldset className="space-y-2"><legend className="font-medium">Pengiriman</legend>
        {f?.shipping_enabled ? <label className="flex items-center gap-2"><input type="radio" name="connie-fulfillment" checked={method === "shipping"} onChange={() => setMethod("shipping")} />Kirim ({formatIDR(f.shipping_fee_idr)})</label> : null}
        {f?.free_shipping_enabled ? <label className="flex items-center gap-2"><input type="radio" name="connie-fulfillment" checked={method === "free_shipping"} onChange={() => setMethod("free_shipping")} />Gratis ongkir</label> : null}
        {f?.pickup_enabled ? <label className="flex items-center gap-2"><input type="radio" name="connie-fulfillment" checked={method === "pickup"} onChange={() => setMethod("pickup")} />Ambil di toko</label> : null}
      </fieldset>
      {needsAddress ? <div className="space-y-3">
        <label className="block space-y-1"><span>Nama penerima</span><input value={recipient} onChange={(event) => setRecipient(event.target.value)} placeholder={name} className="w-full rounded-md border border-border bg-background px-3 py-2" /></label>
        <label className="block space-y-1"><span>Alamat</span><input required value={line1} onChange={(event) => setLine1(event.target.value)} className="w-full rounded-md border border-border bg-background px-3 py-2" /></label>
        <label className="block space-y-1"><span>Kota</span><input required value={city} onChange={(event) => setCity(event.target.value)} className="w-full rounded-md border border-border bg-background px-3 py-2" /></label>
      </div> : null}
      {!hasDOKU ? <p>DOKU Checkout belum aktif untuk toko ini.</p> : null}
      {!preview.minimum_ok ? <p className="text-error">{preview.minimum_message || "Minimum pembelian belum terpenuhi."}</p> : null}
      <button type="submit" disabled={busy || !preview.checkout_enabled || !preview.minimum_ok || !hasDOKU || !method} className="w-full rounded-md bg-foreground px-4 py-2.5 font-medium text-background disabled:opacity-50">{busy ? "Membuat pesanan…" : `Bayar ${formatIDR(preview.total_idr)} dengan DOKU`}</button>
    </form> : null}
    {cart.length > lines.length ? <p className="text-xs text-foreground-secondary">Keranjang lain tetap tersimpan dan bisa di-checkout terpisah.</p> : null}
  </div>;
}
