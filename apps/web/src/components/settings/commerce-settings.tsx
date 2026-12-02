"use client";

import { useEffect, useState } from "react";
import { apiFetch, type Store } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { IdrInput } from "@/components/ui/idr-input";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type PaymentMethod = {
  id: string;
  method_type: string;
  bank_name: string;
  account_holder: string;
  account_number: string;
  instructions?: string | null;
  payment_deadline_hours: number;
  is_enabled: boolean;
};

type Fulfillment = {
  shipping_enabled: boolean;
  shipping_fee_idr: number;
  free_shipping_enabled: boolean;
  pickup_enabled: boolean;
  pickup_instructions?: string | null;
};

type DokuStatus = {
  checkout_client_id: string;
  mcp_client_id: string;
  checkout_configured: boolean;
  mcp_configured: boolean;
  environment: "sandbox" | "production";
  active_environment: "sandbox" | "production";
};

type DokuEnvironment = "sandbox" | "production";

export function CommerceSettings({ storeId }: { storeId: string }) {
  const [checkoutEnabled, setCheckoutEnabled] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [fulfillment, setFulfillment] = useState<Fulfillment>({
    shipping_enabled: false,
    shipping_fee_idr: 0,
    free_shipping_enabled: false,
    pickup_enabled: false,
  });
  const [bankName, setBankName] = useState("");
  const [holder, setHolder] = useState("");
  const [number, setNumber] = useState("");
  const [instructions, setInstructions] = useState("");
  const [doku, setDoku] = useState<DokuStatus | null>(null);
  const [notificationURL, setNotificationURL] = useState("");
  const [dokuStatuses, setDokuStatuses] = useState<Partial<Record<DokuEnvironment, DokuStatus>>>({});
  const [credentialEnvironment, setCredentialEnvironment] = useState<DokuEnvironment>("sandbox");
  const [activeEnvironment, setActiveEnvironment] = useState<DokuEnvironment>("sandbox");
  const [dokuCheckoutClientId, setDokuCheckoutClientId] = useState("");
  const [dokuCheckoutSecret, setDokuCheckoutSecret] = useState("");
  const [dokuMcpClientId, setDokuMcpClientId] = useState("");
  const [dokuMcpApiKey, setDokuMcpApiKey] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function reload() {
    const [pm, ful, sandboxRes, productionRes, storeRes] = await Promise.all([
      apiFetch<{ payment_methods: PaymentMethod[] }>(`/api/v1/stores/${storeId}/payment-methods`),
      apiFetch<{ fulfillment: Fulfillment }>(`/api/v1/stores/${storeId}/fulfillment`),
      apiFetch<{ doku: DokuStatus; notification_url: string }>(`/api/v1/stores/${storeId}/doku-credentials?environment=sandbox`),
      apiFetch<{ doku: DokuStatus }>(`/api/v1/stores/${storeId}/doku-credentials?environment=production`),
      apiFetch<{ store: Store }>(`/api/v1/stores/${storeId}`),
    ]);
    setCheckoutEnabled(storeRes.store.checkout_enabled);
    setMethods(pm.payment_methods || []);
    setFulfillment(ful.fulfillment);
    const statuses = { sandbox: sandboxRes.doku, production: productionRes.doku };
    setDokuStatuses(statuses);
    setNotificationURL(sandboxRes.notification_url || "");
    setActiveEnvironment(sandboxRes.doku.active_environment);
    setDoku(statuses[credentialEnvironment]);
    setDokuCheckoutClientId(statuses[credentialEnvironment].checkout_client_id || "");
    setDokuMcpClientId(statuses[credentialEnvironment].mcp_client_id || "");
  }

  useEffect(() => {
    let cancelled = false;
    reload().catch((err) => {
      if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load settings.");
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  // Initial load is scoped to the store. Subsequent reloads follow mutations.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeId]);

  function selectCredentialEnvironment(environment: DokuEnvironment) {
    setCredentialEnvironment(environment);
    const status = dokuStatuses[environment] || null;
    setDoku(status);
    setDokuCheckoutClientId(status?.checkout_client_id || "");
    setDokuMcpClientId(status?.mcp_client_id || "");
    setDokuCheckoutSecret("");
    setDokuMcpApiKey("");
  }

  async function switchDokuEnvironment(environment: DokuEnvironment) {
    setError(null);
    try {
      await apiFetch(`/api/v1/stores/${storeId}/doku-environment`, {
        method: "PATCH", body: { environment },
      });
      setMessage(`DOKU Checkout switched to ${environment === "production" ? "Live" : "Test"} mode.`);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to switch DOKU mode.");
    }
  }

  async function addMethod(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch(`/api/v1/stores/${storeId}/payment-methods`, {
        method: "POST",
        body: {
          bank_name: bankName,
          account_holder: holder,
          account_number: number,
          instructions: instructions || undefined,
        },
      });
      setBankName("");
      setHolder("");
      setNumber("");
      setInstructions("");
      setMessage("Bank account saved. Checkout enables when fulfillment is also configured.");
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save.");
    }
  }

  async function addDokuCheckout() {
    setError(null);
    try {
      await apiFetch(`/api/v1/stores/${storeId}/payment-methods`, {
        method: "POST",
        body: { method_type: "doku_checkout" },
      });
      setMessage("DOKU payment method added. Checkout opens after a delivery or pickup option is saved.");
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to enable DOKU Checkout.");
    }
  }

  async function saveDokuCredentials(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiFetch<{ doku: DokuStatus }>(`/api/v1/stores/${storeId}/doku-credentials`, {
        method: "PUT",
        body: {
          environment: credentialEnvironment,
          checkout_client_id: dokuCheckoutClientId,
          checkout_secret: dokuCheckoutSecret,
          mcp_client_id: dokuMcpClientId,
          mcp_api_key: dokuMcpApiKey,
        },
      });
      setDoku(res.doku);
      setDokuStatuses((previous) => ({ ...previous, [credentialEnvironment]: res.doku }));
      setDokuCheckoutSecret("");
      setDokuMcpApiKey("");
      setMessage(`Credential DOKU ${credentialEnvironment === "production" ? "Live" : "Test"} tersimpan untuk toko ini.`);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save DOKU credentials.");
    }
  }

  async function saveFulfillment(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch(`/api/v1/stores/${storeId}/fulfillment`, {
        method: "PATCH",
        body: fulfillment,
      });
      setMessage("Fulfillment settings saved.");
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save.");
    }
  }

  async function toggleMethod(method: PaymentMethod) {
    setError(null);
    try {
      await apiFetch(`/api/v1/stores/${storeId}/payment-methods/${method.id}`, {
        method: "PATCH", body: { is_enabled: !method.is_enabled },
      });
      setMessage(`${method.method_type === "doku_checkout" ? "DOKU Checkout" : method.bank_name} ${method.is_enabled ? "disabled" : "enabled"}.`);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update payment method.");
    }
  }

  const activePayment = methods.some((method) => method.is_enabled && (method.method_type !== "doku_checkout" || dokuStatuses[activeEnvironment]?.checkout_configured));
  const activeFulfillment = fulfillment.shipping_enabled || fulfillment.free_shipping_enabled || fulfillment.pickup_enabled;
  const dokuMethod = methods.find((method) => method.method_type === "doku_checkout");
  const statusMismatch = !loading && checkoutEnabled !== null && checkoutEnabled !== (activePayment && activeFulfillment);

  async function refreshCheckoutStatus() {
    setError(null);
    try {
      await apiFetch(`/api/v1/stores/${storeId}/checkout-status/refresh`, { method: "POST" });
      await reload();
      setMessage("Checkout status refreshed from saved payment and delivery settings.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to refresh checkout status.");
    }
  }

  return (
    <div className="space-y-6">
      <div className={`rounded-xl border p-5 ${checkoutEnabled ? "border-success/30 bg-success/5" : "border-warning/30 bg-warning/5"}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-foreground-secondary">Storefront checkout</p>
            <h2 className="mt-1 text-xl font-semibold text-foreground">{loading ? "Checking setup…" : checkoutEnabled ? "Ready for customers" : "Setup incomplete"}</h2>
          </div>
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${checkoutEnabled ? "bg-success/15 text-success" : "bg-warning/15 text-warning"}`}>{loading ? "Checking" : checkoutEnabled ? "Enabled" : "Disabled"}</span>
        </div>
        <p className="mt-2 text-sm text-foreground-secondary">
          {checkoutEnabled ? `Customers can place orders using the enabled payment and delivery options below. DOKU is in ${activeEnvironment === "production" ? "Live" : "Test"} mode.` : "Checkout activates when both a payment method and a delivery or pickup option are enabled."}
        </p>
        {!loading ? <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <a href="#payment-methods" className="rounded-lg border border-border bg-background p-3 text-sm hover:bg-surface-hover"><span className="font-medium">{activePayment ? "✓" : "1."} Payment method</span><span className="mt-1 block text-foreground-secondary">{activePayment ? "At least one is active" : "Enable DOKU Checkout or add a bank account"}</span></a>
          <a href="#fulfillment" className="rounded-lg border border-border bg-background p-3 text-sm hover:bg-surface-hover"><span className="font-medium">{activeFulfillment ? "✓" : "2."} Delivery or pickup</span><span className="mt-1 block text-foreground-secondary">{activeFulfillment ? "At least one is active" : "Choose shipping, free shipping, or pickup"}</span></a>
        </div> : null}
        {statusMismatch ? <div className="mt-3 flex flex-wrap items-center gap-3"><p className="text-xs text-warning">Saved checkout status differs from the current setup.</p><Button type="button" size="sm" variant="outline" onClick={() => void refreshCheckoutStatus()}>Refresh status</Button></div> : null}
        {message ? <p className="mt-3 text-sm text-success">{message}</p> : null}
        {error ? <p className="mt-3 text-sm text-error">{error}</p> : null}
      </div>

      <section className="rounded-xl border border-border bg-background p-5 space-y-4">
        <div>
          <h3 className="text-lg font-semibold">1. DOKU mode</h3>
          <p className="mt-1 text-sm text-foreground-secondary">
            {activeEnvironment === "production" ? "Live mode: real customer payments." : "Test mode: sandbox payments only. Live mode is not required to test checkout."} Credentials are separate for each mode.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant={activeEnvironment === "sandbox" ? "primary" : "outline"} onClick={() => void switchDokuEnvironment("sandbox")} disabled={activeEnvironment === "sandbox"}>Test / Sandbox {activeEnvironment === "sandbox" ? "✓" : ""}</Button>
          <Button type="button" variant={activeEnvironment === "production" ? "primary" : "outline"} onClick={() => void switchDokuEnvironment("production")} disabled={activeEnvironment === "production" || !dokuStatuses.production?.checkout_configured}>Live / Production {activeEnvironment === "production" ? "✓" : ""}</Button>
        </div>
        <p className="text-xs text-foreground-muted">Active Checkout credentials: {dokuStatuses[activeEnvironment]?.checkout_configured ? "configured" : "missing"}. MCP credentials are separate and do not activate customer checkout.</p>
        <details className="rounded-lg border border-border p-4" id="doku-credentials">
          <summary className="cursor-pointer text-sm font-medium">Manage DOKU credentials and webhook</summary>
          <div className="mt-4 space-y-4">
          {notificationURL ? (
            <p className="break-all text-sm text-foreground-secondary">
              Notification URL for DOKU Back Office: <span className="font-medium text-foreground">{notificationURL}</span>. The callback URL only redirects customers and does not update payment status.
            </p>
          ) : null}
        <div className="space-y-2">
          <Label htmlFor="doku-credential-mode">Credentials to edit</Label>
          <select id="doku-credential-mode" value={credentialEnvironment} onChange={(e) => selectCredentialEnvironment(e.target.value as DokuEnvironment)} className="flex h-11 w-full max-w-xs rounded-md border border-border bg-background px-3 text-sm">
            <option value="sandbox">Test / Sandbox</option>
            <option value="production">Live / Production</option>
          </select>
        </div>
        <form onSubmit={saveDokuCredentials} className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2"><Label htmlFor="doku-checkout-client">Checkout Client ID</Label><Input id="doku-checkout-client" value={dokuCheckoutClientId} onChange={(e) => setDokuCheckoutClientId(e.target.value)} required /></div>
          <div className="space-y-2"><Label htmlFor="doku-checkout-secret">Checkout Secret Key</Label><Input id="doku-checkout-secret" type="password" autoComplete="new-password" value={dokuCheckoutSecret} onChange={(e) => setDokuCheckoutSecret(e.target.value)} placeholder={doku?.checkout_configured ? "Masukkan ulang untuk mengganti" : ""} required /></div>
          <div className="space-y-2"><Label htmlFor="doku-mcp-client">MCP Client ID (optional)</Label><Input id="doku-mcp-client" value={dokuMcpClientId} onChange={(e) => setDokuMcpClientId(e.target.value)} /></div>
          <div className="space-y-2"><Label htmlFor="doku-mcp-key">MCP API Key (optional)</Label><Input id="doku-mcp-key" type="password" autoComplete="new-password" value={dokuMcpApiKey} onChange={(e) => setDokuMcpApiKey(e.target.value)} placeholder={doku?.mcp_configured ? "Masukkan ulang untuk mengganti" : ""} /></div>
          <Button type="submit" className="sm:col-span-2 sm:w-fit">Save {credentialEnvironment === "production" ? "Live" : "Test"} credentials</Button>
        </form>
          </div>
        </details>
      </section>

      <section id="payment-methods" className="scroll-mt-6 rounded-xl border border-border bg-background p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div><h3 className="text-lg font-semibold">2. Payment methods</h3><p className="mt-1 text-sm text-foreground-secondary">Customers see enabled methods during checkout.</p></div>
          {dokuStatuses[activeEnvironment]?.checkout_configured && !dokuMethod ? (
            <Button type="button" variant="outline" onClick={() => void addDokuCheckout()}>
              Enable DOKU Checkout
            </Button>
          ) : null}
        </div>
        <ul className="space-y-2 text-sm">
          {methods.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
              <div><span className="font-medium">
                {m.method_type === "doku_checkout" ? "DOKU Checkout" : `${m.bank_name} · ${m.account_number}`}
              </span>
              <span className="mt-1 block text-foreground-secondary">{m.method_type === "doku_checkout" ? `${activeEnvironment === "production" ? "Live" : "Test"} mode` : m.account_holder}</span></div>
              <Button type="button" size="sm" variant={m.is_enabled ? "outline" : "primary"} onClick={() => void toggleMethod(m)}>{m.is_enabled ? "Disable" : "Enable"}</Button>
            </li>
          ))}
          {methods.length === 0 ? (
            <li className="text-foreground-secondary">No payment methods yet.</li>
          ) : null}
        </ul>
        <form onSubmit={addMethod} className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="bank">Bank name</Label>
            <Input id="bank" value={bankName} onChange={(e) => setBankName(e.target.value)} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="holder">Account holder</Label>
            <Input id="holder" value={holder} onChange={(e) => setHolder(e.target.value)} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="number">Account number</Label>
            <Input id="number" value={number} onChange={(e) => setNumber(e.target.value)} required />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="instructions">Instructions (optional)</Label>
            <Input
              id="instructions"
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
            />
          </div>
          <Button type="submit">Add bank account</Button>
        </form>
      </section>

      <form id="fulfillment" onSubmit={saveFulfillment} className="scroll-mt-6 rounded-xl border border-border bg-background p-5 space-y-4">
        <div><h3 className="text-lg font-semibold">3. Delivery & pickup</h3><p className="mt-1 text-sm text-foreground-secondary">Select at least one option to activate checkout.</p></div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={fulfillment.shipping_enabled}
            onChange={(e) =>
              setFulfillment((f) => ({ ...f, shipping_enabled: e.target.checked }))
            }
          />
          Flat-rate shipping
        </label>
        {fulfillment.shipping_enabled ? (
          <div className="space-y-2">
            <Label htmlFor="ship-fee">Shipping fee (IDR)</Label>
            <IdrInput
              id="ship-fee"
              value={fulfillment.shipping_fee_idr}
              onValueChange={(n) =>
                setFulfillment((f) => ({ ...f, shipping_fee_idr: n ?? 0 }))
              }
            />
          </div>
        ) : null}
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={fulfillment.free_shipping_enabled}
            onChange={(e) =>
              setFulfillment((f) => ({ ...f, free_shipping_enabled: e.target.checked }))
            }
          />
          Free shipping
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={fulfillment.pickup_enabled}
            onChange={(e) => setFulfillment((f) => ({ ...f, pickup_enabled: e.target.checked }))}
          />
          Customer pickup
        </label>
        {fulfillment.pickup_enabled ? (
          <div className="space-y-2">
            <Label htmlFor="pickup">Pickup instructions</Label>
            <Input
              id="pickup"
              value={fulfillment.pickup_instructions || ""}
              onChange={(e) =>
                setFulfillment((f) => ({ ...f, pickup_instructions: e.target.value }))
              }
            />
          </div>
        ) : null}
        <Button type="submit">Save fulfillment</Button>
      </form>
    </div>
  );
}
