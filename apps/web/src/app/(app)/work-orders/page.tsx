"use client";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { CheckCircle2, Plus, XCircle } from "lucide-react";
import { api, session } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { date, dateTime, humanize, num } from "@/lib/format";
import { opt, useItems, useWarehouses, useWorkCenters } from "@/lib/lookups";
import { Badge, Button, Card, ErrorState, Input, KeyValue, Modal, PageHeader, Select, Spinner } from "@/components/ui";
import { DataTable, SimpleTable } from "@/components/DataTable";

const FLOW = ["DRAFT", "PLANNED", "MATERIALS_RESERVED", "RELEASED", "IN_PROGRESS", "COMPLETED"];

function WoDetail({ id }: { id: string }) {
  const q = useQuery({ queryKey: ["wo", id], queryFn: () => api.get<{ data: any }>(`/production/work-orders/${id}`).then((r) => r.data) });
  const [note, setNote] = useState("");
  const [produced, setProduced] = useState("");
  const [scrap, setScrap] = useState("0");
  const move = useAction((to: string) => api.post(`/production/work-orders/${id}/transition`, { to, note: note || undefined, producedQty: to === "COMPLETED" ? Number(produced) : undefined, scrapQty: to === "COMPLETED" ? Number(scrap) : undefined }), { success: (r: any) => `Work order → ${humanize(r.data.status)}`, invalidate: ["wo", "work-orders", "wo-queue", "capacity", "dashboard"] });
  const progress = useAction(() => api.post(`/production/work-orders/${id}/progress`, { producedQty: Number(produced) }), { success: "Progress recorded", invalidate: ["wo"] });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} />;
  const w = q.data;
  const canExec = session.can("wo:execute");
  return (
    <div className="space-y-4">
      <ol className="flex flex-wrap items-center gap-1 text-xs">
        {FLOW.map((s, i) => { const idx = FLOW.indexOf(w.status); const done = idx >= i || w.status === "COMPLETED"; return <li key={s} className="flex items-center gap-1"><span className={`rounded px-2 py-1 ${w.status === s ? "bg-brand-600 text-white" : done && idx >= 0 ? "bg-brand-100 text-brand-700" : "bg-slate-100 text-ink-500"}`}>{humanize(s)}</span>{i < FLOW.length - 1 && <span className="text-ink-300">→</span>}</li>; })}
        {!FLOW.includes(w.status) && <li className="ml-2"><Badge status={w.status} /></li>}
      </ol>
      <KeyValue items={[["Product", `${w.bomVersion.bom.product.sku} · ${w.bomVersion.bom.product.name}`], ["BOM", `${w.bomVersion.bom.code} v${w.bomVersion.version}`], ["Quantity", `${num(w.producedQty)} / ${num(w.qty)} produced · ${num(w.scrapQty)} scrap`], ["Work center", w.workCenter.name], ["Planned", `${date(w.plannedStart)} → ${date(w.plannedEnd)}`], ["Priority", w.priority], ...(w.holdReason ? [["Hold / failure reason", w.holdReason] as [string, string]] : [])]} />
      <Card title="Material availability (issuing warehouse)">
        <SimpleTable rows={w.materials} columns={[
          { key: "sku", header: "Component" }, { key: "qty", header: "Required", render: (m: any) => `${num(m.qty, 3)} ${m.unit}` }, { key: "available", header: "Available (unreserved)", render: (m: any) => num(m.available, 3) },
          { key: "shortage", header: "Status", render: (m: any) => ["MATERIALS_RESERVED", "RELEASED"].includes(w.status) ? <Badge status="RELEASED" label="Reserved" /> : ["IN_PROGRESS", "COMPLETED"].includes(w.status) ? <Badge status="COMPLETED" label="Issued" /> : m.shortage > 0 ? <span className="flex items-center gap-1 text-red-600"><XCircle className="h-3.5 w-3.5" />short {num(m.shortage, 3)}</span> : <span className="flex items-center gap-1 text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" />OK</span> },
        ]} />
      </Card>
      {canExec && w.allowedTransitions.length > 0 && (
        <Card title="Actions (state machine enforced by the API)">
          <div className="grid gap-3 sm:grid-cols-3">
            <Input label="Note / reason" value={note} onChange={(e) => setNote(e.target.value)} />
            {(w.allowedTransitions.includes("COMPLETED") || w.status === "IN_PROGRESS") && <><Input label="Produced qty" type="number" value={produced} onChange={(e) => setProduced(e.target.value)} /><Input label="Scrap qty" type="number" value={scrap} onChange={(e) => setScrap(e.target.value)} /></>}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {w.allowedTransitions.map((t: string) => <Button key={t} size="sm" variant={["CANCELLED", "FAILED"].includes(t) ? "danger" : t === "ON_HOLD" ? "secondary" : "primary"} disabled={t === "COMPLETED" && !(Number(produced) > 0)} loading={move.isPending && move.variables === t} onClick={() => move.mutate(t)}>{t === "MATERIALS_RESERVED" ? "Reserve materials" : t === "IN_PROGRESS" ? (w.status === "ON_HOLD" ? "Resume" : "Start & issue materials") : humanize(t)}</Button>)}
            {w.status === "IN_PROGRESS" && <Button size="sm" variant="secondary" disabled={!(Number(produced) >= 0) || produced === ""} onClick={() => progress.mutate()}>Report progress</Button>}
          </div>
        </Card>
      )}
      <Card title="History">
        <ol className="space-y-1.5 text-sm">{w.events.map((e: any) => <li key={e.id} className="flex justify-between gap-3"><span>{e.fromStatus ? `${humanize(e.fromStatus)} → ` : ""}<b>{humanize(e.toStatus)}</b>{e.note ? <span className="text-ink-500"> — {e.note}</span> : null}</span><span className="whitespace-nowrap text-xs text-ink-500">{dateTime(e.createdAt)}</span></li>)}</ol>
      </Card>
      {w.batches.length > 0 && <Card title="Output batches">{w.batches.map((b: any) => <p key={b.id} className="text-sm"><span className="font-mono">{b.code}</span> <Badge status={b.qualityStatus} /></p>)}</Card>}
    </div>
  );
}

