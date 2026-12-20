"use client";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import clsx from "clsx";
import { api } from "@/lib/api";
import { date, num } from "@/lib/format";
import { Badge, Card, ErrorState, PageHeader, Spinner, Stat } from "@/components/ui";
import { SimpleTable } from "@/components/DataTable";

export default function ProductionPlanningPage() {
  const cap = useQuery({ queryKey: ["capacity"], queryFn: () => api.get<{ data: any[] }>("/production/capacity?days=14").then((r) => r.data) });
  const queue = useQuery({ queryKey: ["wo-queue"], queryFn: () => api.get<{ data: any[] }>("/production/work-orders?status=PLANNED,MATERIALS_RESERVED,RELEASED,IN_PROGRESS,ON_HOLD&pageSize=50&sort=priority&order=asc").then((r) => r.data) });
  if (cap.isLoading || queue.isLoading) return <Spinner />;
  if (cap.isError) return <ErrorState error={cap.error} />;
  const wcs = (cap.data ?? []).filter((w) => !w.code.startsWith("SIM-"));
  const real = (queue.data ?? []).filter((w) => !w.workCenter.code.startsWith("SIM-"));
  const delayed = real.filter((w) => w.delayed).length;
  return (
    <>
      <PageHeader title="Production planning" subtitle="Finite-capacity view: daily load (remaining qty spread over planned days) vs work-center capacity" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Open work orders" value={real.length} />
        <Stat label="In progress" value={real.filter((w) => w.status === "IN_PROGRESS").length} />
        <Stat label="On hold" value={real.filter((w) => w.status === "ON_HOLD").length} status={real.some((w) => w.status === "ON_HOLD") ? "warn" : "good"} />
        <Stat label="Delayed" value={delayed} status={delayed ? "bad" : "good"} />
      </div>
      <Card title="Capacity load (next 14 days, starting 3 days back)" className="mt-4">
        <div className="overflow-x-auto">
          <table className="text-xs">
            <thead><tr><th className="px-2 py-1 text-left">Work center</th>{wcs[0]?.days.map((d: any) => <th key={d.date} className="px-1 py-1 font-normal text-ink-500">{d.date.slice(5)}</th>)}</tr></thead>
            <tbody>{wcs.map((w) => (
              <tr key={w.workCenterId}>
                <td className="whitespace-nowrap px-2 py-1 font-medium">{w.code} <span className="text-ink-500">({w.capacityPerDay}/d)</span></td>
                {w.days.map((d: any) => (
                  <td key={d.date} className="p-0.5"><div title={`${num(d.load)} units · ${d.utilization}%`} className={clsx("grid h-8 w-10 place-items-center rounded text-[10px] tabular-nums", d.utilization === 0 ? "bg-slate-50 text-ink-300" : d.utilization <= 70 ? "bg-emerald-100 text-emerald-800" : d.utilization <= 100 ? "bg-amber-100 text-amber-800" : "bg-red-200 text-red-800")}>{d.utilization ? `${Math.round(d.utilization)}%` : "·"}</div></td>
                ))}
              </tr>
            ))}</tbody>
          </table>
        </div>
      </Card>
      <Card title="Production queue (by priority)" className="mt-4" actions={<Link href="/work-orders/" className="text-xs text-brand-600 hover:underline">Manage work orders</Link>}>
        <SimpleTable rows={real} columns={[
          { key: "priority", header: "P", sortable: true }, { key: "number", header: "Work order", render: (w: any) => <Link className="text-brand-600 hover:underline" href={`/work-orders/?id=${w.id}`}>{w.number}</Link> },
          { key: "product", header: "Product", render: (w: any) => w.bomVersion.bom.product.sku }, { key: "wc", header: "Line", render: (w: any) => w.workCenter.code },
          { key: "status", header: "Status", render: (w: any) => <Badge status={w.status} /> }, { key: "progressPct", header: "Progress", render: (w: any) => `${w.progressPct}%` },
          { key: "plannedStart", header: "Start", sortable: true, render: (w: any) => date(w.plannedStart) },
          { key: "plannedEnd", header: "End", render: (w: any) => <span className={w.delayed ? "font-semibold text-red-600" : ""}>{date(w.plannedEnd)}{w.delayed ? " (late)" : ""}</span> },
        ]} />
      </Card>
    </>
  );
}
