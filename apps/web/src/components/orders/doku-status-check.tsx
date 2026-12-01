"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { Button } from "@/components/ui/button";

export function DokuStatusCheck({ storeId, orderId }: { storeId: string; orderId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function check() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/v1/stores/${storeId}/orders/${orderId}/payments/doku/reconcile`, { method: "POST" });
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to check DOKU status.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1.5">
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void check()}>
        {busy ? "Checking DOKU…" : "Check DOKU payment status"}
      </Button>
      {error ? <p className="text-error">{error}</p> : null}
    </div>
  );
}
