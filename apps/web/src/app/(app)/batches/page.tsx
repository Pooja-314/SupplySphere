"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { date, dateTime, num } from "@/lib/format";
import { Badge, Card, KeyValue, Modal, PageHeader, Spinner } from "@/components/ui";
import { DataTable, SimpleTable } from "@/components/DataTable";
import { QR } from "@/components/QR";

function Trace({ id }: { id: string }) {
  const q = useQuery({ queryKey: ["trace", id], queryFn: () => api.get<{ data: any }>(`/inventory/batches/${id}/trace`).then((r) => r.data) });
  if (q.isLoading) return <Spinner />;
  const b = q.data;
  return (
    <div className="space-y-4">
      <div className="flex gap-6">
        <QR value={b.code} />
        <KeyValue items={[["Batch", b.code], ["Item", `${b.item.sku} · ${b.item.name}`], ["Quality", <Badge key="q" status={b.qualityStatus} />], ["Source", b.supplier ? `Supplier: ${b.supplier.name}` : b.workOrder ? `Work order ${b.workOrder.number}` : "Legacy"], ["Manufactured", date(b.mfgDate)], ["Holds", b.holds.length]]} />
      </div>
      <Card title="Movements"><SimpleTable rows={b.ledger} columns={[{ key: "createdAt", header: "When", render: (r: any) => dateTime(r.createdAt) }, { key: "type", header: "Type" }, { key: "wh", header: "Warehouse", render: (r: any) => r.warehouse.code }, { key: "qty", header: "Qty", render: (r: any) => num(r.qty, 3) }]} /></Card>
      <Card title="Quality history"><SimpleTable rows={b.inspections} empty="No inspections" columns={[{ key: "number", header: "Inspection" }, { key: "type", header: "Type" }, { key: "status", header: "Result", render: (r: any) => <Badge status={r.status} /> }, { key: "defectClass", header: "Defects" }, { key: "inspectedAt", header: "When", render: (r: any) => dateTime(r.inspectedAt) }]} /></Card>
      {b.dispatches.length > 0 && <Card title="Dispatched to"><SimpleTable rows={b.dispatches} columns={[{ key: "number", header: "Dispatch" }, { key: "customer", header: "Customer", render: (r: any) => r.customerOrder.customer.name }, { key: "qty", header: "Qty" }, { key: "status", header: "Status", render: (r: any) => <Badge status={r.status} /> }]} /></Card>}
    </div>
  );
}

export default function BatchesPage() {
  const [sel, setSel] = useState<string | null>(null);
  return (
    <>
      <PageHeader title="Production & material batches" subtitle="Lot traceability from supplier receipt or work order through quality to dispatch" />
      <DataTable queryKey="batches" path="/inventory/batches" statuses={["PENDING", "RELEASED", "HOLD", "REJECTED"]} searchPlaceholder="Search batch code…" onRowClick={(r: any) => setSel(r.id)} columns={[
        { key: "code", header: "Batch", sortable: true, render: (r: any) => <span className="font-mono text-xs">{r.code}</span> }, { key: "item", header: "Item", render: (r: any) => `${r.item.sku} · ${r.item.name}` },
        { key: "source", header: "Source", render: (r: any) => r.workOrder ? `WO ${r.workOrder.number}` : r.supplier?.name ?? "Legacy" },
        { key: "qualityStatus", header: "Quality", render: (r: any) => <Badge status={r.qualityStatus} /> }, { key: "onHand", header: "On hand", render: (r: any) => num(r.onHand), className: "text-right" },
        { key: "createdAt", header: "Created", sortable: true, render: (r: any) => date(r.createdAt) },
      ]} />
      <Modal open={!!sel} onClose={() => setSel(null)} title="Batch traceability" wide>{sel && <Trace id={sel} />}</Modal>
    </>
  );
}
