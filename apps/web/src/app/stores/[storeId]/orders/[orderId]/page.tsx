import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { getSession, serverFetch } from "@/lib/server-api";
import { formatIDR } from "@/lib/api";
import { urls } from "@/lib/urls";
import { OrderActions } from "@/components/orders/order-actions";
import { DokuStatusCheck } from "@/components/orders/doku-status-check";
import { OrderRelationsEditor } from "@/components/orders/order-relations-editor";
import { OrderItemsAndRevisions } from "@/components/orders/order-revisions-panel";
import { Badge } from "@/components/ui/badge";
import { CreditCard, MapPin, PackageCheck, UserRound } from "lucide-react";

export default async function OrderDetailPage({
  params,
}: {
  params: Promise<{ storeId: string; orderId: string }>;
}) {
  const { storeId, orderId } = await params;
  const session = await getSession();
  if (!session) redirect(urls.auth());

  const data = await serverFetch<{
    checkout_url?: string;
    order: {
      id: string;
      order_number: string;
      order_status: string;
      payment_status: string;
      fulfillment_status: string;
      fulfillment_method: string;
      customer_name: string;
      customer_email: string;
      customer_phone?: string | null;
      customer_notes?: string | null;
      internal_notes?: string | null;
      total_idr: number;
      subtotal_idr: number;
      shipping_fee_idr: number;
      handling_fee_idr?: number;
      shipping_line1?: string | null;
      shipping_city?: string | null;
      source?: string;
      campaign_id?: string | null;
      preorder_batch_id?: string | null;
      batch_name_snapshot?: string | null;
      items?: {
        id: string;
        product_name: string;
        quantity: number;
        original_quantity: number;
        unit_price_idr: number;
        line_total_idr: number;
        availability_status: string;
        allocated_qty: number;
        packed_qty: number;
        sku?: string | null;
      }[];
      created_at: string;
    };
    payment?: {
      id: string;
      status: string;
      method_type?: string;
      bank_name_snapshot?: string | null;
      account_number_snapshot?: string | null;
      amount_idr: number;
      note?: string | null;
      evidence?: { id: string; submitted_at: string; content_type?: string }[];
    } | null;
  }>(`/api/v1/stores/${storeId}/orders/${orderId}`);

  if (!data?.order) notFound();
  const { order: o, payment: p } = data;

  return (
    <div className="mx-auto max-w-dashboard space-y-6 pb-12">
      <Link href={`/stores/${storeId}/orders`} className="inline-flex text-sm text-foreground-secondary hover:text-foreground">
        ← Orders
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-foreground-muted">Order details</p>
          <h1 className="mt-1 break-all text-[30px] font-semibold tracking-tight text-foreground">{o.order_number}</h1>
          <p className="mt-1 text-sm leading-6 text-foreground-secondary">
            {new Date(o.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} (Asia/Jakarta)
            {o.source ? ` · ${o.source.replaceAll("_", " ")}` : ""}
            {o.batch_name_snapshot ? ` · ${o.batch_name_snapshot}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge tone="neutral">{o.order_status.replaceAll("_", " ")}</Badge>
          <Badge tone={o.payment_status === "paid" ? "success" : "warning"}>
            {o.payment_status.replaceAll("_", " ")}
          </Badge>
          <Badge tone="neutral">{o.fulfillment_status.replaceAll("_", " ")}</Badge>
        </div>
      </div>

      <section className="grid gap-3 rounded-xl border border-border bg-surface p-4 sm:grid-cols-3 sm:p-5" aria-label="Order summary">
        <div className="min-w-0 sm:border-r sm:border-border sm:pr-4"><p className="text-xs text-foreground-muted">Total order</p><p className="mt-1 text-xl font-semibold tabular-nums text-foreground">{formatIDR(o.total_idr)}</p></div>
        <div className="min-w-0 sm:border-r sm:border-border sm:pr-4"><p className="text-xs text-foreground-muted">Customer</p><p className="mt-1 truncate font-medium text-foreground">{o.customer_name}</p><p className="truncate text-xs text-foreground-secondary">{o.customer_email}</p></div>
        <div className="min-w-0"><p className="text-xs text-foreground-muted">Payment</p><p className="mt-1 font-medium capitalize text-foreground">{p?.method_type?.replaceAll("_", " ") || "Not selected"}</p><p className="text-xs capitalize text-foreground-secondary">{o.payment_status.replaceAll("_", " ")}</p></div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="min-w-0 rounded-xl border border-border bg-background p-5 shadow-sm">
          <h2 className="flex items-center gap-2 text-base font-semibold"><UserRound className="h-4 w-4 text-foreground-secondary" /> Customer</h2>
          <dl className="mt-4 space-y-3 text-sm">
            <div>
              <dt className="text-xs text-foreground-muted">Name</dt>
              <dd className="mt-0.5 break-words font-medium">{o.customer_name}</dd>
            </div>
            <div>
              <dt className="text-xs text-foreground-muted">Email</dt>
              <dd className="mt-0.5 break-all">{o.customer_email || "—"}</dd>
            </div>
            {o.customer_phone ? (
              <div>
                <dt className="text-xs text-foreground-muted">Phone</dt>
                <dd className="mt-0.5">{o.customer_phone}</dd>
              </div>
            ) : null}
            <div className="pt-2">
              <Link
                href={urls.storeMessages(storeId, {
                  audience: "customer",
                  code: "WA-C02",
                  order_id: o.id,
                })}
                className="text-sm font-medium text-foreground hover:underline"
              >
                WhatsApp templates →
              </Link>
            </div>
            {o.customer_notes ? (
              <div>
                <dt className="text-foreground-secondary">Notes</dt>
                <dd className="whitespace-pre-wrap">{o.customer_notes}</dd>
              </div>
            ) : null}
            {o.internal_notes ? (
              <div>
                <dt className="text-foreground-secondary">Internal</dt>
                <dd className="whitespace-pre-wrap">{o.internal_notes}</dd>
              </div>
            ) : null}
          </dl>
        </section>

        <section className="min-w-0 rounded-xl border border-border bg-background p-5 shadow-sm">
          <h2 className="flex items-center gap-2 text-base font-semibold"><PackageCheck className="h-4 w-4 text-foreground-secondary" /> Fulfillment</h2>
          <p className="mt-4 text-sm font-medium capitalize">{o.fulfillment_method.replaceAll("_", " ")}</p>
          {o.shipping_line1 ? (
            <p className="mt-2 flex items-start gap-2 text-sm text-foreground-secondary"><MapPin className="mt-0.5 h-4 w-4 shrink-0" />
              {o.shipping_line1}
              {o.shipping_city ? `, ${o.shipping_city}` : ""}
            </p>
          ) : null}
          <div className="mt-5 space-y-2 border-t border-border pt-4 text-sm">
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span className="tabular-nums">{formatIDR(o.subtotal_idr)}</span>
            </div>
            {(o.handling_fee_idr ?? 0) > 0 ? (
              <div className="flex justify-between">
                <span>Handling fee</span>
                <span className="tabular-nums">{formatIDR(o.handling_fee_idr || 0)}</span>
              </div>
            ) : null}
            {(o.shipping_fee_idr ?? 0) > 0 ? (
              <div className="flex justify-between">
                <span>Shipping</span>
                <span className="tabular-nums">{formatIDR(o.shipping_fee_idr)}</span>
              </div>
            ) : null}
            <div className="flex justify-between border-t border-border pt-3 font-semibold">
              <span>Total</span>
              <span className="tabular-nums">{formatIDR(o.total_idr)}</span>
            </div>
          </div>
        </section>
      </div>

      <div>
        <OrderRelationsEditor
          storeId={storeId}
          orderId={o.id}
          campaignId={o.campaign_id}
          preorderBatchId={o.preorder_batch_id}
          batchName={o.batch_name_snapshot}
        />
      </div>

      <div>
        <OrderItemsAndRevisions
          storeId={storeId}
          orderId={o.id}
          items={o.items || []}
          canWrite
        />
      </div>

      {p ? (
        <section className="rounded-xl border border-border bg-background p-5 shadow-sm">
          <h2 className="flex items-center gap-2 text-base font-semibold"><CreditCard className="h-4 w-4 text-foreground-secondary" /> Payment</h2>
          <p className="mt-1.5 text-caption capitalize">
            {p.method_type === "paid_by_admin"
              ? "Paid by admin"
              : (p.method_type || "bank transfer").replaceAll("_", " ")}
            {" · "}
            {p.status.replaceAll("_", " ")}
          </p>
          {p.method_type === "paid_by_admin" ? (
            <p className="mt-1 text-caption text-foreground-secondary">
              {p.note || "Marked paid by admin"} · {formatIDR(p.amount_idr)}
            </p>
          ) : p.method_type === "doku_checkout" ? (
            <div className="mt-2 space-y-2 text-caption">
              <p className="text-foreground-secondary">{formatIDR(p.amount_idr)} · {p.status === "verified" ? "Confirmed by DOKU" : "Awaiting DOKU confirmation"}</p>
              {data.checkout_url ? (
                <a href={data.checkout_url} target="_blank" rel="noopener noreferrer" className="text-brand-accessible-dark underline">
                  Open DOKU Checkout payment link
                </a>
              ) : (
                <p className="text-foreground-secondary">Payment link is not available yet.</p>
              )}
              {o.payment_status !== "paid" ? <DokuStatusCheck storeId={storeId} orderId={o.id} /> : null}
            </div>
          ) : (
            <>
              <p className="mt-1 text-caption text-foreground-secondary">
                {p.bank_name_snapshot} · {p.account_number_snapshot} · {formatIDR(p.amount_idr)}
              </p>
              {(p.evidence || []).length ? (
                <ul className="mt-3 space-y-1.5 text-caption">
                  {p.evidence!.map((ev) => (
                    <li key={ev.id}>
                      <a
                        className="text-brand-accessible-dark underline"
                        href={`/api/v1/stores/${storeId}/orders/evidence/${ev.id}/file`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Evidence{" "}
                        {new Date(ev.submitted_at).toLocaleString("id-ID", {
                          timeZone: "Asia/Jakarta",
                        })}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-caption text-foreground-secondary">No payment proof yet.</p>
              )}
            </>
          )}
        </section>
      ) : null}

      <OrderActions
        storeId={storeId}
        orderId={o.id}
        paymentId={p?.id}
        orderStatus={o.order_status}
        paymentStatus={o.payment_status}
        fulfillmentStatus={o.fulfillment_status}
        fulfillmentMethod={o.fulfillment_method}
        hasEvidence={(p?.evidence || []).length > 0}
      />
    </div>
  );
}
