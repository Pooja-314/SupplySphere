"use client";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, FlaskConical, Search, ShieldCheck, Wrench, XCircle } from "lucide-react";
import { api, session } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { dateTime, humanize } from "@/lib/format";
import { Badge, Button, Card, ErrorState, Input, KeyValue, Modal, PageHeader, Select, Spinner, useConfirm } from "@/components/ui";
import { DataTable } from "@/components/DataTable";

const SCENARIOS: Record<string, string> = {
  STOCK_MISMATCH: "Balance projection drifts from the immutable ledger",
  FAILED_WORK_ORDER: "Work order fails at material reservation (shortage)",
  INCORRECT_BOM: "Revision with 10x component quantity activated",
  SUPPLIER_DELAY: "Acknowledged PO 5 days late with no ASN",
  DUPLICATE_GOODS_RECEIPT: "Receipt quantity posted twice to the ledger",
  PRODUCTION_QUEUE_BACKLOG: "480 units queued on one day vs 100/day capacity",
};

function Detail({ id }: { id: string }) {
  const q = useQuery({ queryKey: ["incident", id], queryFn: () => api.get<{ data: any }>(`/incidents/${id}`).then((r) => r.data) });
  const inspect = useQuery({ queryKey: ["incident-inspect", id], queryFn: () => api.get<{ data: any }>(`/incidents/${id}/inspect`).then((r) => r.data) });
  const [note, setNote] = useState("");
  const { confirm, dialog } = useConfirm();
  const inv = ["incident", "incident-inspect", "incidents"];
  const addNote = useAction(() => api.post(`/incidents/${id}/investigate`, { note }), { success: "Investigation note added", invalidate: inv, onSuccess: () => setNote("") });
  const correct = useAction(() => api.post(`/incidents/${id}/correct`), { success: "Authorized correction applied (audited)", invalidate: inv });
  const verify = useAction(() => api.post(`/incidents/${id}/verify`), { success: (r: any) => r.data.healthy ? "Verified — incident resolved" : "Verification failed: defect still present", invalidate: inv });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} />;
  const i = q.data;
  const manage = session.can("incident:manage");
  return (
    <div className="space-y-4">
      {dialog}
      <div className="flex flex-wrap items-center gap-2"><Badge status={i.severity} label={i.severity} /><Badge status={i.status} /><span className="text-xs text-ink-500">{i.category} · detected {dateTime(i.detectedAt)} · assigned {i.assignee?.name ?? "—"}</span></div>
      <p className="text-sm text-ink-700">{i.description}</p>
      <Card title="Affected entities (sandbox)"><div className="flex flex-wrap gap-1.5">{i.affectedEntities.map((e: any) => <span key={e.id} className="rounded bg-slate-100 px-2 py-0.5 text-xs"><b>{e.type}</b> {e.label}</span>)}</div></Card>
      <Card title={<span className="flex items-center gap-1.5"><Search className="h-4 w-4" />Live inspection</span>} actions={<Button size="sm" variant="ghost" onClick={() => inspect.refetch()}>Re-run</Button>}>
        {inspect.isLoading ? <Spinner /> : inspect.data && (
          <>
            <p className={`mb-2 flex items-center gap-1.5 text-sm font-medium ${inspect.data.healthy ? "text-emerald-700" : "text-red-700"}`}>{inspect.data.healthy ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}{inspect.data.healthy ? "Healthy — defect not present" : "Defect present"}</p>
            <KeyValue items={[["Root cause", inspect.data.rootCause]]} />
            <details className="mt-2"><summary className="cursor-pointer text-xs text-brand-600">Evidence / findings</summary><pre className="mt-1 max-h-64 overflow-auto rounded bg-slate-50 p-2 text-[11px]">{JSON.stringify(inspect.data.findings, null, 2)}</pre></details>
          </>
        )}
      </Card>
      {i.correctiveAction && <Card title="Corrective action"><p className="text-sm">{i.correctiveAction}</p></Card>}
      {manage && i.status !== "RESOLVED" && (
        <div className="flex flex-wrap gap-2">
          <Button disabled={inspect.data?.healthy} loading={correct.isPending} onClick={async () => { if (await confirm("Apply the authorized correction? It runs in a transaction, only touches sandbox records, and is fully audited.")) correct.mutate(); }}><Wrench className="h-4 w-4" />Apply correction</Button>
          <Button variant="secondary" loading={verify.isPending} onClick={() => verify.mutate()}><ShieldCheck className="h-4 w-4" />Verify resolution</Button>
        </div>
      )}
      <Card title="Investigation timeline">
        <ol className="space-y-2 border-l-2 border-slate-200 pl-4 text-sm">
          {i.events.map((e: any) => <li key={e.id}><span className="text-xs text-ink-500">{dateTime(e.createdAt)}</span> <Badge status={e.kind === "VERIFIED" ? "RESOLVED" : e.kind === "CORRECTED" ? "IN_PROGRESS" : e.kind === "DETECTED" ? "OPEN" : "DRAFT"} label={e.kind} /><p className="mt-0.5">{e.message}</p></li>)}
        </ol>
        {manage && <div className="mt-3 flex gap-2"><div className="flex-1"><Input label="Add investigation note" value={note} onChange={(e) => setNote(e.target.value)} /></div><Button className="self-end" disabled={note.length < 3} loading={addNote.isPending} onClick={() => addNote.mutate()}>Add</Button></div>}
      </Card>
      <Card title="Audit history"><ul className="space-y-1 text-xs">{i.auditTrail.map((a: any) => <li key={a.id} className="flex justify-between"><span>{humanize(a.action)}</span><span className="text-ink-500">{dateTime(a.createdAt)}</span></li>)}</ul></Card>
    </div>
  );
}

