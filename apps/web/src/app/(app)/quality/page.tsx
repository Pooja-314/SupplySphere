"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, session } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { dateTime } from "@/lib/format";
import { Badge, Button, Input, Modal, PageHeader, Select, Tabs } from "@/components/ui";
import { DataTable } from "@/components/DataTable";

function RecordResult({ insp, onDone }: { insp: any; onDone: () => void }) {
  const checklists = useQuery({ queryKey: ["checklists"], queryFn: () => api.get<{ data: Record<string, { checkName: string; criteria: string }[]> }>("/quality/checklists").then((r) => r.data) });
  const checks = checklists.data?.[insp.type] ?? [];
  const [res, setRes] = useState<Record<string, { measured: string; passed: boolean }>>({});
  const [meta, setMeta] = useState({ sampleSize: String(insp.sampleSize || 5), defectsFound: "0", defectClass: "NONE", notes: "" });
  const results = checks.map((c) => ({ ...c, measured: res[c.checkName]?.measured || "Conforms", passed: res[c.checkName]?.passed ?? true }));
  const willFail = results.some((r) => !r.passed) || ["MAJOR", "CRITICAL"].includes(meta.defectClass);
  const save = useAction(() => api.post(`/quality/inspections/${insp.id}/result`, { ...meta, sampleSize: Number(meta.sampleSize), defectsFound: Number(meta.defectsFound), results }), { success: (r: any) => r.data.status === "FAILED" ? "Inspection FAILED — batch placed on quality hold" : "Inspection PASSED — batch released", invalidate: ["inspections", "holds", "batches", "dashboard"], onSuccess: onDone });
  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-700">{insp.type} inspection for batch <span className="font-mono">{insp.batch.code}</span> ({insp.batch.item.sku})</p>
      <table className="w-full text-sm">
        <thead className="text-left text-xs uppercase text-ink-500"><tr><th>Check</th><th>Acceptance criteria</th><th>Measured</th><th>Pass</th></tr></thead>
        <tbody>{checks.map((c) => (
          <tr key={c.checkName} className="border-t">
            <td className="py-1.5 pr-2 font-medium">{c.checkName}</td><td className="pr-2 text-xs text-ink-500">{c.criteria}</td>
            <td className="pr-2"><input aria-label={`Measured ${c.checkName}`} className="w-40 rounded border border-ink-300 px-2 py-1" value={res[c.checkName]?.measured ?? "Conforms"} onChange={(e) => setRes({ ...res, [c.checkName]: { passed: res[c.checkName]?.passed ?? true, measured: e.target.value } })} /></td>
            <td><input aria-label={`Pass ${c.checkName}`} type="checkbox" checked={res[c.checkName]?.passed ?? true} onChange={(e) => setRes({ ...res, [c.checkName]: { measured: res[c.checkName]?.measured ?? "Conforms", passed: e.target.checked } })} /></td>
          </tr>
        ))}</tbody>
      </table>
      <div className="grid grid-cols-3 gap-3">
        <Input label="Sample size" type="number" value={meta.sampleSize} onChange={(e) => setMeta({ ...meta, sampleSize: e.target.value })} />
        <Input label="Defects found" type="number" value={meta.defectsFound} onChange={(e) => setMeta({ ...meta, defectsFound: e.target.value })} error={Number(meta.defectsFound) > Number(meta.sampleSize) ? "Exceeds sample" : undefined} />
        <Select label="Defect class" value={meta.defectClass} onChange={(e) => setMeta({ ...meta, defectClass: e.target.value })} options={["NONE", "MINOR", "MAJOR", "CRITICAL"].map((v) => ({ value: v, label: v }))} />
      </div>
      <Input label="Notes" value={meta.notes} onChange={(e) => setMeta({ ...meta, notes: e.target.value })} />
      <div className="flex items-center justify-between"><span className="text-sm">Outcome: {willFail ? <Badge status="FAILED" label="FAIL → hold" /> : <Badge status="PASSED" label="PASS → release" />}</span><Button disabled={Number(meta.defectsFound) > Number(meta.sampleSize)} loading={save.isPending} onClick={() => save.mutate()}>Record result</Button></div>
    </div>
  );
}

