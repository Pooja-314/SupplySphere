"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Info, Play } from "lucide-react";
import { api, session } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { date, inr, num } from "@/lib/format";
import { Badge, Button, Card, ErrorState, Modal, PageHeader, Spinner, Stat, Tabs } from "@/components/ui";
import { SimpleTable } from "@/components/DataTable";

export default function MrpPage() {
  const [horizon, setHorizon] = useState(60);
  const [forecast, setForecast] = useState(true);
  const [tab, setTab] = useState("recs");
  const [why, setWhy] = useState<any>(null);
  const plan = useQuery({ queryKey: ["mrp", horizon, forecast], queryFn: () => api.analytics<{ data: any }>(`/mrp/plan?horizonDays=${horizon}&includeForecast=${forecast}`).then((r) => r.data), staleTime: 0 });
  const rop = useQuery({ queryKey: ["rop"], queryFn: () => api.analytics<{ data: any[] }>("/planning/reorder-points?pageSize=100").then((r) => r.data), enabled: tab === "rop" });
  const fc = useQuery({ queryKey: ["forecast"], queryFn: () => api.analytics<{ data: any[] }>("/planning/forecast").then((r) => r.data), enabled: tab === "forecast" });
  const raise = useAction((r: any) => api.post("/procurement/requisitions", { itemId: r.itemId, qty: Math.ceil(r.qty), neededBy: new Date(r.dueDate).toISOString() }), { success: "Purchase requisition raised from MRP", invalidate: ["requisitions"] });
  const d = plan.data;
  return (
    <>
      <PageHeader title="Material requirements planning" subtitle="Python MRP engine (FastAPI): BOM explosion, netting, lead-time offsetting, safety stock, capacity" actions={<>
        <label className="flex items-center gap-2 text-sm">Horizon<select value={horizon} onChange={(e) => setHorizon(Number(e.target.value))} className="rounded border border-ink-300 bg-white px-2 py-1.5 text-sm">{[30, 60, 90, 180].map((h) => <option key={h} value={h}>{h} days</option>)}</select></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={forecast} onChange={(e) => setForecast(e.target.checked)} />Include forecast</label>
        <Button onClick={() => plan.refetch()} loading={plan.isFetching}><Play className="h-4 w-4" />Run MRP</Button>
      </>} />
      {plan.isLoading ? <Spinner label="Running MRP…" /> : plan.isError ? <ErrorState error={plan.error} retry={() => plan.refetch()} /> : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <Stat label="Purchase orders" value={d.summary.purchaseOrders} />
            <Stat label="Production orders" value={d.summary.productionOrders} />
            <Stat label="Reorder suggestions" value={d.summary.reorders} />
            <Stat label="Late / shortages" value={d.summary.lateOrders} status={d.summary.lateOrders ? "bad" : "good"} />
            <Stat label="Est. purchase cost" value={inr(d.summary.estimatedPurchaseCost)} hint={`Run in ${d.runtimeMs} ms`} />
          </div>
          <div className="mt-4">
            <Tabs value={tab} onChange={setTab} tabs={[{ value: "recs", label: `Recommendations (${d.recommendations.length})` }, { value: "short", label: `Shortages (${d.shortages.length})` }, { value: "net", label: "Netting by item" }, { value: "rop", label: "Reorder points" }, { value: "forecast", label: "Demand forecast" }, { value: "assumptions", label: "Assumptions" }]} />
            {tab === "recs" && <Card><SimpleTable rows={d.recommendations} rowKey={(r: any, i) => `${r.itemId}-${i}`} columns={[
              { key: "type", header: "Action", render: (r: any) => <Badge status={r.type === "PRODUCE" ? "IN_PROGRESS" : r.type === "REORDER" ? "PENDING" : "APPROVED"} label={r.type} /> },
              { key: "sku", header: "Item", sortable: true }, { key: "qty", header: "Qty", render: (r: any) => num(r.qty, 3) },
              { key: "releaseDate", header: "Release", sortable: true, render: (r: any) => <span className={r.late ? "font-semibold text-red-600" : ""}>{date(r.releaseDate)}</span> },
              { key: "dueDate", header: "Due", render: (r: any) => date(r.dueDate) }, { key: "supplier", header: "Supplier", render: (r: any) => r.supplier ?? "—" },
              { key: "estimatedCost", header: "Est. cost", render: (r: any) => inr(r.estimatedCost) },
              { key: "why", header: "", render: (r: any) => <div className="flex gap-1"><Button size="sm" variant="ghost" aria-label={`Explain ${r.sku}`} onClick={() => setWhy(r)}><Info className="h-3.5 w-3.5" /></Button>{r.type !== "PRODUCE" && session.can("po:write") && <Button size="sm" variant="secondary" onClick={() => raise.mutate(r)}>Raise PR</Button>}</div> },
            ]} /></Card>}
            {tab === "short" && <Card><SimpleTable rows={d.shortages} empty="No shortages: every requirement can be met within lead time." columns={[{ key: "sku", header: "Item" }, { key: "shortQty", header: "Short qty", render: (r: any) => num(r.shortQty, 3) }, { key: "neededBy", header: "Needed by", render: (r: any) => date(r.neededBy) }, { key: "reason", header: "Cause", render: (r: any) => <Badge status="HIGH" label={r.reason} /> }]} /></Card>}
            {tab === "net" && <Card><SimpleTable rows={d.items.filter((i: any) => i.grossRequirements > 0 || i.netRequirements > 0)} columns={[
              { key: "lowLevelCode", header: "LLC", sortable: true }, { key: "sku", header: "Item", sortable: true }, { key: "onHand", header: "On hand", render: (r: any) => num(r.onHand) }, { key: "reserved", header: "Reserved", render: (r: any) => num(r.reserved) },
              { key: "safetyStock", header: "Safety", render: (r: any) => num(r.safetyStock) }, { key: "grossRequirements", header: "Gross", sortable: true, render: (r: any) => num(r.grossRequirements, 3) },
              { key: "scheduledReceipts", header: "Sched. receipts", render: (r: any) => num(r.scheduledReceipts, 3) }, { key: "netRequirements", header: "Net", sortable: true, render: (r: any) => <span className={r.netRequirements > 0 ? "font-semibold text-amber-700" : ""}>{num(r.netRequirements, 3)}</span> },
            ]} /></Card>}
            {tab === "rop" && <Card>{rop.isLoading ? <Spinner /> : <SimpleTable rows={rop.data ?? []} columns={[{ key: "sku", header: "Item", sortable: true }, { key: "avgDailyUsage", header: "Avg daily use", sortable: true }, { key: "leadTimeDays", header: "Lead time" }, { key: "safetyStock", header: "Safety" }, { key: "currentRop", header: "Current ROP" }, { key: "suggestedRop", header: "Suggested ROP" }, { key: "available", header: "Available", render: (r: any) => num(r.available) }, { key: "status", header: "Status", render: (r: any) => <Badge status={r.status} /> }]} />}</Card>}
            {tab === "forecast" && <Card>{fc.isLoading ? <Spinner /> : <SimpleTable rows={fc.data ?? []} empty="Not enough shipment history." columns={[{ key: "sku", header: "Product" }, { key: "weeklyForecast", header: "Weekly forecast" }, { key: "stdDev", header: "Std dev" }, { key: "method", header: "Method" }]} />}</Card>}
            {tab === "assumptions" && <Card><ul className="list-disc space-y-1.5 pl-5 text-sm text-ink-700">{d.assumptions.map((a: string) => <li key={a}>{a}</li>)}</ul></Card>}
          </div>
        </>
      )}
      <Modal open={!!why} onClose={() => setWhy(null)} title={`Why: ${why?.type} ${why?.sku}`}><p className="text-sm leading-relaxed text-ink-700">{why?.explanation}</p></Modal>
    </>
  );
}
