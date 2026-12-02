"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Sparkles, Send } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { onCartChanged, readCart } from "@/lib/cart";
import { isDOKUCheckoutURL } from "@/lib/doku-checkout";
import { ConnieCheckout, type ConnieCheckoutResult } from "@/components/storefront/connie-checkout";
import { DOKUCheckoutFrame } from "@/components/storefront/doku-checkout-frame";
import { ConnieProductCard, type ConnieProduct } from "@/components/storefront/connie-product-card";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";

type Message = { role: "user" | "assistant"; content: string; products?: ConnieProduct[] };

export function StorefrontConnie({ storeSlug, storeName, checkoutEnabled }: { storeSlug: string; storeName: string; checkoutEnabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [hasCart, setHasCart] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [orderResult, setOrderResult] = useState<ConnieCheckoutResult | null>(null);
  const [showPayment, setShowPayment] = useState(false);
  const [paymentStatus, setPaymentStatus] = useState("unpaid");
  const [checkingPayment, setCheckingPayment] = useState(false);
  const [paymentError, setPaymentError] = useState("");
  const [cartNotice, setCartNotice] = useState("");

  useEffect(() => {
    const sync = () => setHasCart(readCart(storeSlug).length > 0);
    sync();
    return onCartChanged(storeSlug, sync);
  }, [storeSlug]);

  useEffect(() => {
    if (!orderResult || paymentStatus === "paid") return;
    let active = true;
    const deadline = Date.now() + 10 * 60_000;
    const check = async () => {
      if (!active || document.visibilityState === "hidden") return;
      try {
        const result = await apiFetch<{ tracking: { order: { payment_status: string } } }>(`/api/v1/public/tracking/${encodeURIComponent(orderResult.trackingToken)}`);
        if (!active) return;
        setPaymentStatus(result.tracking.order.payment_status);
        if (result.tracking.order.payment_status === "paid") setShowPayment(false);
      } catch { /* Keep the checkout open; customer can retry checking status. */ }
    };
    void check();
    const timer = window.setInterval(() => {
      if (Date.now() < deadline) void check();
      else window.clearInterval(timer);
    }, 15_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [orderResult, paymentStatus]);

  async function refreshPayment() {
    if (!orderResult || checkingPayment) return;
    setCheckingPayment(true);
    setPaymentError("");
    try {
      const result = await apiFetch<{ tracking: { order: { payment_status: string } } }>(`/api/v1/public/tracking/${encodeURIComponent(orderResult.trackingToken)}/refresh-doku`, { method: "POST" });
      setPaymentStatus(result.tracking.order.payment_status);
      if (result.tracking.order.payment_status === "paid") setShowPayment(false);
    } catch { setPaymentError("Status DOKU belum bisa diperiksa. Coba lagi beberapa saat."); }
    finally { setCheckingPayment(false); }
  }

  function completeCheckout(result: ConnieCheckoutResult) {
    setOrderResult(result);
    setCheckoutOpen(false);
    setShowPayment(Boolean(result.checkoutUrl));
    setPaymentStatus("unpaid");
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
      const result = await apiFetch<{ reply: string; products: ConnieProduct[] }>(`/api/v1/public/stores/${storeSlug}/connie/chat`, {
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

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-full bg-foreground px-4 py-3 text-sm font-medium text-background shadow-xl hover:opacity-90" aria-label="Chat with Connie shopping assistant">
        <Sparkles className="h-4 w-4" /> Tanya Connie
      </button>
      <Sheet open={open} onOpenChange={setOpen} modal={false}>
        <SheetContent side="right" className="h-dvh w-[min(100%,29rem)]">
          <SheetHeader><SheetTitle className="flex items-center gap-2"><Sparkles className="h-5 w-5 text-brand" /> Connie · {storeName}</SheetTitle><p className="mt-1 text-xs text-foreground-secondary">Bantu pilih produk dan lanjutkan pesananmu.</p></SheetHeader>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-5" aria-live="polite">
            {messages.length === 0 && !checkoutOpen ? <div className="space-y-3 rounded-xl bg-surface p-4 text-sm"><p>Halo! Aku bisa bantu cari produk yang cocok di {storeName}.</p><div className="flex flex-wrap gap-2">{["Cari sneakers sesuai budget", "Produk apa yang tersedia?", "Bagaimana cara checkout?"].map((q) => <button key={q} type="button" onClick={() => void send(q)} className="rounded-full border border-border bg-background px-3 py-1.5 text-xs hover:bg-surface-hover">{q}</button>)}</div></div> : null}
            {messages.map((message, index) => <div key={index} className={message.role === "user" ? "ml-8 rounded-xl bg-foreground p-3 text-sm text-background" : "mr-4 rounded-xl bg-surface p-3 text-sm text-foreground"}>
              <p className="whitespace-pre-wrap leading-6">{message.content}</p>
              {message.products?.map((product) => <ConnieProductCard key={product.id} product={product} storeSlug={storeSlug} checkoutEnabled={checkoutEnabled && !checkoutOpen} onPayNow={() => { setCartNotice(""); setOrderResult(null); setCheckoutOpen(true); }} onContinue={() => { setCartNotice(`${product.name} ditambahkan. Kamu bisa tanya produk lain atau bayar pesanan.`); }} />)}
            </div>)}
            {busy ? <p className="text-sm text-foreground-secondary">Connie sedang mencari…</p> : null}
            {cartNotice ? <p role="status" className="rounded-xl bg-surface p-3 text-sm">{cartNotice}</p> : null}
            {error ? <p role="alert" className="text-sm text-error">{error}</p> : null}
            {orderResult ? <div className="space-y-3"><div className="rounded-xl border border-border bg-surface p-4 text-sm"><p className="font-semibold">Pesanan {orderResult.orderNumber} dibuat</p><p className="mt-1 text-foreground-secondary">{paymentStatus === "paid" ? "Pembayaran berhasil dikonfirmasi oleh DOKU." : "Pesanan sudah dibuat. Selesaikan pembayaran di bawah ini; Connie akan mengecek statusnya."}</p>{paymentError ? <p role="alert" className="mt-2 text-error">{paymentError}</p> : null}<div className="mt-3 flex flex-wrap gap-2">{paymentStatus !== "paid" && orderResult.checkoutUrl && isDOKUCheckoutURL(orderResult.checkoutUrl) ? <><button type="button" onClick={() => setShowPayment(true)} className="rounded-md bg-foreground px-3 py-2 font-medium text-background">Lanjut bayar</button><button type="button" disabled={checkingPayment} onClick={() => void refreshPayment()} className="rounded-md border border-border px-3 py-2 disabled:opacity-50">{checkingPayment ? "Memeriksa…" : "Cek pembayaran"}</button><a href={orderResult.checkoutUrl} className="rounded-md border border-border px-3 py-2">Buka DOKU di tab ini</a></> : null}<Link href={`/track/${orderResult.trackingToken}`} target="_blank" rel="noopener noreferrer" className="rounded-md border border-border px-3 py-2">Lihat detail pesanan ↗</Link></div></div>{showPayment && paymentStatus !== "paid" && orderResult.checkoutUrl ? <DOKUCheckoutFrame url={orderResult.checkoutUrl} onClose={() => setShowPayment(false)} /> : null}</div> : null}
            {checkoutOpen ? <ConnieCheckout storeSlug={storeSlug} onBack={() => setCheckoutOpen(false)} onComplete={completeCheckout} /> : null}
          </div>
          {checkoutEnabled && hasCart && !checkoutOpen ? <div className="mx-4 mb-3"><button type="button" onClick={() => { setOrderResult(null); setCheckoutOpen(true); }} className="block w-full rounded-md bg-foreground px-4 py-2.5 text-center text-sm font-medium text-background">Bayar pesanan di Connie</button></div> : null}
          {!checkoutOpen ? <form onSubmit={(event) => { event.preventDefault(); void send(); }} className="flex gap-2 border-t border-border p-4">
            <input value={input} onChange={(event) => setInput(event.target.value)} maxLength={1500} placeholder="Tanya produk atau cara checkout…" aria-label="Message Connie" className="min-w-0 flex-1 rounded-md border border-border px-3 py-2 text-sm" />
            <button type="submit" disabled={busy || !input.trim()} aria-label="Send message" className="rounded-md bg-foreground px-3 text-background disabled:opacity-50"><Send className="h-4 w-4" /></button>
          </form> : null}
        </SheetContent>
      </Sheet>
    </>
  );
}
