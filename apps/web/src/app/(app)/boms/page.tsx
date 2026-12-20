"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, GitBranch, Plus, Trash2, XCircle } from "lucide-react";
import { api, session } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { date, inr, num } from "@/lib/format";
import { opt, useItems } from "@/lib/lookups";
import { Badge, Button, Card, Empty, Input, Modal, PageHeader, Select, Spinner, useConfirm } from "@/components/ui";
import { SimpleTable } from "@/components/DataTable";

const UNITS = ["PCS", "KG", "G", "M", "CM", "L", "ML", "BOX"].map((u) => ({ value: u, label: u }));

function Explosion({ productId }: { productId: string }) {
  const [qty, setQty] = useState(10);
  const q = useQuery({ queryKey: ["explode", productId, qty], queryFn: () => api.get<{ data: any }>(`/boms/product/${productId}/explode?qty=${qty}`).then((r) => r.data), enabled: qty > 0 });
  return (
    <Card title="BOM explosion & material cost" actions={<label className="flex items-center gap-2 text-xs">Build qty<input aria-label="Build quantity" type="number" min={1} value={qty} onChange={(e) => setQty(Number(e.target.value))} className="w-20 rounded border border-ink-300 px-2 py-1" /></label>}>
      {q.isLoading ? <Spinner /> : q.isError ? <p className="text-sm text-red-600">{(q.error as Error).message}</p> : (
        <>
          <SimpleTable rows={q.data.lines} columns={[
            { key: "level", header: "Lvl", render: (l: any) => <span style={{ paddingLeft: (l.level - 1) * 14 }}>{l.level}</span> },
            { key: "sku", header: "Component", render: (l: any) => <span style={{ paddingLeft: (l.level - 1) * 14 }}><span className="font-mono text-xs">{l.sku}</span> {l.name}</span> },
            { key: "qtyPer", header: "Qty / unit", render: (l: any) => `${num(l.qtyPer, 4)} ${l.unit}` }, { key: "totalQty", header: "Total", render: (l: any) => num(l.totalQty, 3) },
            { key: "unitCost", header: "Unit cost", render: (l: any) => inr(l.unitCost, 2) }, { key: "extendedCost", header: "Extended", render: (l: any) => inr(l.extendedCost, 2) },
          ]} />
          <p className="mt-3 text-right text-sm">Material cost for {qty}: <span className="font-semibold">{inr(q.data.materialCost, 2)}</span> · per unit {inr(q.data.materialCost / qty, 2)}</p>
        </>
      )}
    </Card>
  );
}