const schema = z.object({ productId: z.string().min(1, "Required"), warehouseId: z.string().min(1, "Required"), workCenterId: z.string().min(1, "Required"), qty: z.coerce.number().positive(), priority: z.coerce.number().int().min(1).max(5), plannedStart: z.string().min(1), plannedEnd: z.string().min(1) })
  .refine((v) => v.plannedEnd >= v.plannedStart, { message: "End must be on/after start", path: ["plannedEnd"] });

function CreateWo({ onDone }: { onDone: () => void }) {
  const items = useItems("FINISHED"); const whs = useWarehouses(); const wcs = useWorkCenters();
  const [today] = useState(() => new Date().toISOString().slice(0, 10));
  const { register, handleSubmit, formState: { errors } } = useForm<z.input<typeof schema>, unknown, z.output<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { priority: 3, plannedStart: today, plannedEnd: today } });
  const create = useAction((v: z.infer<typeof schema>) => api.post("/production/work-orders", { ...v, plannedStart: new Date(v.plannedStart).toISOString(), plannedEnd: new Date(v.plannedEnd).toISOString() }), { success: (r: any) => `${r.data.number} created as DRAFT`, invalidate: ["work-orders"], onSuccess: onDone });
  return (
    <form onSubmit={handleSubmit((v) => create.mutate(v))} className="grid gap-3 sm:grid-cols-2" noValidate>
      <Select label="Product" placeholder="Select…" options={opt(items.data?.filter((i) => !i.sku.startsWith("SIM-")), (i) => `${i.sku} · ${i.name}`)} {...register("productId")} error={errors.productId?.message} />
      <Select label="Issuing warehouse" placeholder="Select…" options={opt(whs.data?.filter((w) => !w.isSandbox), (w) => w.code)} {...register("warehouseId")} error={errors.warehouseId?.message} />
      <Select label="Work center" placeholder="Select…" options={opt(wcs.data?.filter((w) => !w.code.startsWith("SIM-")), (w) => `${w.code} (${w.capacityPerDay}/day)`)} {...register("workCenterId")} error={errors.workCenterId?.message} />
      <Input label="Quantity" type="number" {...register("qty")} error={errors.qty?.message} />
      <Select label="Priority" options={[1, 2, 3, 4, 5].map((p) => ({ value: String(p), label: `P${p}${p === 1 ? " (highest)" : ""}` }))} {...register("priority")} />
      <div />
      <Input label="Planned start" type="date" {...register("plannedStart")} />
      <Input label="Planned end" type="date" {...register("plannedEnd")} error={errors.plannedEnd?.message} />
      <div className="flex justify-end sm:col-span-2"><Button type="submit" loading={create.isPending}>Create work order</Button></div>
    </form>
  );
}

function Page() {
  const router = useRouter();
  const id = useSearchParams().get("id");
  const [create, setCreate] = useState(false);
  return (
    <>
      <PageHeader title="Work orders" subtitle="DRAFT → PLANNED → MATERIALS_RESERVED → RELEASED → IN_PROGRESS → COMPLETED (+ ON_HOLD, CANCELLED, FAILED)" actions={session.can("wo:write") && <Button onClick={() => setCreate(true)}><Plus className="h-4 w-4" />New work order</Button>} />
      <DataTable queryKey="work-orders" path="/production/work-orders" statuses={["DRAFT", "PLANNED", "MATERIALS_RESERVED", "RELEASED", "IN_PROGRESS", "ON_HOLD", "COMPLETED", "CANCELLED", "FAILED"]} defaultSort={{ key: "plannedStart", order: "desc" }} searchPlaceholder="Search WO number…" onRowClick={(r: any) => router.push(`/work-orders/?id=${r.id}`)} columns={[
        { key: "number", header: "Work order", sortable: true, render: (w: any) => <span className="font-medium text-ink-900">{w.number}</span> }, { key: "product", header: "Product", render: (w: any) => w.bomVersion.bom.product.sku },
        { key: "qty", header: "Qty", render: (w: any) => num(w.qty) }, { key: "status", header: "Status", render: (w: any) => <Badge status={w.status} /> },
        { key: "progressPct", header: "Progress", render: (w: any) => <div className="flex items-center gap-2"><div className="h-1.5 w-16 rounded bg-slate-100"><div className="h-1.5 rounded bg-brand-500" style={{ width: `${Math.min(100, w.progressPct)}%` }} /></div><span className="text-xs">{w.progressPct}%</span></div> },
        { key: "priority", header: "Priority", sortable: true, render: (w: any) => `P${w.priority}` }, { key: "wc", header: "Line", render: (w: any) => w.workCenter.code },
        { key: "plannedStart", header: "Planned", sortable: true, render: (w: any) => <span className={w.delayed ? "text-red-600" : ""}>{date(w.plannedStart)} → {date(w.plannedEnd)}</span> },
      ]} />
      <Modal open={!!id} onClose={() => router.push("/work-orders/")} title="Work order" wide>{id && <WoDetail id={id} />}</Modal>
      <Modal open={create} onClose={() => setCreate(false)} title="New work order" wide><CreateWo onDone={() => setCreate(false)} /></Modal>
    </>
  );
}
export default function WorkOrdersPage() { return <Suspense fallback={<Spinner />}><Page /></Suspense>; }
