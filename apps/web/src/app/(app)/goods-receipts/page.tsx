"use client";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PackagePlus } from "lucide-react";
import { api, session } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { dateTime, num } from "@/lib/format";
import { Button, Input, Modal, PageHeader, Select } from "@/components/ui";
import { DataTable } from "@/components/DataTable";

function ReceiveForm({ onDone }: { onDone: () => void }) {
  const pos = useQuery({ queryKey: ["receivable-pos"], queryFn: async () => {
    const all = await Promise.all(["APPROVED", "ACKNOWLEDGED", "PARTIALLY_RECEIVED"].map((s) => api.get<{ data: any[] }>(`/procurement/purchase-orders?status=${s}&pageSize=100`)));
    return all.flatMap((r) => r.data);
  } });
  const [poId, setPoId] = useState("");
  const [note, setNote] = useState("");
  const [qty, setQty] = useState<Record<string, { rec: string; rej: string }>>({});
  const po = useQuery({ queryKey: ["po", poId], queryFn: () => api.get<{ data: any }>(`/procurement/purchase-orders/${poId}`).then((r) => r.data), enabled: !!poId });
  // One key per form session: a double-click or network retry replays instead of double-posting.
  const idemKey = useMemo(() => `gr-${crypto.randomUUID()}`, []);
  const lines = (po.data?.lines ?? []).map((l: any) => ({ ...l, open: Number(l.qty) - Number(l.receivedQty) })).filter((l: any) => l.open > 0);
  const payload = lines.filter((l: any) => Number(qty[l.id]?.rec) > 0).map((l: any) => ({ poLineId: l.id, receivedQty: Number(qty[l.id].rec), rejectedQty: Number(qty[l.id]?.rej || 0) }));
  const invalid = lines.some((l: any) => Number(qty[l.id]?.rec || 0) - Number(qty[l.id]?.rej || 0) > l.open || Number(qty[l.id]?.rej || 0) > Number(qty[l.id]?.rec || 0));
  const receive = useAction(() => api.post("/procurement/goods-receipts", { poId, deliveryNote: note, lines: payload }, { "Idempotency-Key": idemKey }), { success: (r: any) => `Receipt ${r.data.number} posted to the ledger; incoming inspection opened`, invalidate: ["goods-receipts", "purchase-orders", "po", "dashboard"], onSuccess: onDone });
  return (
    <div className="space-y-3">
      <Select label="Purchase order" placeholder="Select…" value={poId} onChange={(e) => { setPoId(e.target.value); setQty({}); }} options={(pos.data ?? []).map((p) => ({ value: p.id, label: `${p.number} · ${p.supplier.name}` }))} />
      <Input label="Supplier delivery note no." value={note} onChange={(e) => setNote(e.target.value)} hint="A delivery note can be received only once per PO (duplicate protection)." />
      {lines.length > 0 && (
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-ink-500"><tr><th className="py-1">Item</th><th>Open</th><th>Received</th><th>Rejected</th></tr></thead>
          <tbody>{lines.map((l: any) => (
            <tr key={l.id}>
              <td className="py-1 pr-2">{l.item.sku}</td><td className="tabular-nums">{num(l.open)} {l.item.unitCode}</td>
              <td className="pr-2"><input aria-label={`Received ${l.item.sku}`} type="number" min={0} className="w-24 rounded border border-ink-300 px-2 py-1" value={qty[l.id]?.rec ?? ""} onChange={(e) => setQty({ ...qty, [l.id]: { rej: qty[l.id]?.rej ?? "", rec: e.target.value } })} /></td>
              <td><input aria-label={`Rejected ${l.item.sku}`} type="number" min={0} className="w-24 rounded border border-ink-300 px-2 py-1" value={qty[l.id]?.rej ?? ""} onChange={(e) => setQty({ ...qty, [l.id]: { rec: qty[l.id]?.rec ?? "", rej: e.target.value } })} /></td>
            </tr>
          ))}</tbody>
        </table>
      )}
      {invalid && <p className="text-xs text-red-600">Accepted quantity cannot exceed the open quantity, and rejected cannot exceed received.</p>}
      <div className="flex justify-end"><Button disabled={!poId || note.length < 2 || !payload.length || invalid} loading={receive.isPending} onClick={() => receive.mutate()}>Post receipt</Button></div>
    </div>
  );
}

export default function GoodsReceiptsPage() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <PageHeader title="Goods receipts" subtitle="PO matching, partial receipts, rejection, batch/lot assignment and automatic ledger entries" actions={session.can("receipt:write") && <Button onClick={() => setOpen(true)}><PackagePlus className="h-4 w-4" />Receive goods</Button>} />
      <DataTable queryKey="goods-receipts" path="/procurement/goods-receipts" searchPlaceholder="Search receipt or delivery note…" columns={[
        { key: "number", header: "Receipt", render: (r: any) => <span className="font-medium text-ink-900">{r.number}</span> }, { key: "po", header: "PO", render: (r: any) => r.po.number },
        { key: "supplier", header: "Supplier", render: (r: any) => r.po.supplier.name }, { key: "deliveryNote", header: "Delivery note" },
        { key: "lines", header: "Received / rejected", render: (r: any) => `${num(r.lines.reduce((s: number, l: any) => s + Number(l.receivedQty), 0))} / ${num(r.lines.reduce((s: number, l: any) => s + Number(l.rejectedQty), 0))}` },
        { key: "receivedAt", header: "Received", render: (r: any) => dateTime(r.receivedAt) },
      ]} />
      <Modal open={open} onClose={() => setOpen(false)} title="Receive goods against PO" wide>{open && <ReceiveForm onDone={() => setOpen(false)} />}</Modal>
    </>
  );
}
