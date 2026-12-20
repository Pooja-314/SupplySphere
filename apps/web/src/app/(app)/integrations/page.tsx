"use client";
import { useEffect, useRef, useState } from "react";
import { Camera, Download, FlaskConical, ScanLine, Upload } from "lucide-react";
import { api, ApiError, request } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { dateTime } from "@/lib/format";
import { opt, useItems, useSuppliers } from "@/lib/lookups";
import { Badge, Button, Card, Input, PageHeader, Select, Tabs, useToast } from "@/components/ui";
import { DataTable, SimpleTable } from "@/components/DataTable";
import { QR } from "@/components/QR";

const SAMPLE = "sku,name,type,unitCode,standardCost,reorderPoint,safetyStock,leadTimeDays\nRM-HOSE-12,Braided hose 12mm,RAW,M,64,200,50,7\nRM-HOSE-12,Duplicate row,RAW,M,64,200,50,7\nbad sku,Invalid row,RAW,PCS,abc,1,0,1";

function SandboxNote({ children }: { children: React.ReactNode }) {
  return <p className="mb-3 flex items-center gap-1.5 rounded bg-violet-50 px-3 py-2 text-xs text-violet-800"><FlaskConical className="h-3.5 w-3.5" /><b>SANDBOX</b> — {children}</p>;
}

function SupplierApi() {
  const s = useSuppliers(); const i = useItems("RAW");
  const [f, setF] = useState({ supplierId: "", itemId: "", qty: "100", simulate: "ok" });
  const quote = useAction(() => api.post("/integrations/supplier-quote", { ...f, qty: Number(f.qty) }), { success: (r: any) => `Quote received after ${r.data.attempts} attempt(s)` });
  return (
    <Card title="Mock supplier API · request for quotation">
      <SandboxNote>calls the built-in mock supplier endpoint over HTTP with a 1.5 s timeout and up to 3 retries on transient (5xx/timeout) failures. No real supplier is contacted.</SandboxNote>
      <div className="grid gap-3 sm:grid-cols-4">
        <Select label="Supplier" placeholder="Select…" value={f.supplierId} onChange={(e) => setF({ ...f, supplierId: e.target.value })} options={opt(s.data, (x) => x.name)} />
        <Select label="Item" placeholder="Select…" value={f.itemId} onChange={(e) => setF({ ...f, itemId: e.target.value })} options={opt(i.data, (x) => x.sku)} />
        <Input label="Quantity" type="number" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} />
        <Select label="Simulate" value={f.simulate} onChange={(e) => setF({ ...f, simulate: e.target.value })} options={[{ value: "ok", label: "Normal response" }, { value: "error", label: "Supplier 503 (retries → 502)" }, { value: "timeout", label: "Timeout (retries → 502)" }]} />
      </div>
      <Button className="mt-3" disabled={!f.supplierId || !f.itemId} loading={quote.isPending} onClick={() => quote.mutate()}>Request quote</Button>
      {quote.data && <pre className="mt-3 overflow-x-auto rounded bg-slate-900 p-3 text-xs text-slate-100">{JSON.stringify((quote.data as any).data, null, 2)}</pre>}
      {quote.error && <p className="mt-3 text-sm text-red-600">{(quote.error as Error).message}</p>}
    </Card>
  );
}

function Scanner() {
  const [code, setCode] = useState("");
  const [result, setResult] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [camera, setCamera] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const lookup = async (c: string) => {
    setErr(null); setResult(null);
    try { setResult((await api.get<{ data: any }>(`/integrations/scan/${encodeURIComponent(c.trim())}`)).data); } catch (e) { setErr((e as ApiError).message); }
  };
  useEffect(() => {
    if (!camera) return;
    const Detector = (window as any).BarcodeDetector;
    let stream: MediaStream | null = null; let stop = false;
    const detector = new Detector({ formats: ["qr_code", "code_128", "ean_13"] });
    navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } }).then(async (s) => {
      stream = s; if (video.current) { video.current.srcObject = s; await video.current.play(); }
      const tick = async () => {
        if (stop || !video.current) return;
        const found = await detector.detect(video.current).catch(() => []);
        if (found[0]) { setCode(found[0].rawValue); lookup(found[0].rawValue); setCamera(false); return; }
        requestAnimationFrame(tick);
      };
      tick();
    }).catch(() => { setErr("Camera permission denied."); setCamera(false); });
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, [camera]);
  return (
    <Card title="Barcode / QR scanning">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[240px] flex-1"><Input label="Scan or type a batch code, SKU, bin or PO number" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === "Enter" && code && lookup(code)} /></div>
        <Button disabled={!code} onClick={() => lookup(code)}><ScanLine className="h-4 w-4" />Resolve</Button>
        <Button variant="secondary" onClick={() => { if (!camera && !(window as any).BarcodeDetector) { setErr("This browser has no BarcodeDetector API — type or paste the code instead."); return; } setCamera((c) => !c); }}><Camera className="h-4 w-4" />{camera ? "Stop camera" : "Use camera"}</Button>
      </div>
      {camera && <video ref={video} className="mt-3 w-full max-w-sm rounded" muted playsInline />}
      {err && <p className="mt-3 text-sm text-red-600">{err}</p>}
      {result && (
        <div className="mt-4 flex gap-4">
          <QR value={code.trim()} />
          <div className="text-sm"><Badge status="APPROVED" label={result.type} /><pre className="mt-2 max-h-48 overflow-auto rounded bg-slate-50 p-2 text-xs">{JSON.stringify(result.record, null, 2)}</pre></div>
        </div>
      )}
    </Card>
  );
}

