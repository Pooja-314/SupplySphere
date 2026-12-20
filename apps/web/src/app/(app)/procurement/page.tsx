"use client";
import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Plus } from "lucide-react";
import { api, session } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { date, humanize, inr, num } from "@/lib/format";
import { opt, useItems, useWarehouses } from "@/lib/lookups";
import { Badge, Button, Card, Input, Modal, PageHeader, Select, Stat } from "@/components/ui";
import { DataTable } from "@/components/DataTable";
import { PoForm } from "@/components/PoForm";

export default function ProcurementPage() {
  const dash = useQuery({ queryKey: ["dashboard"], queryFn: () => api.get<{ data: any }>("/dashboard/summary").then((r) => r.data) });
  const items = useItems();
  const warehouses = useWarehouses();
  const [po, setPo] = useState(false);
  const [req, setReq] = useState(false);
  const [convert, setConvert] = useState<any>(null);
  const [form, setForm] = useState({ itemId: "", qty: "", neededBy: "" });
  const [wh, setWh] = useState("");
  const createReq = useAction(() => api.post("/procurement/requisitions", { itemId: form.itemId, qty: Number(form.qty), neededBy: new Date(form.neededBy).toISOString() }), { success: "Requisition raised", invalidate: ["requisitions"], onSuccess: () => setReq(false) });
  const doConvert = useAction(() => api.post(`/procurement/requisitions/${convert.id}/convert`, { warehouseId: wh }), { success: (r: any) => `Draft ${r.data.number} created from requisition`, invalidate: ["requisitions", "purchase-orders"], onSuccess: () => setConvert(null) });
  const p = dash.data?.procurement;
  const pending = p?.byStatus.find((s: any) => s.status === "PENDING_APPROVAL")?.count ?? 0;
  const late = p?.outstandingDeliveries.filter((o: any) => o.daysLate > 0).length ?? 0;
  const itemName = (id: string) => items.data?.find((i) => i.id === id)?.sku ?? "…";
  return (
    <>
      <PageHeader title="Procurement" subtitle="Requisitions, approvals and spend" actions={session.can("po:write") && <><Button variant="secondary" onClick={() => setReq(true)}><Plus className="h-4 w-4" />Requisition</Button><Button onClick={() => setPo(true)}><Plus className="h-4 w-4" />Purchase order</Button></>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Committed spend" value={inr(p?.totalSpend)} />
        <Stat label="Pending approval" value={pending} status={pending ? "warn" : "good"} hint={<Link className="text-brand-600 hover:underline" href="/purchase-orders/">Review</Link>} />
        <Stat label="Open deliveries" value={p?.outstandingDeliveries.length ?? "—"} />
        <Stat label="Late deliveries" value={late} status={late ? "bad" : "good"} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Spend by month">
          <div className="h-56"><ResponsiveContainer><BarChart data={p?.monthlySpend ?? []}><CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" /><XAxis dataKey="month" fontSize={11} /><YAxis fontSize={11} tickFormatter={(v) => `${(v / 1e5).toFixed(1)}L`} /><Tooltip formatter={(v: any) => inr(v)} /><Bar dataKey="total" fill="#2563eb" /></BarChart></ResponsiveContainer></div>
        </Card>
        <Card title="PO pipeline">
          <ul className="space-y-2">{p?.byStatus.map((s: any) => <li key={s.status} className="flex justify-between text-sm"><Badge status={s.status} /><span className="tabular-nums font-semibold">{s.count}</span></li>)}</ul>
        </Card>
      </div>
      <h2 className="mb-2 mt-6 text-sm font-semibold text-ink-900">Purchase requisitions</h2>
      <DataTable queryKey="requisitions" path="/procurement/requisitions" statuses={["OPEN", "CONVERTED", "REJECTED"]} columns={[
        { key: "number", header: "Requisition" }, { key: "item", header: "Item", render: (r: any) => itemName(r.itemId) }, { key: "qty", header: "Qty", render: (r: any) => num(r.qty) },
        { key: "neededBy", header: "Needed by", sortable: true, render: (r: any) => date(r.neededBy) }, { key: "status", header: "Status", render: (r: any) => <Badge status={r.status} /> },
        { key: "act", header: "", render: (r: any) => r.status === "OPEN" && session.can("po:write") ? <Button size="sm" variant="secondary" onClick={() => setConvert(r)}>Convert to PO</Button> : null },
      ]} />
      <Modal open={po} onClose={() => setPo(false)} title="New purchase order" wide><PoForm onDone={() => setPo(false)} /></Modal>
      <Modal open={req} onClose={() => setReq(false)} title="Raise purchase requisition">
        <div className="space-y-3">
          <Select label="Item" placeholder="Select…" value={form.itemId} onChange={(e) => setForm({ ...form, itemId: e.target.value })} options={opt(items.data?.filter((i) => i.type !== "FINISHED"), (i) => `${i.sku} · ${i.name}`)} />
          <Input label="Quantity" type="number" value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} />
          <Input label="Needed by" type="date" value={form.neededBy} onChange={(e) => setForm({ ...form, neededBy: e.target.value })} />
          <div className="flex justify-end"><Button disabled={!form.itemId || !(Number(form.qty) > 0) || !form.neededBy} loading={createReq.isPending} onClick={() => createReq.mutate()}>Submit</Button></div>
        </div>
      </Modal>
      <Modal open={!!convert} onClose={() => setConvert(null)} title={`Convert ${convert?.number ?? ""}`}>
        <p className="mb-3 text-sm text-ink-700">Creates a draft PO with the item&apos;s preferred supplier at standard cost. Status: {convert && humanize(convert.status)}</p>
        <Select label="Deliver to" placeholder="Select…" value={wh} onChange={(e) => setWh(e.target.value)} options={opt(warehouses.data?.filter((w) => !w.isSandbox), (w) => w.code)} />
        <div className="mt-4 flex justify-end"><Button disabled={!wh} loading={doConvert.isPending} onClick={() => doConvert.mutate()}>Create draft PO</Button></div>
      </Modal>
    </>
  );
}
