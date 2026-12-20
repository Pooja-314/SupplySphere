"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "@/lib/api";
import { date, humanize, inr, num, pct } from "@/lib/format";
import { Badge, Card, ErrorState, PageHeader, Spinner, Stat } from "@/components/ui";
import { SimpleTable } from "@/components/DataTable";

const COLORS = ["#2563eb", "#0ea5e9", "#14b8a6", "#f59e0b", "#ef4444", "#8b5cf6", "#64748b", "#22c55e", "#ec4899"];

export default function DashboardPage() {
  const q = useQuery({ queryKey: ["dashboard"], queryFn: () => api.get<{ data: any }>("/dashboard/summary").then((r) => r.data), refetchInterval: 60_000 });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const d = q.data;
  const openIncidents = d.incidents.filter((i: any) => i.status !== "RESOLVED").reduce((s: number, i: any) => s + i.count, 0);
  return (
    <>
      <PageHeader title="Executive dashboard" subtitle={`Live KPIs computed from transactional records · updated ${new Date(d.generatedAt).toLocaleTimeString()}`} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        <Stat label="Procurement spend" value={inr(d.procurement.totalSpend)} hint={`${d.procurement.poCount} committed POs`} />
        <Stat label="Inventory value" value={inr(d.inventory.value)} hint={`Raw ${inr(d.inventory.raw)} · FG ${inr(d.inventory.finished)}`} />
        <Stat label="Low-stock items" value={d.inventory.lowStock.length} status={d.inventory.lowStock.length ? "warn" : "good"} hint={`Raw availability ${pct(d.inventory.rawMaterialAvailabilityPct)}`} />
        <Stat label="Production yield" value={pct(d.production.yieldPct)} hint={`${num(d.production.producedUnits, 0)} good / ${num(d.production.scrapUnits, 0)} scrap`} status={d.production.yieldPct < 95 ? "warn" : "good"} />
        <Stat label="Quality rejection" value={pct(d.quality.rejectionRatePct)} hint={`${d.quality.activeHolds} active holds · ${d.quality.pending} pending`} status={d.quality.rejectionRatePct > 10 ? "bad" : "good"} />
        <Stat label="Dispatch on-time" value={pct(d.dispatch.onTimePct)} hint={`${d.dispatch.delayed} delayed · ${d.dispatch.pending} pending`} status={d.dispatch.delayed ? "warn" : "good"} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card title="Monthly procurement spend" className="lg:col-span-2">
          <div className="h-64">
            <ResponsiveContainer>
              <LineChart data={d.procurement.monthlySpend}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="month" fontSize={12} />
                <YAxis fontSize={12} tickFormatter={(v) => `₹${(v / 1e5).toFixed(1)}L`} />
                <Tooltip formatter={(v: any) => inr(v)} />
                <Line type="monotone" dataKey="total" stroke="#2563eb" strokeWidth={2} dot />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card title="Purchase order status">
          <div className="h-64">
            <ResponsiveContainer>
              <PieChart>
                <Pie data={d.procurement.byStatus} dataKey="count" nameKey="status" innerRadius={50} outerRadius={85} paddingAngle={2}>
                  {d.procurement.byStatus.map((_: any, i: number) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                </Pie>
                <Tooltip formatter={(v: any, n: any) => [v, humanize(n)]} />
                <Legend formatter={(v) => humanize(v)} wrapperStyle={{ fontSize: 11 }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card title="Supplier performance" actions={<Link className="text-xs text-brand-600 hover:underline" href="/suppliers/">All suppliers</Link>} className="lg:col-span-2">
          <div className="h-64">
            <ResponsiveContainer>
              <BarChart data={d.suppliers}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="code" fontSize={11} />
                <YAxis domain={[0, 100]} fontSize={12} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="delivery" name="On-time %" fill="#2563eb" />
                <Bar dataKey="quality" name="Quality %" fill="#14b8a6" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card title="Work orders by status" actions={<Link className="text-xs text-brand-600 hover:underline" href="/work-orders/">Work orders</Link>}>
          <ul className="space-y-2">
            {d.production.workOrdersByStatus.map((w: any) => <li key={w.status} className="flex items-center justify-between text-sm"><Badge status={w.status} /><span className="font-semibold tabular-nums">{w.count}</span></li>)}
          </ul>
          <p className="mt-4 text-xs font-semibold uppercase text-ink-500">Line utilization today</p>
          <ul className="mt-2 space-y-1.5">
            {d.production.utilization.map((u: any) => (
              <li key={u.code} className="text-xs">
                <div className="flex justify-between"><span>{u.code}</span><span className="tabular-nums">{pct(u.utilizationPct)}</span></div>
                <div className="mt-0.5 h-1.5 rounded bg-slate-100"><div className="h-1.5 rounded bg-brand-500" style={{ width: `${Math.min(100, u.utilizationPct)}%` }} /></div>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title={`Low-stock alerts (${d.inventory.lowStock.length})`} actions={<Link className="text-xs text-brand-600 hover:underline" href="/mrp/">Run MRP</Link>}>
          <SimpleTable rows={d.inventory.lowStock} empty="All materials above reorder point." columns={[
            { key: "sku", header: "SKU", sortable: true }, { key: "name", header: "Item" },
            { key: "onHand", header: "On hand", render: (r: any) => num(r.onHand), className: "text-right" },
            { key: "reorderPoint", header: "Reorder pt", render: (r: any) => num(r.reorderPoint), className: "text-right" },
          ]} />
        </Card>
        <Card title="Outstanding supplier deliveries" actions={<Link className="text-xs text-brand-600 hover:underline" href="/purchase-orders/">Purchase orders</Link>}>
          <SimpleTable rows={d.procurement.outstandingDeliveries} empty="No open deliveries." columns={[
            { key: "number", header: "PO" }, { key: "supplier", header: "Supplier" },
            { key: "expectedDate", header: "Expected", render: (r: any) => date(r.expectedDate) },
            { key: "daysLate", header: "Status", render: (r: any) => r.daysLate > 0 ? <Badge status="DELAYED" label={`${r.daysLate}d late`} /> : <Badge status={r.status} /> },
          ]} />
        </Card>
      </div>

      <div className="mt-4 grid gap-4 md:grid-cols-3">
        <Stat label="Finished goods on hand" value={num(d.inventory.finishedUnits, 0)} hint={inr(d.inventory.finished)} />
        <Stat label="Units shipped" value={d.dispatch.shipped} hint={`${d.dispatch.onTime} on time`} />
        <Link href="/incidents/"><Stat label="Open operational incidents" value={openIncidents} status={openIncidents ? "bad" : "good"} hint="Click to investigate" /></Link>
      </div>
    </>
  );
}
