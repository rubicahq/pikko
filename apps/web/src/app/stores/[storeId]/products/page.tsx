import Link from "next/link";
import { redirect } from "next/navigation";
import {
  getSession,
  getStore,
  getProducts,
  getStoreAttributes,
} from "@/lib/server-api";
import { Button } from "@/components/ui/button";
import { urls } from "@/lib/urls";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { ProductsTable } from "@/components/catalog/products-table";
import { ListPagination, MERCHANT_PAGE_SIZE, parseListPage } from "@/components/ui/list-pagination";


export default async function ProductsPage({
  params,
  searchParams,
}: {
  params: Promise<{ storeId: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const { storeId } = await params;
  const { page: pageParam } = await searchParams;
  const page = parseListPage(pageParam);
  const session = await getSession();
  if (!session) redirect(urls.auth());
  const store = await getStore(storeId);
  if (!store) redirect(urls.stores());
  const productPage = await getProducts(storeId, "", page, MERCHANT_PAGE_SIZE);
  if (productPage.total > 0 && page > Math.ceil(productPage.total / MERCHANT_PAGE_SIZE)) {
    redirect(`${urls.storeProducts(storeId)}?page=${Math.ceil(productPage.total / MERCHANT_PAGE_SIZE)}`);
  }
  const products = productPage.products ?? [];
  const attributes = await getStoreAttributes(storeId);

  return (
    <div className="mx-auto max-w-dashboard space-y-8">
      <PageHeader
        title="Products"
        description={`SKU, price, variants, and publication status for ${store.name}.`}
        actions={
          <>
            <Button asChild variant="outline">
              <Link href={urls.productsImport(storeId)}>Import CSV</Link>
            </Button>
            <Button asChild>
              <Link href={urls.storeProductNew(storeId)}>Add product</Link>
            </Button>
          </>
        }
      />

      {products.length === 0 && !productPage.total ? (
        <EmptyState
          title="No products yet"
          description="Add your first product to start selling."
          action={
            <Button asChild size="sm">
              <Link href={urls.storeProductNew(storeId)}>Add product</Link>
            </Button>
          }
        />
      ) : (
        <div className="space-y-4">
          <ProductsTable key={page} storeId={storeId} products={products} attributes={attributes} />
          <ListPagination page={page} total={productPage.total} href={(next) => `${urls.storeProducts(storeId)}?page=${next}`} />
        </div>
      )}
    </div>
  );
}