function Page() {
  const router = useRouter();
  const id = useSearchParams().get("id");
  const [sim, setSim] = useState(false);
  const [scenario, setScenario] = useState("STOCK_MISMATCH");
  const simulate = useAction(() => api.post("/incidents/simulate", { scenario }), { success: (r: any) => `${r.data.code} reproduced in sandbox`, invalidate: ["incidents"], onSuccess: (r: any) => { setSim(false); router.push(`/incidents/?id=${r.data.id}`); } });
  return (
    <>
      <PageHeader title="Incident management" subtitle="Reproduce → inspect → correct → verify. Simulations run only in the isolated SIM warehouse / SIM-WC work center — real records are never corrupted." actions={session.can("incident:manage") && <Button onClick={() => setSim(true)}><FlaskConical className="h-4 w-4" />Simulate incident</Button>} />
      <DataTable queryKey="incidents" path="/incidents" statuses={["OPEN", "INVESTIGATING", "RESOLVED"]} defaultSort={{ key: "detectedAt", order: "desc" }} searchPlaceholder="Search incident…" onRowClick={(r: any) => router.push(`/incidents/?id=${r.id}`)} columns={[
        { key: "code", header: "Incident", render: (r: any) => <span className="font-mono text-xs">{r.code}</span> }, { key: "title", header: "Title", render: (r: any) => <span className="font-medium text-ink-900">{r.title}</span> },
        { key: "scenario", header: "Scenario", render: (r: any) => humanize(r.scenario) }, { key: "severity", header: "Severity", sortable: true, render: (r: any) => <Badge status={r.severity} label={r.severity} /> },
        { key: "status", header: "Status", render: (r: any) => <Badge status={r.status} /> }, { key: "detectedAt", header: "Detected", sortable: true, render: (r: any) => dateTime(r.detectedAt) },
      ]} />
      <Modal open={!!id} onClose={() => router.push("/incidents/")} title="Incident investigation" wide>{id && <Detail id={id} />}</Modal>
      <Modal open={sim} onClose={() => setSim(false)} title="Simulate incident (sandbox)">
        <Select label="Scenario" value={scenario} onChange={(e) => setScenario(e.target.value)} options={Object.keys(SCENARIOS).map((k) => ({ value: k, label: humanize(k) }))} />
        <p className="mt-2 text-sm text-ink-500">{SCENARIOS[scenario]}</p>
        <div className="mt-4 flex justify-end"><Button loading={simulate.isPending} onClick={() => simulate.mutate()}>Reproduce</Button></div>
      </Modal>
    </>
  );
}
export default function IncidentsPage() { return <Suspense fallback={<Spinner />}><Page /></Suspense>; }
