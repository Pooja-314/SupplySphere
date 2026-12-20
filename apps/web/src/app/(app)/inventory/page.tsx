"use client";
import { useState } from "react";
import { Lock, Undo2 } from "lucide-react";
import { api, session } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { dateTime, num } from "@/lib/format";
import { opt, useWarehouses } from "@/lib/lookups";
import { Badge, Button, Input, Modal, PageHeader } from "@/components/ui";
import { DataTable } from "@/components/DataTable";

const TYPES = ["OPENING", "RECEIPT", "ISSUE", "TRANSFER_IN", "TRANSFER_OUT", "ADJUSTMENT", "PRODUCTION_OUTPUT", "DISPATCH", "REVERSAL"];

export default function LedgerPage() {
  const whs = useWarehouses();
  const [type, setType] = useState("");
  const [wh, setWh] = useState("");
  const [rev, setRev] = useState<any>(null);
  const [note, setNote] = useState("");
  const reverse = useAction(() => api.post(`/inventory/ledger/${rev.id}/reverse`, { note }), { success: "Compensating REVERSAL entry posted", invalidate: ["ledger", "stock"], onSuccess: () => { setRev(null); setNote(""); } });
  return (
    <>
      <PageHeader title="Inventory ledger" subtitle="Append-only stock movement history. Rows can never be edited or deleted (database trigger); corrections are compensating reversals." />
      <div className="mb-3 flex items-center gap-2 rounded-md bg-blue-50 px-3 py-2 text-xs text-blue-800"><Lock className="h-3.5 w-3.5" />Immutable ledger · balances are a projection updated in the same transaction · reconciled on the Warehouse page.</div>
      <DataTable queryKey="ledger" path="/inventory/ledger" extraParams={{ type: type || undefined, warehouseId: wh || undefined }} defaultSort={{ key: "id", order: "desc" }} hideSearch filters={<>
        <label><span className="sr-only">Movement type</span><select value={type} onChange={(e) => setType(e.target.value)} className="rounded-md border border-ink-300 bg-white px-3 py-2 text-sm"><option value="">All movement types</option>{TYPES.map((t) => <option key={t}>{t}</option>)}</select></label>
        <label><span className="sr-only">Warehouse</span><select value={wh} onChange={(e) => setWh(e.target.value)} className="rounded-md border border-ink-300 bg-white px-3 py-2 text-sm"><option value="">All warehouses</option>{opt(whs.data, (w) => w.code).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
      </>} columns={[
        { key: "id", header: "#", render: (r: any) => <span className="font-mono text-xs">{r.id}</span> }, { key: "createdAt", header: "When", render: (r: any) => dateTime(r.createdAt) },
        { key: "type", header: "Type", render: (r: any) => <Badge status={Number(r.qty) > 0 ? "RECEIVED" : "CANCELLED"} label={r.type} /> },
        { key: "item", header: "Item", render: (r: any) => <span><span className="font-mono text-xs">{r.item.sku}</span> {r.item.name}</span> }, { key: "wh", header: "Warehouse", render: (r: any) => r.warehouse.code },
        { key: "qty", header: "Qty", render: (r: any) => <span className={`tabular-nums font-medium ${Number(r.qty) > 0 ? "text-emerald-700" : "text-red-700"}`}>{Number(r.qty) > 0 ? "+" : ""}{num(r.qty, 3)}</span>, className: "text-right" },
        { key: "ref", header: "Reference", render: (r: any) => <span className="text-xs text-ink-500">{r.refType}{r.reversesId ? ` (reverses #${r.reversesId})` : ""}</span> },
        { key: "act", header: "", render: (r: any) => session.can("adjustment:approve") && r.type !== "REVERSAL" ? <Button size="sm" variant="ghost" aria-label={`Reverse entry ${r.id}`} onClick={(e) => { e.stopPropagation(); setRev(r); }}><Undo2 className="h-3.5 w-3.5" /></Button> : null },
      ]} />
      <Modal open={!!rev} onClose={() => setRev(null)} title={`Reverse ledger entry #${rev?.id ?? ""}`}>
        <p className="mb-3 text-sm text-ink-700">Posts an equal and opposite REVERSAL row ({rev && num(-Number(rev.qty), 3)}). The original row is preserved. Each entry can be reversed only once.</p>
        <Input label="Reason (audited)" value={note} onChange={(e) => setNote(e.target.value)} />
        <div className="mt-4 flex justify-end"><Button variant="danger" disabled={note.length < 5} loading={reverse.isPending} onClick={() => reverse.mutate()}>Post reversal</Button></div>
      </Modal>
    </>
  );
}
