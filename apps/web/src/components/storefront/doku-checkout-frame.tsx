"use client";

import { dokuCheckoutFrameURL } from "@/lib/doku-checkout";

export function DOKUCheckoutFrame({ url, onClose }: { url: string; onClose?: () => void }) {
  const frameURL = dokuCheckoutFrameURL(url);
  if (!frameURL) return <p role="alert" className="text-sm text-error">Link pembayaran DOKU tidak valid.</p>;

  return <section className="overflow-hidden rounded-xl border border-border bg-background" aria-label="DOKU Checkout">
    <div className="flex items-center justify-between gap-3 border-b border-border px-3 py-2 text-sm">
      <span className="font-medium">Pembayaran DOKU</span>
      {onClose ? <button type="button" onClick={onClose} className="text-foreground-secondary underline">Tutup</button> : null}
    </div>
    <iframe title="DOKU Checkout" src={frameURL} className="h-[min(70dvh,680px)] w-full border-0" allow="payment" referrerPolicy="strict-origin-when-cross-origin" />
  </section>;
}
