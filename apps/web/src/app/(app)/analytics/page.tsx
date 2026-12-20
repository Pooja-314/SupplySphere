"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "@/lib/api";
import { date, inr, num, pct } from "@/lib/format";
import { Badge, Card, ErrorState, PageHeader, Spinner, Stat, Tabs } from "@/components/ui";
import { SimpleTable } from "@/components/DataTable";

const useA = <T = any,>(path: string, enabled = true) => useQuery({ queryKey: ["analytics", path], queryFn: () => api.analytics<T>(path), enabled });

function Wrap({ q, children }: { q: { isLoading: boolean; isError: boolean; error: unknown; refetch: () => void }; children: React.ReactNode }) {
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} retry={q.refetch} />;
  return <>{children}</>;
}

export default function AnalyticsPage() {
  const [tab, setTab] = useState("suppliers");
  const [groupBy, setGroupBy] = useState("month");
  const sp = useA<{ data: any[] }>("/analytics/supplier-performance?pageSize=100", tab === "suppliers");
  const exp = useA<{ data: any[] }>(`/analytics/procurement-expenditure?groupBy=${groupBy}`, tab === "suppliers");
  const aging = useA<{ data: any[]; buckets: any[] }>("/analytics/inventory-aging?pageSize=100", tab === "inventory");
  const turn = useA<{ data: any[] }>("/analytics/inventory-turnover?pageSize=100", tab === "inventory");
  const short = useA<{ data: any[] }>("/analytics/stock-shortage?pageSize=100", tab === "inventory");
  const yld = useA<{ data: any[] }>("/analytics/production-yield", tab === "production");
  const down = useA<{ data: any[] }>("/analytics/production-downtime", tab === "production");
  const eff = useA<{ data: any[] }>("/analytics/production-efficiency", tab === "production");
  const ful = useA<{ data: any }>("/analytics/order-fulfillment", tab === "fulfilment");
  const qual = useA<{ data: any }>("/analytics/quality-rejection", tab === "fulfilment");
  return (
    <>
      <PageHeader title="Operations analytics" subtitle="Served by the FastAPI analytics service (read-only, pandas/NumPy) — 10 endpoints, documented at /docs" />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: "suppliers", label: "Suppliers & spend" }, { value: "inventory", label: "Inventory" }, { value: "production", label: "Production" }, { value: "fulfilment", label: "Fulfilment & quality" }]} />
      {tab === "suppliers" && (
        <div className="space-y-4">
          <Card title="Supplier performance (on-time 55% · quality 45%)"><Wrap q={sp}>
            <div className="h-64"><ResponsiveContainer><BarChart data={sp.data?.data ?? []}><CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" /><XAxis dataKey="code" fontSize={11} /><YAxis domain={[0, 100]} fontSize={11} /><Tooltip /><Legend wrapperStyle={{ fontSize: 11 }} /><Bar dataKey="onTimePct" name="On-time %" fill="#2563eb" /><Bar dataKey="qualityPct" name="Quality %" fill="#14b8a6" /></BarChart></ResponsiveContainer></div>
            <SimpleTable rows={sp.data?.data ?? []} columns={[{ key: "name", header: "Supplier", sortable: true }, { key: "poCount", header: "POs", sortable: true }, { key: "spend", header: "Spend", sortable: true, render: (r: any) => inr(r.spend) }, { key: "receipts", header: "Receipts" }, { key: "onTimePct", header: "On-time", sortable: true, render: (r: any) => pct(r.onTimePct) }, { key: "qualityPct", header: "Quality", sortable: true, render: (r: any) => pct(r.qualityPct) }, { key: "leadTimeVarianceDays", header: "Lead-time var. (d)", render: (r: any) => num(r.leadTimeVarianceDays, 1) }, { key: "score", header: "Score", sortable: true }]} />
          </Wrap></Card>
          <Card title="Procurement expenditure" actions={<select aria-label="Group by" value={groupBy} onChange={(e) => setGroupBy(e.target.value)} className="rounded border border-ink-300 bg-white px-2 py-1 text-xs"><option value="month">by month</option><option value="supplier">by supplier</option><option value="category">by category</option></select>}><Wrap q={exp}>
            <div className="h-64"><ResponsiveContainer><BarChart data={exp.data?.data ?? []}><CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" /><XAxis dataKey="group" fontSize={10} interval={0} angle={groupBy === "month" ? 0 : -20} height={groupBy === "month" ? 30 : 60} /><YAxis fontSize={11} tickFormatter={(v) => `${(v / 1e5).toFixed(1)}L`} /><Tooltip formatter={(v: any) => inr(v)} /><Bar dataKey="spend" fill="#6366f1" /></BarChart></ResponsiveContainer></div>
          </Wrap></Card>
        </div>
      )}
      {tab === "inventory" && (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Inventory aging buckets"><Wrap q={aging}><div className="h-56"><ResponsiveContainer><BarChart data={aging.data?.buckets ?? []}><CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" /><XAxis dataKey="bucket" fontSize={11} /><YAxis fontSize={11} tickFormatter={(v) => `${(v / 1e5).toFixed(1)}L`} /><Tooltip formatter={(v: any) => inr(v)} /><Bar dataKey="value" name="Value" fill="#f59e0b" /></BarChart></ResponsiveContainer></div></Wrap></Card>
            <Card title="Stock shortages"><Wrap q={short}><SimpleTable rows={short.data?.data ?? []} empty="No shortages" columns={[{ key: "sku", header: "Item" }, { key: "available", header: "Available", render: (r: any) => num(r.available) }, { key: "reorderPoint", header: "ROP" }, { key: "onOrder", header: "On order", render: (r: any) => num(r.onOrder) }, { key: "severity", header: "Severity", render: (r: any) => <Badge status={r.severity} /> }]} /></Wrap></Card>
          </div>
          <Card title="Inventory turnover (90 days)"><Wrap q={turn}><SimpleTable rows={(turn.data?.data ?? []).filter((r: any) => r.cogs > 0)} columns={[{ key: "sku", header: "Item", sortable: true }, { key: "type", header: "Type" }, { key: "cogs", header: "Consumption value", sortable: true, render: (r: any) => inr(r.cogs) }, { key: "inventoryValue", header: "Inventory value", render: (r: any) => inr(r.inventoryValue) }, { key: "turnover", header: "Turns", sortable: true }, { key: "daysOfSupply", header: "Days of supply", sortable: true }]} /></Wrap></Card>
          <Card title="Oldest stock (batch level)"><Wrap q={aging}><SimpleTable rows={(aging.data?.data ?? []).slice(0, 15)} columns={[{ key: "sku", header: "Item" }, { key: "batch", header: "Batch" }, { key: "warehouse", header: "Warehouse" }, { key: "qty", header: "Qty", render: (r: any) => num(r.qty) }, { key: "ageDays", header: "Age (d)" }, { key: "bucket", header: "Bucket" }, { key: "value", header: "Value", render: (r: any) => inr(r.value) }]} /></Wrap></Card>
        </div>
      )}
      {tab === "production" && (
        <div className="space-y-4">
          <Card title="Production yield by product"><Wrap q={yld}><SimpleTable rows={yld.data?.data ?? []} columns={[{ key: "sku", header: "Product" }, { key: "completedOrders", header: "Orders" }, { key: "planned", header: "Planned" }, { key: "produced", header: "Good" }, { key: "scrap", header: "Scrap" }, { key: "yieldPct", header: "Yield", render: (r: any) => pct(r.yieldPct) }, { key: "attainmentPct", header: "Plan attainment", render: (r: any) => pct(r.attainmentPct) }]} /></Wrap></Card>
          <Card title="Production efficiency by work center"><Wrap q={eff}><SimpleTable rows={eff.data?.data ?? []} columns={[{ key: "workCenter", header: "Work center" }, { key: "orders", header: "Orders" }, { key: "produced", header: "Units" }, { key: "throughputPerDay", header: "Units/day" }, { key: "capacity", header: "Capacity/day" }, { key: "efficiencyPct", header: "Efficiency", render: (r: any) => pct(r.efficiencyPct) }, { key: "onSchedulePct", header: "On schedule", render: (r: any) => pct(r.onSchedulePct) }]} /></Wrap></Card>
          <Card title="Downtime (ON_HOLD / FAILED periods)"><Wrap q={down}><SimpleTable rows={down.data?.data ?? []} empty="No downtime recorded" columns={[{ key: "workOrder", header: "Work order" }, { key: "workCenter", header: "Line" }, { key: "status", header: "Type", render: (r: any) => <Badge status={r.status} /> }, { key: "reason", header: "Reason" }, { key: "start", header: "Since", render: (r: any) => date(r.start) }, { key: "hours", header: "Hours", sortable: true }, { key: "ongoing", header: "", render: (r: any) => r.ongoing ? <Badge status="OPEN" label="ongoing" /> : null }]} /></Wrap></Card>
        </div>
      )}
      {tab === "fulfilment" && (
        <div className="space-y-4">
          <Wrap q={ful}>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat label="Unit fill rate" value={pct(ful.data?.data.summary.unitFillRatePct)} />
              <Stat label="OTIF" value={pct(ful.data?.data.summary.onTimeInFullPct)} />
              <Stat label="Fully dispatched" value={`${ful.data?.data.summary.fullyDispatched ?? 0}/${ful.data?.data.summary.orders ?? 0}`} />
              <Stat label="Overdue open orders" value={ful.data?.data.summary.overdueOpen ?? 0} status={ful.data?.data.summary.overdueOpen ? "bad" : "good"} />
            </div>
            <Card title="Order fulfilment" className="mt-4"><SimpleTable rows={ful.data?.data.orders ?? []} columns={[{ key: "number", header: "Order" }, { key: "customer", header: "Customer" }, { key: "qty", header: "Qty" }, { key: "dispatched", header: "Dispatched" }, { key: "fillRatePct", header: "Fill", render: (r: any) => pct(r.fillRatePct) }, { key: "dueDate", header: "Due", render: (r: any) => date(r.dueDate) }, { key: "status", header: "Status", render: (r: any) => <span className="flex gap-1"><Badge status={r.status} />{r.overdue && <Badge status="DELAYED" label="overdue" />}</span> }]} /></Card>
          </Wrap>
          <Card title={`Quality rejection · overall ${pct(qual.data?.data.overallRejectionPct)}`}><Wrap q={qual}>
            <div className="grid gap-4 lg:grid-cols-3">
              {["byType", "bySupplier", "byDefectClass"].map((k) => <div key={k}><p className="mb-1 text-xs font-semibold uppercase text-ink-500">{k.replace("by", "By ")}</p><SimpleTable rows={qual.data?.data[k] ?? []} columns={[{ key: Object.keys(qual.data?.data[k]?.[0] ?? { x: 1 })[0], header: "Group" }, { key: "inspected", header: "Insp." }, { key: "failed", header: "Fail" }, { key: "rejectionPct", header: "Rej %" }]} /></div>)}
            </div>
          </Wrap></Card>
        </div>
      )}
    </>
  );
}
