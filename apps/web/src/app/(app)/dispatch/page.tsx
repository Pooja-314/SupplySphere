"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, Truck } from "lucide-react";
import { api, session } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { date, dateTime, humanize, inr, num } from "@/lib/format";
import { Badge, Button, Input, Modal, PageHeader, Select, Tabs, useConfirm } from "@/components/ui";
import { DataTable } from "@/components/DataTable";

function PlanDispatch({ onDone }: { onDone: () => void }) {
  const orders = useQuery({ queryKey: ["open-orders"], queryFn: async () => (await Promise.all(["OPEN", "PARTIALLY_DISPATCHED"].map((s) => api.get<{ data: any[] }>(`/sales/customer-orders?status=${s}&pageSize=100`)))).flatMap((r) => r.data) });
  const fg = useQuery({ queryKey: ["finished-goods"], queryFn: () => api.get<{ data: any[] }>("/sales/finished-goods").then((r) => r.data) });
  const [f, setF] = useState(() => ({ customerOrderId: "", batchKey: "", qty: "", plannedDate: new Date(Date.now() + 864e5).toISOString().slice(0, 10), carrier: "SANDBOX-EXPRESS" }));
  const order = orders.data?.find((o) => o.id === f.customerOrderId);
  const batches = (fg.data ?? []).filter((b) => order && b.itemId === order.itemId);
  const batch = batches.find((b) => `${b.batchId}|${b.warehouseId}` === f.batchKey);
  const plan = useAction(() => api.post("/sales/dispatches", { customerOrderId: f.customerOrderId, batchId: batch.batchId, warehouseId: batch.warehouseId, qty: Number(f.qty), plannedDate: new Date(f.plannedDate).toISOString(), carrier: f.carrier }), { success: (r: any) => `${r.data.number} planned`, invalidate: ["dispatches", "finished-goods"], onSuccess: onDone });
  return (
    <div className="space-y-3">
      <Select label="Customer order" placeholder="Select…" value={f.customerOrderId} onChange={(e) => setF({ ...f, customerOrderId: e.target.value, batchKey: "" })} options={(orders.data ?? []).map((o) => ({ value: o.id, label: `${o.number} · ${o.customer.name} · ${o.item?.sku} · open ${num(Number(o.qty) - Number(o.dispatchedQty))}` }))} />
      <Select label="Batch (quality status shown; blocked batches are rejected by the server)" placeholder={order ? "Select…" : "Choose an order first"} value={f.batchKey} onChange={(e) => setF({ ...f, batchKey: e.target.value })} options={batches.map((b) => ({ value: `${b.batchId}|${b.warehouseId}`, label: `${b.batch} @ ${b.warehouse} · avail ${num(b.available)} · ${b.qualityStatus}${b.dispatchable ? "" : " ⛔"}` }))} />
      <div className="grid grid-cols-3 gap-3">
        <Input label="Quantity" type="number" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} />
        <Input label="Planned date" type="date" value={f.plannedDate} onChange={(e) => setF({ ...f, plannedDate: e.target.value })} />
        <Select label="Carrier (sandbox)" value={f.carrier} onChange={(e) => setF({ ...f, carrier: e.target.value })} options={["SANDBOX-EXPRESS", "SANDBOX-FREIGHT", "SANDBOX-FAIL"].map((c) => ({ value: c, label: c }))} />
      </div>
      <div className="flex justify-end"><Button disabled={!batch || !(Number(f.qty) > 0)} loading={plan.isPending} onClick={() => plan.mutate()}>Plan dispatch</Button></div>
    </div>
  );
}

