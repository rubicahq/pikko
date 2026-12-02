import Link from "next/link";

export const MERCHANT_PAGE_SIZE = 25;

export function parseListPage(value?: string) {
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 ? Math.min(page, 10000) : 1;
}

export function ListPagination({
  page,
  total,
  pageSize = MERCHANT_PAGE_SIZE,
  href,
}: {
  page: number;
  total: number;
  pageSize?: number;
  href: (page: number) => string;
}) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  if (pageCount <= 1) return null;
  const linkClass = "rounded-md border border-border px-3 py-2 text-sm hover:bg-surface-hover";
  return (
    <nav aria-label="List pages" className="flex flex-wrap items-center justify-between gap-3 text-sm text-foreground-secondary">
      <span>Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}</span>
      <div className="flex items-center gap-2">
        {page > 1 ? <Link className={linkClass} href={href(page - 1)}>Previous</Link> : null}
        <span className="px-2">Page {page} of {pageCount}</span>
        {page < pageCount ? <Link className={linkClass} href={href(page + 1)}>Next</Link> : null}
      </div>
    </nav>
  );
}
