"use client";

const checkoutOrigins = new Set([
  "https://sandbox.doku.com",
  "https://jokul.doku.com",
  "https://checkout.doku.com",
  "https://staging.doku.com",
]);

export function isDOKUCheckoutURL(paymentUrl: string): boolean {
  try {
    const url = new URL(paymentUrl);
    return url.protocol === "https:" && checkoutOrigins.has(url.origin);
  } catch {
    return false;
  }
}

export function dokuCheckoutFrameURL(paymentUrl: string): string | null {
  if (!isDOKUCheckoutURL(paymentUrl)) return null;
  const url = new URL(paymentUrl);
  url.searchParams.set("view", "iframe");
  return url.toString();
}
