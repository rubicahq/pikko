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
  const [step, setStep] = useState<"name" | "email" | "fulfillment" | "address" | "review">("name");
  const submitKey = useRef<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => { endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" }); }, [step, preview]);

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
  const inputClass = "w-full rounded-md border border-border bg-background px-3 py-2.5 outline-none focus:border-foreground";
  const bubbleClass = "mr-6 rounded-xl bg-surface p-3 leading-6";

  function chooseFulfillment(value: string) {
    if (value !== method) setPreview(null);
    setMethod(value);
    setStep(value === "shipping" || value === "free_shipping" ? "address" : "review");
  }

  return <div className="space-y-4 text-sm">
    <button type="button" onClick={onBack} className="text-foreground-secondary hover:underline">← Kembali ke chat</button>
    <div className={bubbleClass}>Siap, aku bantu checkout pesananmu di sini. Data ini hanya dipakai untuk pesanan dan pembayaran.</div>
    {!lines.length ? <p>Keranjang kosong. <Link href={`/${storeSlug}`} className="underline">Lihat produk</Link></p> : null}
    {error ? <p role="alert" className="rounded-md bg-error/5 p-3 text-error">{error}</p> : null}
    {lines.length > 0 && !preview ? <p className="text-foreground-secondary">Memeriksa pesanan…</p> : null}
    {lines.length > 0 && preview ? <>
      <div className="space-y-1 rounded-xl border border-border p-3">{(preview.lines || []).map((line, index) => <p key={index}>{line.product_name} × {line.quantity}</p>)}<p className="border-t border-border pt-2 font-semibold">Total {formatIDR(preview.total_idr)}</p></div>
      {step !== "name" ? <p className="ml-8 rounded-xl bg-foreground p-3 text-background">{name}</p> : null}
      {step === "name" ? <div className="space-y-2"><p className={bubbleClass}>Atas nama siapa pesanannya?</p><form onSubmit={(event) => { event.preventDefault(); setName(name.trim()); setStep("email"); }} className="flex gap-2"><input autoFocus required minLength={2} maxLength={100} autoComplete="name" aria-label="Nama lengkap" placeholder="Nama lengkap" value={name} onChange={(event) => setName(event.target.value)} className={inputClass} /><button type="submit" className="rounded-md bg-foreground px-3 text-background">Kirim</button></form></div> : null}
      {step !== "name" && step !== "email" ? <p className="ml-8 rounded-xl bg-foreground p-3 text-background">{email}</p> : null}
      {step === "email" ? <div className="space-y-2"><p className={bubbleClass}>Terima kasih, {name}. Email untuk bukti pesanan dan pembayaran DOKU?</p><form onSubmit={(event) => { event.preventDefault(); setEmail(email.trim()); setStep("fulfillment"); }} className="flex gap-2"><input autoFocus required type="email" maxLength={254} autoComplete="email" aria-label="Email untuk pembayaran" placeholder="nama@email.com" value={email} onChange={(event) => setEmail(event.target.value)} className={inputClass} /><button type="submit" className="rounded-md bg-foreground px-3 text-background">Kirim</button></form></div> : null}
      {step === "fulfillment" ? <div className="space-y-2"><p className={bubbleClass}>Mau pesanannya dikirim atau diambil di toko?</p><div className="flex flex-wrap gap-2">
        {f?.shipping_enabled ? <button type="button" onClick={() => chooseFulfillment("shipping")} className="rounded-md border border-border px-3 py-2">Kirim · {formatIDR(f.shipping_fee_idr)}</button> : null}
        {f?.free_shipping_enabled ? <button type="button" onClick={() => chooseFulfillment("free_shipping")} className="rounded-md border border-border px-3 py-2">Gratis ongkir</button> : null}
        {f?.pickup_enabled ? <button type="button" onClick={() => chooseFulfillment("pickup")} className="rounded-md border border-border px-3 py-2">Ambil di toko</button> : null}
      </div></div> : null}
      {step === "address" ? <div className="space-y-2"><p className={bubbleClass}>Ke mana pesanan dikirim?</p><form onSubmit={(event) => { event.preventDefault(); setStep("review"); }} className="space-y-2">
        <label className="block">Nama penerima (opsional)<input value={recipient} onChange={(event) => setRecipient(event.target.value)} placeholder={name} className={inputClass} /></label>
        <label className="block">Alamat lengkap<input autoFocus required value={line1} onChange={(event) => setLine1(event.target.value)} className={inputClass} /></label>
        <label className="block">Kota<input required value={city} onChange={(event) => setCity(event.target.value)} className={inputClass} /></label>
        <label className="block">Nomor WhatsApp (opsional)<input type="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} className={inputClass} /></label>
        <button type="submit" className="rounded-md bg-foreground px-4 py-2.5 font-medium text-background">Lanjut</button>
      </form></div> : null}
      {step === "review" ? <div className="space-y-3"><p className={bubbleClass}>Ini ringkasan pesananmu. Kalau sudah sesuai, lanjutkan pembayaran aman lewat DOKU di chat ini.</p><div className="rounded-xl border border-border p-3">
        <p>{name} · {email}</p><p>{needsAddress ? `${line1}, ${city}` : "Ambil di toko"}</p><p className="mt-2 font-semibold">Total {formatIDR(preview.total_idr)}</p>
      </div><div className="flex flex-wrap gap-3 text-xs"><button type="button" onClick={() => setStep("name")} className="underline">Ubah nama</button><button type="button" onClick={() => setStep("email")} className="underline">Ubah email</button><button type="button" onClick={() => setStep("fulfillment")} className="underline">Ubah pengiriman</button></div>
        {!hasDOKU ? <p className="text-error">DOKU Checkout belum aktif untuk toko ini.</p> : null}
        {!preview.minimum_ok ? <p className="text-error">{preview.minimum_message || "Minimum pembelian belum terpenuhi."}</p> : null}
        <form onSubmit={submit}><button type="submit" disabled={busy || !preview.checkout_enabled || !preview.minimum_ok || !hasDOKU || !method} className="w-full rounded-md bg-foreground px-4 py-2.5 font-medium text-background disabled:opacity-50">{busy ? "Membuat pesanan…" : `Bayar ${formatIDR(preview.total_idr)} dengan DOKU`}</button></form>
      </div> : null}
    </> : null}
    {cart.length > lines.length ? <p className="text-xs text-foreground-secondary">Keranjang lain tetap tersimpan dan bisa di-checkout terpisah.</p> : null}
    <div ref={endRef} />
  </div>;
}
