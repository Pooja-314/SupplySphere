"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeftRight, CheckCircle2, ShieldAlert } from "lucide-react";
import { api, session } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { inr, num } from "@/lib/format";
import { opt, useItems, useWarehouses } from "@/lib/lookups";
import { Badge, Button, Card, Input, Modal, PageHeader, Select, Spinner } from "@/components/ui";
import { DataTable, SimpleTable } from "@/components/DataTable";

export default function WarehousesPage() {
  const whs = useWarehouses();
  const items = useItems();
  const [wh, setWh] = useState("");
  const [low, setLow] = useState(false);
  const [transfer, setTransfer] = useState(false);
  const [t, setT] = useState({ itemId: "", fromWarehouseId: "", toWarehouseId: "", qty: "" });
  const recon = useQuery({ queryKey: ["reconciliation"], queryFn: () => api.get<{ data: any }>("/inventory/reconciliation").then((r) => r.data) });
  const doTransfer = useAction(() => api.post("/inventory/transfers", { ...t, qty: Number(t.qty) }), { success: "Transfer posted (TRANSFER_OUT + TRANSFER_IN ledger entries)", invalidate: ["stock", "warehouses", "ledger"], onSuccess: () => setTransfer(false) });
  const real = (whs.data ?? []).filter((w) => !w.isSandbox);
  const sandboxIds = new Set((whs.data ?? []).filter((w) => w.isSandbox).map((w) => w.id));
  const mismatches = (recon.data?.mismatches ?? []).filter((m: any) => !sandboxIds.has(m.warehouseId));
  return (
    <>
      <PageHeader title="Warehouse overview" subtitle="Warehouses, bins, valuation, transfers and reconciliation" actions={session.can("inventory:write") && <Button onClick={() => setTransfer(true)}><ArrowLeftRight className="h-4 w-4" />Stock transfer</Button>} />
      {whs.isLoading ? <Spinner /> : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {real.map((w) => (
            <Card key={w.id} title={<span>{w.code} <span className="font-normal text-ink-500">· {w.name}</span></span>} actions={<span className="text-xs text-ink-500">{w.plant.name}</span>}>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div><p className="text-xs text-ink-500">Value</p><p className="font-semibold tabular-nums">{inr(w.valuation.value)}</p></div>
                <div><p className="text-xs text-ink-500">SKUs</p><p className="font-semibold tabular-nums">{w.valuation.skus}</p></div>
                <div><p className="text-xs text-ink-500">Bins</p><p className="font-semibold tabular-nums">{w.bins.length}</p></div>
              </div>
              <div className="mt-3 flex flex-wrap gap-1">{w.bins.map((b: any) => <span key={b.id} className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-ink-700">{b.code}</span>)}</div>
              <Button size="sm" variant="ghost" className="mt-2" onClick={() => setWh(w.id)}>View stock →</Button>
            </Card>
          ))}
        </div>
      )}
      <Card className="mt-4" title="Stock reconciliation (ledger vs balance projection)">
        {recon.isLoading ? <Spinner /> : mismatches.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-emerald-700"><CheckCircle2 className="h-4 w-4" />All balances match the immutable ledger.</p>
        ) : (
          <>
            <p className="mb-2 flex items-center gap-2 text-sm text-red-700"><ShieldAlert className="h-4 w-4" />{mismatches.length} mismatch(es) — see Incident management.</p>
            <SimpleTable rows={mismatches} columns={[{ key: "itemId", header: "Item" }, { key: "ledgerQty", header: "Ledger" }, { key: "projectedQty", header: "Balance" }, { key: "difference", header: "Diff" }]} />
          </>
        )}
      </Card>
      <div className="mb-2 mt-6 flex flex-wrap items-end gap-3">
        <h2 className="text-sm font-semibold text-ink-900">Stock balances</h2>
        <label className="ml-auto flex items-center gap-2 text-sm"><input type="checkbox" checked={low} onChange={(e) => setLow(e.target.checked)} />Low stock only</label>
        <Select label="Warehouse" aria-label="Warehouse" value={wh} onChange={(e) => setWh(e.target.value)} placeholder="All warehouses" options={opt(real, (w) => w.code)} />
      </div>
      <DataTable queryKey="stock" path="/inventory/stock" extraParams={{ warehouseId: wh || undefined, lowStock: low ? "true" : undefined }} rowKey={(r: any) => `${r.itemId}-${r.warehouseId}`} searchPlaceholder="Search SKU or item…" columns={[
        { key: "warehouse", header: "Warehouse" }, { key: "sku", header: "SKU", render: (r: any) => <span className="font-mono text-xs">{r.sku}</span> }, { key: "name", header: "Item" },
        { key: "type", header: "Type", render: (r: any) => <Badge status={r.type === "FINISHED" ? "RELEASED" : r.type === "RAW" ? "DRAFT" : "PENDING"} label={r.type} /> },
        { key: "onHand", header: "Physical", render: (r: any) => `${num(r.onHand)} ${r.unit}`, className: "text-right" },
        { key: "reserved", header: "Reserved", render: (r: any) => num(r.reserved), className: "text-right" },
        { key: "available", header: "Available", render: (r: any) => <span className={r.onHand <= r.reorderPoint ? "font-semibold text-amber-700" : ""}>{num(r.available)}</span>, className: "text-right" },
        { key: "value", header: "Value", render: (r: any) => inr(r.value), className: "text-right" },
      ]} />
      <Modal open={transfer} onClose={() => setTransfer(false)} title="Stock transfer">
        <div className="space-y-3">
          <Select label="Item" placeholder="Select…" value={t.itemId} onChange={(e) => setT({ ...t, itemId: e.target.value })} options={opt(items.data, (i) => `${i.sku} · ${i.name}`)} />
          <div className="grid grid-cols-2 gap-3">
            <Select label="From" placeholder="Select…" value={t.fromWarehouseId} onChange={(e) => setT({ ...t, fromWarehouseId: e.target.value })} options={opt(real, (w) => w.code)} />
            <Select label="To" placeholder="Select…" value={t.toWarehouseId} onChange={(e) => setT({ ...t, toWarehouseId: e.target.value })} options={opt(real, (w) => w.code)} />
          </div>
          <Input label="Quantity" type="number" value={t.qty} onChange={(e) => setT({ ...t, qty: e.target.value })} error={t.fromWarehouseId && t.fromWarehouseId === t.toWarehouseId ? "Source and destination must differ" : undefined} />
          <div className="flex justify-end"><Button disabled={!t.itemId || !t.fromWarehouseId || !t.toWarehouseId || t.fromWarehouseId === t.toWarehouseId || !(Number(t.qty) > 0)} loading={doTransfer.isPending} onClick={() => doTransfer.mutate()}>Post transfer</Button></div>
        </div>
      </Modal>
    </>
  );
}