export default function DispatchPage() {
  const [tab, setTab] = useState("dispatches");
  const [plan, setPlan] = useState(false);
  const [track, setTrack] = useState<any>(null);
  const { confirm, dialog } = useConfirm();
  const act = useAction((v: { id: string; a: string }) => api.post(`/sales/dispatches/${v.id}/${v.a}`), { success: (r: any) => r.data.shipment ? `Shipped · tracking ${r.data.shipment.trackingNumber}` : r.data.idempotent ? "Already shipped (idempotent)" : `Dispatch ${humanize(r.data.status ?? r.data.dispatch?.status)}`, invalidate: ["dispatches", "finished-goods", "dashboard"] });
  const showTrack = async (id: string) => setTrack((await api.get<{ data: any }>(`/sales/dispatches/${id}/tracking`)).data);
  const w = session.can("dispatch:write");
  return (
    <>
      {dialog}
      <PageHeader title="Dispatch management" subtitle="Plan → ready (quality re-check) → ship via sandbox carrier → delivered" actions={w && <Button onClick={() => setPlan(true)}><Plus className="h-4 w-4" />Plan dispatch</Button>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: "dispatches", label: "Dispatches" }, { value: "orders", label: "Customer orders" }]} />
      {tab === "dispatches" ? (
        <DataTable queryKey="dispatches" path="/sales/dispatches" statuses={["PLANNED", "READY", "SHIPPED", "DELIVERED", "DELAYED", "CANCELLED"]} defaultSort={{ key: "plannedDate", order: "desc" }} searchPlaceholder="Search dispatch or tracking no…" columns={[
          { key: "number", header: "Dispatch", render: (d: any) => <span className="font-medium text-ink-900">{d.number}</span> }, { key: "customer", header: "Customer", render: (d: any) => d.customerOrder.customer.name },
          { key: "order", header: "Order", render: (d: any) => d.customerOrder.number }, { key: "qty", header: "Qty", render: (d: any) => num(d.qty) },
          { key: "status", header: "Status", render: (d: any) => <span className="flex gap-1"><Badge status={d.status} />{d.late && <Badge status="DELAYED" label="late" />}</span> },
          { key: "plannedDate", header: "Planned", sortable: true, render: (d: any) => date(d.plannedDate) },
          { key: "trackingNumber", header: "Tracking", render: (d: any) => d.trackingNumber ? <button className="font-mono text-xs text-brand-600 hover:underline" onClick={() => showTrack(d.id)}>{d.trackingNumber}</button> : "—" },
          { key: "act", header: "", render: (d: any) => w ? (
            <div className="flex gap-1">
              {["PLANNED", "DELAYED"].includes(d.status) && <Button size="sm" variant="secondary" onClick={() => act.mutate({ id: d.id, a: "ready" })}>Ready</Button>}
              {d.status === "READY" && <Button size="sm" onClick={async () => { if (await confirm(`Ship ${num(d.qty)} units for ${d.customerOrder.number}? Stock leaves the warehouse via a DISPATCH ledger entry.`)) act.mutate({ id: d.id, a: "ship" }); }}><Truck className="h-3.5 w-3.5" />Ship</Button>}
              {d.status === "SHIPPED" && <Button size="sm" variant="secondary" onClick={() => act.mutate({ id: d.id, a: "delivered" })}>Delivered</Button>}
              {["PLANNED", "READY"].includes(d.status) && <Button size="sm" variant="ghost" onClick={() => act.mutate({ id: d.id, a: "delayed" })}>Delay</Button>}
            </div>
          ) : null },
        ]} />
      ) : (
        <DataTable queryKey="customer-orders" path="/sales/customer-orders" statuses={["OPEN", "PARTIALLY_DISPATCHED", "DISPATCHED", "CANCELLED"]} columns={[
          { key: "number", header: "Order" }, { key: "customer", header: "Customer", render: (o: any) => o.customer.name }, { key: "item", header: "Product", render: (o: any) => o.item?.sku },
          { key: "qty", header: "Qty", render: (o: any) => `${num(o.dispatchedQty)} / ${num(o.qty)}` }, { key: "value", header: "Value", render: (o: any) => inr(Number(o.qty) * Number(o.unitPrice)) },
          { key: "dueDate", header: "Due", sortable: true, render: (o: any) => date(o.dueDate) }, { key: "status", header: "Status", render: (o: any) => <Badge status={o.status} /> },
        ]} />
      )}
      <Modal open={plan} onClose={() => setPlan(false)} title="Plan dispatch" wide>{plan && <PlanDispatch onDone={() => setPlan(false)} />}</Modal>
      <Modal open={!!track} onClose={() => setTrack(null)} title={`Tracking ${track?.trackingNumber ?? ""} (sandbox carrier)`}>
        <ol className="space-y-2 text-sm">{track?.events.map((e: any) => <li key={e.status} className="flex justify-between"><Badge status={e.status === "DELIVERED" ? "DELIVERED" : "SHIPPED"} label={e.status} /><span className="text-ink-500">{dateTime(e.at)}</span></li>)}</ol>
      </Modal>
    </>
  );
}