export default function QualityPage() {
  const [tab, setTab] = useState("inspections");
  const [insp, setInsp] = useState<any>(null);
  const [hold, setHold] = useState<any>(null);
  const [action, setAction] = useState({ action: "RELEASE", note: "" });
  const resolve = useAction(() => api.post(`/quality/holds/${hold.id}/resolve`, action), { success: (r: any) => `Hold ${r.data.status.toLowerCase()}`, invalidate: ["holds", "batches", "inspections", "dashboard"], onSuccess: () => setHold(null) });
  return (
    <>
      <PageHeader title="Quality inspections" subtitle="Incoming, in-process and final inspection · failed inspections place batches on hold · held batches cannot be dispatched" />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: "inspections", label: "Inspections" }, { value: "holds", label: "Quality holds" }]} />
      {tab === "inspections" ? (
        <DataTable queryKey="inspections" path="/quality/inspections" statuses={["PENDING", "PASSED", "FAILED"]} searchPlaceholder="Search inspection or batch…" columns={[
          { key: "number", header: "Inspection", render: (r: any) => <span className="font-mono text-xs">{r.number}</span> }, { key: "type", header: "Type", render: (r: any) => <Badge status="RELEASED_WO" label={r.type.replace("_", "-")} /> },
          { key: "batch", header: "Batch", render: (r: any) => <span className="font-mono text-xs">{r.batch.code}</span> }, { key: "item", header: "Item", render: (r: any) => r.batch.item.sku },
          { key: "status", header: "Result", render: (r: any) => <Badge status={r.status} /> }, { key: "defectClass", header: "Defects", render: (r: any) => r.status === "PENDING" ? "—" : `${r.defectsFound}/${r.sampleSize} · ${r.defectClass}` },
          { key: "createdAt", header: "Created", sortable: true, render: (r: any) => dateTime(r.createdAt) },
          { key: "act", header: "", render: (r: any) => r.status === "PENDING" && session.can("quality:write") ? <Button size="sm" onClick={() => setInsp(r)}>Inspect</Button> : null },
        ]} />
      ) : (
        <DataTable queryKey="holds" path="/quality/holds" statuses={["ACTIVE", "REWORK", "RELEASED", "SCRAPPED"]} columns={[
          { key: "batch", header: "Batch", render: (r: any) => <span className="font-mono text-xs">{r.batch.code}</span> }, { key: "item", header: "Item", render: (r: any) => `${r.batch.item.sku} · ${r.batch.item.name}` },
          { key: "reason", header: "Reason" }, { key: "status", header: "Status", render: (r: any) => <Badge status={r.status} /> }, { key: "createdAt", header: "Placed", sortable: true, render: (r: any) => dateTime(r.createdAt) },
          { key: "act", header: "", render: (r: any) => ["ACTIVE", "REWORK"].includes(r.status) && session.can("quality:release") ? <Button size="sm" variant="secondary" onClick={() => { setHold(r); setAction({ action: "RELEASE", note: "" }); }}>Disposition</Button> : null },
        ]} />
      )}
      <Modal open={!!insp} onClose={() => setInsp(null)} title="Record inspection result" wide>{insp && <RecordResult insp={insp} onDone={() => setInsp(null)} />}</Modal>
      <Modal open={!!hold} onClose={() => setHold(null)} title="Hold disposition (quality:release required)">
        <div className="space-y-3">
          <Select label="Decision" value={action.action} onChange={(e) => setAction({ ...action, action: e.target.value })} options={[{ value: "RELEASE", label: "Release (use as is)" }, { value: "REWORK", label: "Rework (opens re-inspection)" }, { value: "SCRAP", label: "Scrap (writes off stock via ledger)" }]} />
          <Input label="Justification (audited)" value={action.note} onChange={(e) => setAction({ ...action, note: e.target.value })} />
          <div className="flex justify-end"><Button variant={action.action === "SCRAP" ? "danger" : "primary"} disabled={action.note.length < 5} loading={resolve.isPending} onClick={() => resolve.mutate()}>Confirm</Button></div>
        </div>
      </Modal>
    </>
  );
}
