"use client";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { api, session } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { date, dateTime, humanize, inr, num } from "@/lib/format";
import { Badge, Button, Card, ErrorState, KeyValue, Modal, PageHeader, Spinner, useConfirm } from "@/components/ui";
import { DataTable, SimpleTable } from "@/components/DataTable";
import { PoForm } from "@/components/PoForm";

const STATUSES = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "ACKNOWLEDGED", "PARTIALLY_RECEIVED", "RECEIVED", "CANCELLED"];

function PoDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ["po", id], queryFn: () => api.get<{ data: any }>(`/procurement/purchase-orders/${id}`).then((r) => r.data) });
  const { confirm, dialog } = useConfirm();
  const act = useAction((a: string) => api.post(`/procurement/purchase-orders/${id}/${a}`), { success: (r: any) => `PO is now ${humanize(r.data.status)}`, invalidate: ["po", "purchase-orders", "dashboard"] });
  const run = async (a: string, msg: string, danger = false) => { if (await confirm(msg, danger)) act.mutate(a); };
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} />;
  const po = q.data;
  const u = session.user()!;
  return (
    <div className="space-y-4">
      {dialog}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Badge status={po.status} />
        <div className="flex flex-wrap gap-2">
          {po.status === "DRAFT" && session.can("po:write") && <Button size="sm" onClick={() => run("submit", `Submit ${po.number} (${inr(po.total)}) for approval?`)}>Submit for approval</Button>}
          {po.status === "PENDING_APPROVAL" && session.can("po:approve") && <><Button size="sm" onClick={() => run("approve", `Approve ${po.number} for ${inr(po.total)}? Your approval limit applies.`)}>Approve</Button><Button size="sm" variant="secondary" onClick={() => run("reject", "Send this PO back to draft?")}>Reject</Button></>}
          {po.status === "APPROVED" && u.role === "SUPPLIER" && <Button size="sm" onClick={() => run("acknowledge", "Acknowledge this purchase order and confirm the delivery date?")}>Acknowledge PO</Button>}
          {["DRAFT", "PENDING_APPROVAL", "APPROVED", "ACKNOWLEDGED"].includes(po.status) && session.can("po:write") && <Button size="sm" variant="danger" onClick={() => run("cancel", `Cancel ${po.number}? This cannot be undone.`, true)}>Cancel PO</Button>}
        </div>
      </div>
      <KeyValue items={[["Supplier", `${po.supplier.code} · ${po.supplier.name}`], ["Total", inr(po.total, 2)], ["Expected delivery", date(po.expectedDate)], ["Created", dateTime(po.createdAt)], ["Acknowledged", po.acknowledgedAt ? dateTime(po.acknowledgedAt) : "—"], ["Receipts", po.receipts.length]]} />
      <Card title="Lines">
        <SimpleTable rows={po.lines} columns={[
          { key: "sku", header: "Item", render: (l: any) => `${l.item.sku} · ${l.item.name}` }, { key: "qty", header: "Ordered", render: (l: any) => `${num(l.qty)} ${l.item.unitCode}` },
          { key: "receivedQty", header: "Received", render: (l: any) => num(l.receivedQty) }, { key: "open", header: "Open", render: (l: any) => num(Number(l.qty) - Number(l.receivedQty)) },
          { key: "unitPrice", header: "Unit price", render: (l: any) => inr(l.unitPrice, 2) }, { key: "value", header: "Value", render: (l: any) => inr(Number(l.qty) * Number(l.unitPrice), 2) },
        ]} />
      </Card>
      <Card title="History">
        <ol className="space-y-1.5 text-sm">{po.history.map((h: any) => <li key={h.id} className="flex justify-between gap-3"><span>{humanize(h.action)}{h.after?.status ? ` → ${humanize(h.after.status)}` : ""}</span><span className="text-xs text-ink-500">{dateTime(h.createdAt)}</span></li>)}</ol>
      </Card>
      <div className="flex justify-end"><Button variant="secondary" onClick={onClose}>Close</Button></div>
    </div>
  );
}

function Page() {
  const router = useRouter();
  const id = useSearchParams().get("id");
  const [create, setCreate] = useState(false);
  const isSupplier = session.user()?.role === "SUPPLIER";
  return (
    <>
      <PageHeader title={isSupplier ? "Supplier portal · my purchase orders" : "Purchase orders"} subtitle={isSupplier ? "Only purchase orders issued to your company are visible. Acknowledge approved POs to confirm." : "Lifecycle: draft → approval (limits & segregation of duties) → supplier acknowledgement → receipts"} actions={session.can("po:write") && <Button onClick={() => setCreate(true)}><Plus className="h-4 w-4" />New purchase order</Button>} />
      <DataTable queryKey="purchase-orders" path="/procurement/purchase-orders" statuses={isSupplier ? STATUSES.slice(2) : STATUSES} defaultSort={{ key: "createdAt", order: "desc" }} searchPlaceholder="Search PO number…" onRowClick={(r: any) => router.push(`/purchase-orders/?id=${r.id}`)} columns={[
        { key: "number", header: "PO number", sortable: true, render: (r: any) => <span className="font-medium text-ink-900">{r.number}</span> },
        { key: "supplier", header: "Supplier", render: (r: any) => r.supplier.name }, { key: "status", header: "Status", render: (r: any) => <Badge status={r.status} /> },
        { key: "total", header: "Total", sortable: true, render: (r: any) => inr(r.total), className: "text-right" },
        { key: "expectedDate", header: "Expected", sortable: true, render: (r: any) => <span className={new Date(r.expectedDate) < new Date() && ["APPROVED", "ACKNOWLEDGED", "PARTIALLY_RECEIVED"].includes(r.status) ? "font-medium text-red-600" : ""}>{date(r.expectedDate)}</span> },
        { key: "receipts", header: "Receipts", render: (r: any) => r._count.receipts }, { key: "createdAt", header: "Created", sortable: true, render: (r: any) => date(r.createdAt) },
      ]} />
      <Modal open={!!id} onClose={() => router.push("/purchase-orders/")} title="Purchase order" wide>{id && <PoDetail id={id} onClose={() => router.push("/purchase-orders/")} />}</Modal>
      <Modal open={create} onClose={() => setCreate(false)} title="New purchase order" wide><PoForm onDone={() => setCreate(false)} /></Modal>
    </>
  );
}

export default function PurchaseOrdersPage() {
  return <Suspense fallback={<Spinner />}><Page /></Suspense>;
}
