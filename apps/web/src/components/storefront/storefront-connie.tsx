"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Sparkles, Send, ShoppingBag } from "lucide-react";
import { apiFetch, formatIDR } from "@/lib/api";
import { addToCart, onCartChanged, readCart } from "@/lib/cart";
import { isDOKUCheckoutURL, openDOKUCheckout } from "@/lib/doku-checkout";
import { ConnieCheckout, type ConnieCheckoutResult } from "@/components/storefront/connie-checkout";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";

type Product = { id: string; name: string; slug: string; price_idr: number; ready_stock: boolean; preorder: boolean };
type Message = { role: "user" | "assistant"; content: string; products?: Product[] };

export function StorefrontConnie({ storeSlug, storeName, checkoutEnabled }: { storeSlug: string; storeName: string; checkoutEnabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [added, setAdded] = useState("");
  const [hasCart, setHasCart] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [orderResult, setOrderResult] = useState<ConnieCheckoutResult | null>(null);
  const [popupError, setPopupError] = useState("");

  useEffect(() => {
    const sync = () => setHasCart(readCart(storeSlug).length > 0);
    sync();
    return onCartChanged(storeSlug, sync);
  }, [storeSlug]);


  async function launchCheckout(url: string) {
    setPopupError("");
    try { await openDOKUCheckout(url); }
    catch { setPopupError("Modal DOKU tidak dapat dimuat. Buka halaman pembayaran di tab ini untuk melanjutkan."); }
  }

  function completeCheckout(result: ConnieCheckoutResult) {
    setOrderResult(result);
    setCheckoutOpen(false);
    if (result.checkoutUrl) void launchCheckout(result.checkoutUrl);
  }

  async function send(text = input) {
    const content = text.trim();
    if (!content || busy) return;
    const next: Message[] = [...messages, { role: "user", content }];
    setMessages(next);
    setInput("");
    setError("");
    setBusy(true);
    try {
      const result = await apiFetch<{ reply: string; products: Product[] }>(`/api/v1/public/stores/${storeSlug}/connie/chat`, {
        method: "POST",
        body: { messages: next.slice(-12).map(({ role, content: message }) => ({ role, content: message })) },
      });
      setMessages([...next, { role: "assistant", content: result.reply, products: result.products }]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Connie belum bisa menjawab. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  async function add(product: Product) {
    try {
      const detail = await apiFetch<{ product: { variants?: unknown[]; options?: unknown[] } }>(`/api/v1/public/stores/${storeSlug}/products/${product.slug}`);
      if (detail.product.variants?.length || detail.product.options?.length) {
        window.location.assign(`/${storeSlug}/products/${product.slug}`);
        return;
      }
      addToCart({ storeSlug, productId: product.id, productSlug: product.slug, name: product.name, priceIdr: product.price_idr, quantity: 1, sellingModel: "ready_stock" });
      setAdded(product.id);
    } catch {
      window.location.assign(`/${storeSlug}/products/${product.slug}`);
    }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-full bg-foreground px-4 py-3 text-sm font-medium text-background shadow-xl hover:opacity-90" aria-label="Chat with Connie shopping assistant">
        <Sparkles className="h-4 w-4" /> Tanya Connie
      </button>
      <Sheet open={open} onOpenChange={setOpen} modal={false}>
        <SheetContent side="right" className="h-dvh w-[min(100%,29rem)]">
          <SheetHeader><SheetTitle className="flex items-center gap-2"><Sparkles className="h-5 w-5 text-brand" /> Connie · {storeName}</SheetTitle><p className="mt-1 text-xs text-foreground-secondary">Bantu pilih produk dan lanjutkan pesananmu.</p></SheetHeader>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-5" aria-live="polite">
            {checkoutOpen ? <ConnieCheckout storeSlug={storeSlug} onBack={() => setCheckoutOpen(false)} onComplete={completeCheckout} /> : <>
            {orderResult ? <div className="rounded-xl border border-border bg-surface p-4 text-sm"><p className="font-semibold">Pesanan {orderResult.orderNumber} dibuat</p><p className="mt-1 text-foreground-secondary">Selesaikan pembayaran lewat DOKU. Status pesanan tetap bisa kamu lihat kapan saja.</p>{popupError ? <p role="alert" className="mt-2 text-error">{popupError}</p> : null}<div className="mt-3 flex flex-wrap gap-2">{orderResult.checkoutUrl && isDOKUCheckoutURL(orderResult.checkoutUrl) ? <><button type="button" onClick={() => void launchCheckout(orderResult.checkoutUrl!)} className="rounded-md bg-foreground px-3 py-2 font-medium text-background">Lanjut bayar</button><a href={orderResult.checkoutUrl} className="rounded-md border border-border px-3 py-2">Buka DOKU di tab ini</a></> : null}<Link href={`/track/${orderResult.trackingToken}`} className="rounded-md border border-border px-3 py-2">Lacak pesanan</Link></div></div> : null}
            {messages.length === 0 ? <div className="space-y-3 rounded-xl bg-surface p-4 text-sm"><p>Halo! Aku bisa bantu cari produk yang cocok di {storeName}.</p><div className="flex flex-wrap gap-2">{["Cari sneakers sesuai budget", "Produk apa yang tersedia?", "Bagaimana cara checkout?"].map((q) => <button key={q} type="button" onClick={() => void send(q)} className="rounded-full border border-border bg-background px-3 py-1.5 text-xs hover:bg-surface-hover">{q}</button>)}</div></div> : null}
            {messages.map((message, index) => <div key={index} className={message.role === "user" ? "ml-8 rounded-xl bg-foreground p-3 text-sm text-background" : "mr-4 rounded-xl bg-surface p-3 text-sm text-foreground"}>
              <p className="whitespace-pre-wrap leading-6">{message.content}</p>
              {message.products?.map((product) => <div key={product.id} className="mt-3 rounded-lg border border-border bg-background p-3 text-foreground">
                <Link href={`/${storeSlug}/products/${product.slug}`} className="font-medium hover:underline">{product.name}</Link>
                <p className="mt-1 text-xs text-foreground-secondary">{formatIDR(product.price_idr)} · {product.ready_stock ? "Ready stock" : "Preorder"}</p>
                {checkoutEnabled && product.ready_stock ? <button type="button" onClick={() => void add(product)} className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background"><ShoppingBag className="h-3.5 w-3.5" />{added === product.id ? "Ditambahkan" : "Tambah ke keranjang"}</button> : <Link href={`/${storeSlug}/products/${product.slug}`} className="mt-2 inline-block text-xs underline">Lihat produk</Link>}
              </div>)}
            </div>)}
            {busy ? <p className="text-sm text-foreground-secondary">Connie sedang mencari…</p> : null}
            {error ? <p role="alert" className="text-sm text-error">{error}</p> : null}
            </>}
          </div>
          {checkoutEnabled && hasCart && !checkoutOpen ? <div className="mx-4 mb-3 space-y-2"><button type="button" onClick={() => { setOrderResult(null); setCheckoutOpen(true); }} className="block w-full rounded-md bg-foreground px-4 py-2.5 text-center text-sm font-medium text-background">Checkout di Connie</button><Link href={`/${storeSlug}/cart`} className="block rounded-md border border-border px-4 py-2.5 text-center text-sm font-medium">Lihat keranjang</Link></div> : null}
          {!checkoutOpen ? <form onSubmit={(event) => { event.preventDefault(); void send(); }} className="flex gap-2 border-t border-border p-4">
            <input value={input} onChange={(event) => setInput(event.target.value)} maxLength={1500} placeholder="Tanya produk atau cara checkout…" aria-label="Message Connie" className="min-w-0 flex-1 rounded-md border border-border px-3 py-2 text-sm" />
            <button type="submit" disabled={busy || !input.trim()} aria-label="Send message" className="rounded-md bg-foreground px-3 text-background disabled:opacity-50"><Send className="h-4 w-4" /></button>
          </form> : null}
        </SheetContent>
      </Sheet>
    </>
  );
}
