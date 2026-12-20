"use client";
import { useState } from "react";
import { dateTime, humanize } from "@/lib/format";
import { Modal, PageHeader } from "@/components/ui";
import { DataTable } from "@/components/DataTable";

const ENTITIES = ["PurchaseOrder", "GoodsReceipt", "StockAdjustment", "StockLedger", "StockTransfer", "WorkOrder", "BomVersion", "QualityInspection", "QualityHold", "Dispatch", "Incident", "Supplier", "User", "Job"];

export default function AuditPage() {
  const [entity, setEntity] = useState("");
  const [sel, setSel] = useState<any>(null);
  return (
    <>
      <PageHeader title="Audit history" subtitle="Every state-changing action with actor, request ID and before/after snapshots" />
      <DataTable queryKey="audit" path="/audit-logs" extraParams={{ entity: entity || undefined }} defaultSort={{ key: "id", order: "desc" }} searchPlaceholder="Search action (e.g. APPROVE)…" onRowClick={setSel} filters={
        <label><span className="sr-only">Entity</span><select value={entity} onChange={(e) => setEntity(e.target.value)} className="rounded-md border border-ink-300 bg-white px-3 py-2 text-sm"><option value="">All entities</option>{ENTITIES.map((e) => <option key={e}>{e}</option>)}</select></label>
      } columns={[
        { key: "createdAt", header: "When", render: (r: any) => dateTime(r.createdAt) }, { key: "action", header: "Action", render: (r: any) => <span className="font-medium">{humanize(r.action)}</span> },
        { key: "entity", header: "Entity" }, { key: "entityId", header: "Record", render: (r: any) => <span className="font-mono text-xs">{String(r.entityId).slice(0, 14)}</span> },
        { key: "user", header: "User", render: (r: any) => r.user?.name ?? "system" }, { key: "requestId", header: "Request ID", render: (r: any) => <span className="font-mono text-[11px] text-ink-500">{r.requestId?.slice(0, 8) ?? "—"}</span> },
      ]} />
      <Modal open={!!sel} onClose={() => setSel(null)} title={sel ? `${humanize(sel.action)} · ${sel.entity}` : ""} wide>
        {sel && <div className="grid gap-3 md:grid-cols-2">{(["before", "after"] as const).map((k) => <div key={k}><p className="mb-1 text-xs font-semibold uppercase text-ink-500">{k}</p><pre className="max-h-96 overflow-auto rounded bg-slate-50 p-2 text-[11px]">{JSON.stringify(sel[k], null, 2) ?? "—"}</pre></div>)}</div>}
      </Modal>
    </>
  );
}
