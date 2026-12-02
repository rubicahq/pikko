"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Sparkles, Send, ShoppingBag } from "lucide-react";
import { apiFetch, formatIDR } from "@/lib/api";
import { addToCart, onCartChanged, readCart } from "@/lib/cart";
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
  const [vaBanks, setVaBanks] = useState<string[]>([]);

  useEffect(() => {
    const sync = () => setHasCart(readCart(storeSlug).length > 0);
    sync();
    return onCartChanged(storeSlug, sync);
  }, [storeSlug]);

  useEffect(() => {
    if (!open || !hasCart) return;
    let cancelled = false;
    apiFetch<{ banks: string[] }>(`/api/v1/public/stores/${storeSlug}/checkout/doku-va/banks`)
      .then((result) => { if (!cancelled) setVaBanks(result.banks || []); })
      .catch(() => { if (!cancelled) setVaBanks([]); });
    return () => { cancelled = true; };
  }, [open, hasCart, storeSlug]);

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
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="h-dvh w-[min(100%,29rem)]">
          <SheetHeader><SheetTitle className="flex items-center gap-2"><Sparkles className="h-5 w-5 text-brand" /> Connie · {storeName}</SheetTitle><p className="mt-1 text-xs text-foreground-secondary">Bantu pilih produk dan lanjutkan pesananmu.</p></SheetHeader>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-5" aria-live="polite">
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
          </div>
          {checkoutEnabled && hasCart ? <div className="mx-4 mb-3 space-y-2">
            {vaBanks.length > 0 ? <div className="rounded-lg border border-border bg-surface p-3 text-sm"><p className="font-medium">Bayar lewat Virtual Account?</p><p className="mt-1 text-foreground-secondary">Pilih bank, lalu lengkapi data pesanan. Nomor VA dibuat langsung oleh DOKU setelah kamu konfirmasi.</p><div className="mt-3 flex flex-wrap gap-2">{vaBanks.map((bank) => <Link key={bank} href={`/${storeSlug}/checkout?payment=va&bank=${bank}`} className="rounded-md bg-foreground px-3 py-2 font-medium text-background">VA {bank}</Link>)}</div></div> : null}
            <Link href={`/${storeSlug}/cart`} className="block rounded-md border border-border px-4 py-2.5 text-center text-sm font-medium">Lihat keranjang & checkout</Link>
          </div> : null}
          <form onSubmit={(event) => { event.preventDefault(); void send(); }} className="flex gap-2 border-t border-border p-4">
            <input value={input} onChange={(event) => setInput(event.target.value)} maxLength={1500} placeholder="Tanya produk atau cara checkout…" aria-label="Message Connie" className="min-w-0 flex-1 rounded-md border border-border px-3 py-2 text-sm" />
            <button type="submit" disabled={busy || !input.trim()} aria-label="Send message" className="rounded-md bg-foreground px-3 text-background disabled:opacity-50"><Send className="h-4 w-4" /></button>
          </form>
        </SheetContent>
      </Sheet>
    </>
  );
}
