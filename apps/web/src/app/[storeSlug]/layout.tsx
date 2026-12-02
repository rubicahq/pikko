import { getPublicStore } from "@/lib/server-api";
import { StorefrontConnie } from "@/components/storefront/storefront-connie";

export default async function StoreLayout({ children, params }: { children: React.ReactNode; params: Promise<{ storeSlug: string }> }) {
  const { storeSlug } = await params;
  const data = await getPublicStore(storeSlug);
  return <>{children}{data ? <StorefrontConnie storeSlug={data.store.slug} storeName={data.store.name} checkoutEnabled={data.store.checkout_enabled} /> : null}</>;
}
