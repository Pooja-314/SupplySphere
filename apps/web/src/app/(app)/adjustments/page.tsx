"use client";
import { useState } from "react";
import { Plus } from "lucide-react";
import { api, session } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { dateTime, num } from "@/lib/format";
import { opt, useItems, useWarehouses } from "@/lib/lookups";
import { Badge, Button, Input, Modal, PageHeader, Select, useConfirm } from "@/components/ui";
import { DataTable } from "@/components/DataTable";

export default function AdjustmentsPage() {
  const items = useItems();
  const whs = useWarehouses();
  const me = session.user();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ itemId: "", warehouseId: "", qty: "", reason: "" });
  const { confirm, dialog } = useConfirm();
  const create = useAction(() => api.post("/inventory/adjustments", { ...f, qty: Number(f.qty) }), { success: "Adjustment requested — awaiting approval by a second user", invalidate: ["adjustments"], onSuccess: () => setOpen(false) });
  const decide = useAction((v: { id: string; d: string }) => api.post(`/inventory/adjustments/${v.id}/${v.d}`), { success: (r: any) => `Adjustment ${r.data.status.toLowerCase()}`, invalidate: ["adjustments", "stock", "ledger"] });
  const itemLabel = (id: string) => items.data?.find((i) => i.id === id)?.sku ?? id.slice(0, 8);
  const whLabel = (id: string) => whs.data?.find((w) => w.id === id)?.code ?? "…";
  return (
    <>
      {dialog}
      <PageHeader title="Stock adjustments" subtitle="Maker–checker: adjustments post to the ledger only after approval by a different authorised user" actions={session.can("adjustment:create") && <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" />Request adjustment</Button>} />
      <DataTable queryKey="adjustments" path="/inventory/adjustments" statuses={["PENDING", "APPROVED", "REJECTED"]} columns={[
        { key: "createdAt", header: "Requested", sortable: true, render: (r: any) => dateTime(r.createdAt) }, { key: "item", header: "Item", render: (r: any) => r.item ? `${r.item.sku} · ${r.item.name}` : itemLabel(r.itemId) },
        { key: "warehouse", header: "Warehouse", render: (r: any) => whLabel(r.warehouseId) },
        { key: "qty", header: "Qty", render: (r: any) => <span className={Number(r.qty) > 0 ? "text-emerald-700" : "text-red-700"}>{Number(r.qty) > 0 ? "+" : ""}{num(r.qty)}</span> },
        { key: "reason", header: "Reason" }, { key: "status", header: "Status", render: (r: any) => <Badge status={r.status} /> },
        { key: "act", header: "", render: (r: any) => r.status === "PENDING" && session.can("adjustment:approve") ? (r.createdById === me?.id ? <span className="text-xs text-ink-500">Needs another approver</span> : (
          <div className="flex gap-1">
            <Button size="sm" onClick={async () => { if (await confirm(`Approve ${num(r.qty)} adjustment? This posts an immutable ledger entry.`)) decide.mutate({ id: r.id, d: "approve" }); }}>Approve</Button>
            <Button size="sm" variant="secondary" onClick={() => decide.mutate({ id: r.id, d: "reject" })}>Reject</Button>
          </div>
        )) : null },
      ]} />
      <Modal open={open} onClose={() => setOpen(false)} title="Request stock adjustment">
        <div className="space-y-3">
          <Select label="Item" placeholder="Select…" value={f.itemId} onChange={(e) => setF({ ...f, itemId: e.target.value })} options={opt(items.data, (i) => `${i.sku} · ${i.name}`)} />
          <Select label="Warehouse" placeholder="Select…" value={f.warehouseId} onChange={(e) => setF({ ...f, warehouseId: e.target.value })} options={opt(whs.data?.filter((w) => !w.isSandbox), (w) => w.code)} />
          <Input label="Quantity (+ found / − lost)" type="number" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} />
          <Input label="Reason" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} error={f.reason && f.reason.length < 5 ? "At least 5 characters" : undefined} />
          <div className="flex justify-end"><Button disabled={!f.itemId || !f.warehouseId || !Number(f.qty) || f.reason.length < 5} loading={create.isPending} onClick={() => create.mutate()}>Submit for approval</Button></div>
        </div>
      </Modal>
    </>
  );
}
