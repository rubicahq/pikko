import { redirect } from "next/navigation";
import { getSession, getStore, getStorefront } from "@/lib/server-api";
import { StoreSettingsForm } from "@/components/settings/store-settings-form";
import { CommerceSettings } from "@/components/settings/commerce-settings";
import { SubscriptionBilling } from "@/components/settings/subscription-billing";
import { urls } from "@/lib/urls";

export default async function StoreSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ storeId: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { storeId } = await params;
  const { tab } = await searchParams;
  const session = await getSession();
  if (!session) redirect(urls.auth());
  const [store, storefront] = await Promise.all([
    getStore(storeId),
    getStorefront(storeId, "draft"),
  ]);
  if (!store || !storefront) redirect(urls.stores());

  if (tab === "payment") {
    return (
      <div className="mx-auto max-w-dashboard space-y-4">
        <div>
          <h1 className="text-[30px] font-medium text-foreground">Payments & checkout</h1>
          <p className="mt-2 text-sm text-foreground-secondary">
            See what customers can use at checkout, then manage DOKU, payment methods, and delivery.
          </p>
        </div>
        <CommerceSettings storeId={storeId} />
      </div>
    );
  }

  if (tab === "subscription") {
    return <SubscriptionBilling storeId={storeId} />;
  }

  return (
    <div>
      <StoreSettingsForm key={store.id} store={store} storefront={storefront} />
    </div>
  );
}
