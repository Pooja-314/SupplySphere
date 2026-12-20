"use client";
import { ReactNode, useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Search } from "lucide-react";
import clsx from "clsx";
import { api, Paged, qs } from "@/lib/api";
import { Empty, ErrorState, Spinner } from "./ui";

export interface Column<T> { key: string; header: string; render?: (row: T) => ReactNode; sortable?: boolean; className?: string }

/**
 * Server-driven table: search, status filter, sort and pagination are sent to the API
 * (`q`, `status`, `sort`, `order`, `page`, `pageSize`) so large datasets never load at once.
 */
export function DataTable<T extends { id?: string }>({
  path, columns, queryKey, statuses, filters, onRowClick, defaultSort, extraParams, searchPlaceholder = "Search…", rowKey, hideSearch,
}: {
  path: string; columns: Column<T>[]; queryKey: string; statuses?: string[]; filters?: ReactNode; onRowClick?: (row: T) => void;
  defaultSort?: { key: string; order: "asc" | "desc" }; extraParams?: Record<string, string | undefined>; searchPlaceholder?: string; rowKey?: (row: T, i: number) => string; hideSearch?: boolean;
}) {
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState(defaultSort);
  useEffect(() => { const t = setTimeout(() => { setDebounced(q); setPage(1); }, 300); return () => clearTimeout(t); }, [q]);
  const params = qs({ page, pageSize: 15, q: debounced, status, sort: sort?.key, order: sort?.order, ...extraParams });
  const query = useQuery({ queryKey: [queryKey, params], queryFn: () => api.get<Paged<T>>(`${path}${path.includes("?") ? "&" : "?"}${params}`), placeholderData: keepPreviousData });
  const toggleSort = (key: string) => setSort((s) => (s?.key === key ? { key, order: s.order === "asc" ? "desc" : "asc" } : { key, order: "asc" }));

  return (
    <div className="rounded-lg border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-3">
        {!hideSearch && <label className="relative flex-1 min-w-[200px]">
          <span className="sr-only">Search</span>
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-ink-500" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={searchPlaceholder} className="w-full rounded-md border border-ink-300 py-2 pl-8 pr-3 text-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500" />
        </label>}
        {statuses && (
          <label>
            <span className="sr-only">Status filter</span>
            <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="rounded-md border border-ink-300 bg-white px-3 py-2 text-sm">
              <option value="">All statuses</option>
              {statuses.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
            </select>
          </label>
        )}
        {filters}
      </div>
      {query.isLoading ? <Spinner /> : query.isError ? <ErrorState error={query.error} retry={() => query.refetch()} /> : !query.data?.data.length ? <Empty message="No records match your filters." /> : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-ink-500">
              <tr>
                {columns.map((c) => (
                  <th key={c.key} scope="col" className={clsx("whitespace-nowrap px-3 py-2.5", c.className)} aria-sort={sort?.key === c.key ? (sort.order === "asc" ? "ascending" : "descending") : undefined}>
                    {c.sortable ? (
                      <button className="inline-flex items-center gap-1 uppercase hover:text-ink-900" onClick={() => toggleSort(c.key)}>
                        {c.header}{sort?.key === c.key && (sort.order === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                      </button>
                    ) : c.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className={clsx("divide-y divide-slate-100", query.isFetching && "opacity-60")}>
              {query.data.data.map((row, i) => (
                <tr key={rowKey ? rowKey(row, i) : row.id ?? i} onClick={onRowClick ? () => onRowClick(row) : undefined} onKeyDown={onRowClick ? (e) => e.key === "Enter" && onRowClick(row) : undefined} tabIndex={onRowClick ? 0 : undefined} className={clsx(onRowClick && "cursor-pointer hover:bg-brand-50 focus:bg-brand-50 focus:outline-none")}>
                  {columns.map((c) => <td key={c.key} className={clsx("whitespace-nowrap px-3 py-2.5 text-ink-700", c.className)}>{c.render ? c.render(row) : String((row as any)[c.key] ?? "—")}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {query.data && query.data.meta.total > 0 && (
        <div className="flex items-center justify-between border-t border-slate-100 px-3 py-2 text-xs text-ink-500">
          <span>{query.data.meta.total} records · page {query.data.meta.page} of {Math.max(1, query.data.meta.totalPages)}</span>
          <div className="flex gap-1">
            <button aria-label="Previous page" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded p-1 hover:bg-ink-100 disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>
            <button aria-label="Next page" disabled={page >= query.data.meta.totalPages} onClick={() => setPage((p) => p + 1)} className="rounded p-1 hover:bg-ink-100 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Client-side table for small, already-loaded lists (with search + sort). */
export function SimpleTable<T>({ rows, columns, empty, rowKey }: { rows: T[]; columns: Column<T>[]; empty?: string; rowKey?: (r: T, i: number) => string }) {
  const [sort, setSort] = useState<{ key: string; asc: boolean } | null>(null);
  const sorted = sort ? [...rows].sort((a: any, b: any) => (a[sort.key] > b[sort.key] ? 1 : a[sort.key] < b[sort.key] ? -1 : 0) * (sort.asc ? 1 : -1)) : rows;
  if (!rows.length) return <Empty message={empty} />;
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-ink-500">
          <tr>{columns.map((c) => (
            <th key={c.key} scope="col" className={clsx("whitespace-nowrap px-3 py-2", c.className)}>
              {c.sortable ? <button className="uppercase hover:text-ink-900" onClick={() => setSort((s) => ({ key: c.key, asc: s?.key === c.key ? !s.asc : true }))}>{c.header}{sort?.key === c.key ? (sort.asc ? " ▲" : " ▼") : ""}</button> : c.header}
            </th>
          ))}</tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {sorted.map((r, i) => <tr key={rowKey ? rowKey(r, i) : i}>{columns.map((c) => <td key={c.key} className={clsx("whitespace-nowrap px-3 py-2 text-ink-700", c.className)}>{c.render ? c.render(r) : String((r as any)[c.key] ?? "—")}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}
