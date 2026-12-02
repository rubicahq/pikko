"use client";

import { useState } from "react";
import { ShoppingBag } from "lucide-react";
import { apiFetch, formatIDR } from "@/lib/api";
import { addToCart } from "@/lib/cart";

export type ConnieProduct = { id: string; name: string; slug: string; price_idr: number; ready_stock: boolean; preorder: boolean; brand?: string; description?: string };
type Variant = { id: string; option_key: string; effective_price_idr: number; availability: string; stock_quantity?: number | null };

export function ConnieProductCard({ product, storeSlug, checkoutEnabled, onPayNow, onContinue }: {
  product: ConnieProduct;
  storeSlug: string;
  checkoutEnabled: boolean;
  onPayNow: () => void;
  onContinue: () => void;
}) {
  const [variants, setVariants] = useState<Variant[] | null>(null);
  const [variantId, setVariantId] = useState("");
  const [pendingAction, setPendingAction] = useState<"pay" | "add" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [added, setAdded] = useState(false);

  function add(variant: Variant | null, action: "pay" | "add") {
    addToCart({ storeSlug, productId: product.id, productSlug: product.slug, name: product.name,
      priceIdr: variant?.effective_price_idr ?? product.price_idr, variantId: variant?.id,
      quantity: 1, sellingModel: "ready_stock" });
    setAdded(true);
    setPendingAction(null);
    if (action === "pay") onPayNow();
    else onContinue();
  }

  async function choose(action: "pay" | "add") {
    setError("");
    if (variants) {
      if (variants.length) setPendingAction(action);
      else add(null, action);
      return;
    }
    setBusy(true);
    try {
      const { product: detail } = await apiFetch<{ product: { variants?: Variant[] } }>(
        `/api/v1/public/stores/${storeSlug}/products/${product.slug}`);
      const available = (detail.variants || []).filter((variant) => variant.availability === "available" && (variant.stock_quantity == null || variant.stock_quantity > 0));
      if (detail.variants?.length && available.length === 0) {
        setError("Ukuran produk ini sedang tidak tersedia.");
        return;
      }
      setVariants(available);
      if (available.length) setPendingAction(action);
      else add(null, action);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Detail produk belum dapat dimuat. Coba lagi.");
    } finally { setBusy(false); }
  }

  return <div className="mt-3 space-y-2 rounded-lg border border-border bg-background p-3 text-foreground">
    <p className="font-medium">{product.name}</p>
    <p className="text-xs text-foreground-secondary">{formatIDR(product.price_idr)} · {product.ready_stock ? "Ready stock" : "Preorder"}</p>
    {pendingAction && variants?.length ? <div className="space-y-2">
      <label className="block text-xs">Pilih ukuran
        <select value={variantId} onChange={(event) => setVariantId(event.target.value)} className="mt-1 w-full rounded-md border border-border bg-background px-2 py-2 text-sm">
          <option value="">Pilih ukuran</option>
          {variants.map((variant) => <option key={variant.id} value={variant.id}>{variant.option_key} · {formatIDR(variant.effective_price_idr)}</option>)}
        </select>
      </label>
      <div className="flex gap-2"><button type="button" disabled={!variantId} onClick={() => add(variants.find((variant) => variant.id === variantId) || null, pendingAction)} className="rounded-md bg-foreground px-3 py-2 text-xs font-medium text-background disabled:opacity-50">{pendingAction === "pay" ? "Lanjut checkout" : "Tambah ke pesanan"}</button><button type="button" onClick={() => setPendingAction(null)} className="text-xs underline">Batal</button></div>
    </div> : checkoutEnabled && product.ready_stock ? <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy} onClick={() => void choose("pay")} className="rounded-md bg-foreground px-3 py-2 text-xs font-medium text-background disabled:opacity-50">Bayar sekarang</button>
      <button type="button" disabled={busy} onClick={() => void choose("add")} className="inline-flex items-center gap-1 rounded-md border border-border px-3 py-2 text-xs disabled:opacity-50"><ShoppingBag className="h-3.5 w-3.5" />{added ? "Tambah lagi" : "Tambah, cari lagi"}</button>
    </div> : <p className="text-xs text-foreground-secondary">Belum tersedia untuk checkout langsung.</p>}
    {error ? <p role="alert" className="text-xs text-error">{error}</p> : null}
  </div>;
}
