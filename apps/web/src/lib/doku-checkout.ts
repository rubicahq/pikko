"use client";

declare global {
  interface Window {
    loadJokulCheckout?: (paymentUrl: string) => void;
  }
}

const scriptByOrigin: Record<string, string> = {
  "https://sandbox.doku.com": "https://sandbox.doku.com/jokul-checkout-js/v1/jokul-checkout-1.0.0.js",
  "https://jokul.doku.com": "https://jokul.doku.com/jokul-checkout-js/v1/jokul-checkout-1.0.0.js",
};

const loading = new Map<string, Promise<void>>();

export function isDOKUCheckoutURL(paymentUrl: string): boolean {
  try {
    const url = new URL(paymentUrl);
    return url.protocol === "https:" && Boolean(scriptByOrigin[url.origin]);
  } catch { return false; }
}

export async function openDOKUCheckout(paymentUrl: string): Promise<void> {
  const url = new URL(paymentUrl);
  const scriptUrl = scriptByOrigin[url.origin];
  if (!scriptUrl || url.protocol !== "https:") throw new Error("URL DOKU Checkout tidak valid.");

  let ready = loading.get(scriptUrl);
  if (!ready) {
    ready = new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = scriptUrl;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        script.remove();
        loading.delete(scriptUrl);
        reject(new Error("Modal DOKU belum dapat dimuat."));
      };
      document.head.appendChild(script);
    });
    loading.set(scriptUrl, ready);
  }
  await ready;
  if (!window.loadJokulCheckout) throw new Error("Modal DOKU belum tersedia.");
  window.loadJokulCheckout(paymentUrl);
}