export default function BomPage() {
  const list = useQuery({ queryKey: ["boms"], queryFn: () => api.get<{ data: any[] }>("/boms").then((r) => r.data) });
  const items = useItems();
  const [sel, setSel] = useState<string | null>(null);
  const [rev, setRev] = useState(false);
  const [comps, setComps] = useState<{ itemId: string; qty: string; unitCode: string; scrapPct: string }[]>([]);
  const [notes, setNotes] = useState("");
  const { confirm, dialog } = useConfirm();
  const bom = useQuery({ queryKey: ["bom", sel], queryFn: () => api.get<{ data: any }>(`/boms/${sel}`).then((r) => r.data), enabled: !!sel });
  const [validation, setValidation] = useState<Record<string, any>>({});
  const validate = async (vid: string) => setValidation({ ...validation, [vid]: (await api.get<{ data: any }>(`/boms/versions/${vid}/validate`)).data });
  const activate = useAction((vid: string) => api.post(`/boms/versions/${vid}/activate`), { success: "Version activated; previous version obsoleted", invalidate: ["bom", "boms"] });
  const createRev = useAction(() => api.post(`/boms/${sel}/versions`, { notes, components: comps.map((c) => ({ itemId: c.itemId, qty: Number(c.qty), unitCode: c.unitCode, scrapPct: Number(c.scrapPct || 0) })) }), { success: "Draft revision created", invalidate: ["bom", "boms"], onSuccess: () => setRev(false) });
  const startRevision = () => {
    const active = bom.data?.versions.find((v: any) => v.status === "ACTIVE") ?? bom.data?.versions[0];
    setComps(active.components.map((c: any) => ({ itemId: c.itemId, qty: String(Number(c.qty)), unitCode: c.unitCode, scrapPct: String(Number(c.scrapPct)) })));
    setNotes(""); setRev(true);
  };
  return (
    <>
      {dialog}
      <PageHeader title="Bills of materials" subtitle="Versioned BOMs with validation (cycles, units, anomalies), revision history and multi-level explosion" />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Products">
          {list.isLoading ? <Spinner /> : (
            <ul className="divide-y">{list.data?.map((b) => (
              <li key={b.id}><button onClick={() => setSel(b.id)} className={`w-full py-2 text-left ${sel === b.id ? "text-brand-700" : ""}`}>
                <span className="flex items-center gap-1.5 text-sm font-medium"><GitBranch className="h-3.5 w-3.5" />{b.code}</span>
                <span className="block text-xs text-ink-500">{b.product.sku} · {b.product.name} · {b.versions.length} version(s) · active v{b.versions.find((v: any) => v.status === "ACTIVE")?.version ?? "–"}</span>
              </button></li>
            ))}</ul>
          )}
        </Card>
        <div className="space-y-4 lg:col-span-2">
          {!sel ? <Card><Empty message="Select a BOM to inspect versions and explosion." /></Card> : bom.isLoading ? <Spinner /> : bom.data && (
            <>
              <Card title={`${bom.data.code} · ${bom.data.product.name}`} actions={session.can("bom:write") && <Button size="sm" onClick={startRevision}><Plus className="h-3.5 w-3.5" />New revision</Button>}>
                <div className="space-y-4">
                  {bom.data.versions.map((v: any) => (
                    <div key={v.id} className="rounded-md border border-slate-200 p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">v{v.version}</span><Badge status={v.status} />
                        <span className="text-xs text-ink-500">effective {date(v.effectiveFrom)}{v.effectiveTo ? ` → ${date(v.effectiveTo)}` : ""}{v.notes ? ` · ${v.notes}` : ""}</span>
                        <div className="ml-auto flex gap-1">
                          <Button size="sm" variant="secondary" onClick={() => validate(v.id)}>Validate</Button>
                          {v.status === "DRAFT" && session.can("bom:write") && <Button size="sm" onClick={async () => { if (await confirm(`Activate v${v.version}? The current active version becomes obsolete.`)) activate.mutate(v.id); }}>Activate</Button>}
                        </div>
                      </div>
                      {validation[v.id] && (
                        <div className={`mt-2 rounded px-2 py-1.5 text-xs ${validation[v.id].valid ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800"}`}>
                          {validation[v.id].valid ? <span className="flex items-center gap-1"><CheckCircle2 className="h-3.5 w-3.5" />Valid</span> : null}
                          {validation[v.id].issues.map((i: any, k: number) => <span key={k} className="flex items-center gap-1"><XCircle className="h-3.5 w-3.5" />{i.level.toUpperCase()} {i.code}: {i.message}</span>)}
                        </div>
                      )}
                      <SimpleTable rows={v.components} columns={[{ key: "sku", header: "Component", render: (c: any) => `${c.item.sku} · ${c.item.name}` }, { key: "qty", header: "Qty", render: (c: any) => `${num(c.qty, 4)} ${c.unitCode}` }, { key: "scrapPct", header: "Scrap %", render: (c: any) => num(c.scrapPct) }]} />
                    </div>
                  ))}
                </div>
              </Card>
              <Explosion productId={bom.data.productId} />
            </>
          )}
        </div>
      </div>
      <Modal open={rev} onClose={() => setRev(false)} title="New BOM revision (draft)" wide>
        <div className="space-y-2">
          {comps.map((c, i) => (
            <div key={i} className="grid grid-cols-12 items-end gap-2">
              <div className="col-span-5"><Select label="Component" placeholder="Select…" value={c.itemId} onChange={(e) => setComps(comps.map((x, j) => j === i ? { ...x, itemId: e.target.value } : x))} options={opt(items.data, (it) => it.sku)} /></div>
              <div className="col-span-2"><Input label="Qty" type="number" step="any" value={c.qty} onChange={(e) => setComps(comps.map((x, j) => j === i ? { ...x, qty: e.target.value } : x))} /></div>
              <div className="col-span-2"><Select label="Unit" value={c.unitCode} onChange={(e) => setComps(comps.map((x, j) => j === i ? { ...x, unitCode: e.target.value } : x))} options={UNITS} /></div>
              <div className="col-span-2"><Input label="Scrap %" type="number" value={c.scrapPct} onChange={(e) => setComps(comps.map((x, j) => j === i ? { ...x, scrapPct: e.target.value } : x))} /></div>
              <div className="col-span-1 pb-1"><Button variant="ghost" aria-label="Remove component" onClick={() => setComps(comps.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button></div>
            </div>
          ))}
          <Button size="sm" variant="secondary" onClick={() => setComps([...comps, { itemId: "", qty: "1", unitCode: "PCS", scrapPct: "0" }])}><Plus className="h-3 w-3" />Add component</Button>
          <Input label="Change notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          <p className="text-xs text-ink-500">The revision is saved as DRAFT. Validate and activate it from the version list.</p>
          <div className="flex justify-end"><Button disabled={!comps.length || comps.some((c) => !c.itemId || !(Number(c.qty) > 0))} loading={createRev.isPending} onClick={() => createRev.mutate()}>Save draft</Button></div>
        </div>
      </Modal>
    </>
  );
}