function CsvImport() {
  const [csv, setCsv] = useState(SAMPLE);
  const run = useAction((dryRun: boolean) => api.post("/integrations/import/items", { csv, dryRun }), { success: (r: any) => r.data.dryRun ? `Validated: ${r.data.validRows} valid, ${r.data.invalidRows} invalid` : `Imported ${r.data.imported} item(s)`, invalidate: ["item-options", "events"] });
  const report = (run.data as any)?.data;
  return (
    <Card title="CSV import · items">
      <label className="mb-2 inline-flex cursor-pointer items-center gap-1.5 text-sm text-brand-600"><Upload className="h-4 w-4" />Load .csv file<input type="file" accept=".csv,text/csv" className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setCsv(await f.text()); }} /></label>
      <textarea aria-label="CSV content" value={csv} onChange={(e) => setCsv(e.target.value)} rows={6} className="w-full rounded-md border border-ink-300 p-2 font-mono text-xs" />
      <div className="mt-2 flex gap-2"><Button variant="secondary" loading={run.isPending && run.variables === true} onClick={() => run.mutate(true)}>Validate (dry run)</Button><Button loading={run.isPending && run.variables === false} onClick={() => run.mutate(false)}>Import valid rows</Button></div>
      {report && (
        <div className="mt-3">
          <p className="text-sm">Rows {report.totalRows} · valid <b>{report.validRows}</b> · invalid <b className="text-red-600">{report.invalidRows}</b> · file hash <span className="font-mono text-xs">{report.fileHash.slice(0, 12)}</span></p>
          <SimpleTable rows={report.errors} empty="No validation errors." columns={[{ key: "row", header: "Row" }, { key: "sku", header: "SKU" }, { key: "errors", header: "Errors", render: (r: any) => <span className="whitespace-normal text-red-700">{r.errors.join("; ")}</span> }]} />
        </div>
      )}
    </Card>
  );
}

function CsvExport() {
  const toast = useToast();
  const dl = async (entity: string) => {
    try {
      const res = await request<Response>(`/integrations/export/${entity}`, { raw: true });
      const url = URL.createObjectURL(await res.blob());
      Object.assign(document.createElement("a"), { href: url, download: `${entity}.csv` }).click();
      URL.revokeObjectURL(url);
    } catch (e) { toast("error", (e as Error).message); }
  };
  return (
    <Card title="CSV export">
      <div className="flex flex-wrap gap-2">{["items", "stock", "purchase-orders"].map((e) => <Button key={e} variant="secondary" onClick={() => dl(e)}><Download className="h-4 w-4" />{e}.csv</Button>)}</div>
      <p className="mt-2 text-xs text-ink-500">Cells starting with = + - @ are prefixed to prevent spreadsheet formula injection.</p>
    </Card>
  );
}

export default function IntegrationsPage() {
  const [tab, setTab] = useState("supplier");
  return (
    <>
      <PageHeader title="Integration center" subtitle="Sandbox supplier API, shipping sandbox, signed webhooks, barcode/QR, CSV import & export" />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: "supplier", label: "Supplier API" }, { value: "events", label: "Webhook events" }, { value: "scan", label: "Barcode / QR" }, { value: "csv", label: "CSV import / export" }]} />
      {tab === "supplier" && <SupplierApi />}
      {tab === "events" && (
        <>
          <SandboxNote>suppliers POST signed ASNs to <code>/api/v1/integrations/webhooks/supplier-asn</code> (HMAC-SHA256 <code>X-Signature</code>). Re-deliveries of the same eventId are acknowledged without reprocessing; processing runs in the PostgreSQL job queue with retries. Shipping uses the SandboxShip adapter (deterministic tracking numbers).</SandboxNote>
          <DataTable queryKey="events" path="/integrations/events" statuses={["RECEIVED", "PROCESSED", "FAILED", "PARTIAL"]} hideSearch columns={[
            { key: "source", header: "Source" }, { key: "externalId", header: "External ID", render: (e: any) => <span className="font-mono text-xs">{e.externalId.slice(0, 24)}</span> }, { key: "type", header: "Type" },
            { key: "status", header: "Status", render: (e: any) => <Badge status={e.status} /> }, { key: "attempts", header: "Attempts" }, { key: "error", header: "Error", render: (e: any) => e.error ?? "—" },
            { key: "createdAt", header: "Received", sortable: true, render: (e: any) => dateTime(e.createdAt) },
          ]} />
        </>
      )}
      {tab === "scan" && <Scanner />}
      {tab === "csv" && <div className="grid gap-4 lg:grid-cols-3"><div className="lg:col-span-2"><CsvImport /></div><CsvExport /></div>}
    </>
  );
}
