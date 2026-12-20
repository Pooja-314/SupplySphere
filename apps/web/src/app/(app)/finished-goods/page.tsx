"use client";
import { useQuery } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import { api } from "@/lib/api";
import { num } from "@/lib/format";
import { Badge, Card, ErrorState, PageHeader, Spinner, Stat } from "@/components/ui";
import { SimpleTable } from "@/components/DataTable";

export default function FinishedGoodsPage() {
  const q = useQuery({ queryKey: ["finished-goods"], queryFn: () => api.get<{ data: any[] }>("/sales/finished-goods").then((r) => r.data) });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const rows = q.data ?? [];
  const sum = (f: (r: any) => boolean) => rows.filter(f).reduce((s, r) => s + r.onHand, 0);
  return (
    <>
      <PageHeader title="Finished goods" subtitle="Batch-level finished goods with quality status. Only RELEASED batches are dispatchable." />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Units on hand" value={num(sum(() => true), 0)} />
        <Stat label="Dispatchable" value={num(sum((r) => r.dispatchable), 0)} />
        <Stat label="Blocked (hold / pending)" value={num(sum((r) => !r.dispatchable), 0)} status={sum((r) => !r.dispatchable) ? "warn" : "good"} />
        <Stat label="Allocated to dispatches" value={num(rows.reduce((s, r) => s + r.allocated, 0), 0)} />
      </div>
      <Card className="mt-4" title="Batches">
        <SimpleTable rows={rows} rowKey={(r: any) => `${r.batchId}-${r.warehouseId}`} columns={[
          { key: "sku", header: "Product", sortable: true, render: (r: any) => `${r.sku} · ${r.name}` }, { key: "batch", header: "Batch", render: (r: any) => <span className="font-mono text-xs">{r.batch}</span> },
          { key: "warehouse", header: "Warehouse" }, { key: "qualityStatus", header: "Quality", render: (r: any) => <span className="flex items-center gap-1"><Badge status={r.qualityStatus} />{!r.dispatchable && <Lock className="h-3.5 w-3.5 text-red-500" aria-label="Not dispatchable" />}</span> },
          { key: "onHand", header: "On hand", sortable: true, render: (r: any) => num(r.onHand) }, { key: "allocated", header: "Allocated", render: (r: any) => num(r.allocated) }, { key: "available", header: "Available", render: (r: any) => num(r.available) },
        ]} />
      </Card>
    </>
  );
}
