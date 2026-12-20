"use client";
import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, FileText } from "lucide-react";
import { api, session } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { date, inr, pct } from "@/lib/format";
import { Badge, Button, Card, ErrorState, Input, KeyValue, Modal, PageHeader, Select, Spinner, Stat } from "@/components/ui";
import { SimpleTable } from "@/components/DataTable";

function Detail() {
  const id = useSearchParams().get("id") ?? "";
  const q = useQuery({ queryKey: ["supplier", id], queryFn: () => api.get<{ data: any }>(`/suppliers/${id}`).then((r) => r.data), enabled: !!id });
  const [doc, setDoc] = useState(false);
  const [form, setForm] = useState({ name: "", docType: "CERTIFICATE", expiresAt: "" });
  const status = useAction((s: string) => api.patch(`/suppliers/${id}`, { status: s }), { success: "Supplier status updated", invalidate: ["supplier", "suppliers"] });
  const addDoc = useAction(() => api.post(`/suppliers/${id}/documents`, { ...form, expiresAt: form.expiresAt || undefined }), { success: "Document added", invalidate: ["supplier"], onSuccess: () => setDoc(false) });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} />;
  const s = q.data;
  const canWrite = session.can("supplier:write");
  return (
    <>
      <Link href="/suppliers/" className="mb-3 inline-flex items-center gap-1 text-sm text-brand-600 hover:underline"><ArrowLeft className="h-4 w-4" />Suppliers</Link>
      <PageHeader title={s.name} subtitle={`${s.code} · ${s.category}`} actions={<>
        <Badge status={s.status} />
        {canWrite && <Select label="Change status" aria-label="Change status" value={s.status} onChange={(e) => status.mutate(e.target.value)} options={["ACTIVE", "ON_PROBATION", "SUSPENDED"].map((v) => ({ value: v, label: v.replace("_", " ") }))} />}
      </>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Performance score" value={pct(s.performance.performanceScore || Number(s.performanceScore))} />
        <Stat label="On-time delivery" value={pct(s.performance.deliveryReliability)} hint={`${s.performance.onTimeReceipts}/${s.performance.receipts} receipts`} />
        <Stat label="Quality acceptance" value={pct(s.performance.qualityRating)} hint={`${s.performance.rejectedQty} rejected of ${s.performance.receivedQty}`} />
        <Stat label="PO acknowledgement" value={pct(s.performance.acknowledgementRate)} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card title="Profile" className="lg:col-span-2">
          <KeyValue items={[["Contact", s.contactName], ["Email", s.email], ["Phone", s.phone], ["Address", s.address], ["Payment terms", s.paymentTerms], ["Quoted lead time", `${s.leadTimeDays} days`]]} />
        </Card>
        <Card title="Documents" actions={canWrite && <Button size="sm" variant="secondary" onClick={() => setDoc(true)}>Add</Button>}>
          {!s.documents.length ? <p className="text-sm text-ink-500">No documents on file.</p> : (
            <ul className="space-y-2">{s.documents.map((d: any) => (
              <li key={d.id} className="flex items-start gap-2 text-sm"><FileText className="mt-0.5 h-4 w-4 text-ink-500" /><span><span className="block font-medium">{d.name}</span><span className="text-xs text-ink-500">{d.docType}{d.expiresAt ? ` · expires ${date(d.expiresAt)}` : ""}</span></span></li>
            ))}</ul>
          )}
        </Card>
      </div>
      <Card title="Purchase order history" className="mt-4">
        <SimpleTable rows={s.purchaseOrders} columns={[
          { key: "number", header: "PO", render: (r: any) => <Link className="text-brand-600 hover:underline" href={`/purchase-orders/?id=${r.id}`}>{r.number}</Link> },
          { key: "status", header: "Status", render: (r: any) => <Badge status={r.status} /> }, { key: "total", header: "Total", render: (r: any) => inr(r.total) },
          { key: "expectedDate", header: "Expected", render: (r: any) => date(r.expectedDate) }, { key: "createdAt", header: "Created", render: (r: any) => date(r.createdAt) },
        ]} />
      </Card>
      <Modal open={doc} onClose={() => setDoc(false)} title="Add supplier document">
        <div className="space-y-3">
          <Input label="Document name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Select label="Type" value={form.docType} onChange={(e) => setForm({ ...form, docType: e.target.value })} options={["CERTIFICATE", "CONTRACT", "INSURANCE", "TAX", "OTHER"].map((v) => ({ value: v, label: v }))} />
          <Input label="Expires on" type="date" value={form.expiresAt} onChange={(e) => setForm({ ...form, expiresAt: e.target.value })} />
          <div className="flex justify-end"><Button disabled={form.name.length < 2} loading={addDoc.isPending} onClick={() => addDoc.mutate()}>Save</Button></div>
        </div>
      </Modal>
    </>
  );
}

export default function SupplierDetailPage() {
  return <Suspense fallback={<Spinner />}><Detail /></Suspense>;
}
