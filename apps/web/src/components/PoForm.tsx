"use client";
import { useState } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Plus, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { inr } from "@/lib/format";
import { opt, useItems, useSuppliers, useWarehouses } from "@/lib/lookups";
import { Button, Input, Select } from "./ui";

const schema = z.object({
  supplierId: z.string().min(1, "Select a supplier"),
  warehouseId: z.string().min(1, "Select a warehouse"),
  expectedDate: z.string().min(1, "Required"),
  lines: z.array(z.object({ itemId: z.string().min(1, "Select item"), qty: z.coerce.number().positive("> 0"), unitPrice: z.coerce.number().nonnegative(">= 0") })).min(1),
}).refine((v) => new Set(v.lines.map((l) => l.itemId)).size === v.lines.length, { message: "Each item may appear only once", path: ["lines"] });
export type PoValues = z.output<typeof schema>;

export function PoForm({ onDone }: { onDone: () => void }) {
  const [defaultExpected] = useState(() => new Date(Date.now() + 10 * 864e5).toISOString().slice(0, 10));
  const suppliers = useSuppliers();
  const warehouses = useWarehouses();
  const items = useItems();
  const { register, control, handleSubmit, setValue, formState: { errors } } = useForm<z.input<typeof schema>, unknown, PoValues>({ resolver: zodResolver(schema), defaultValues: { lines: [{ itemId: "", qty: 1, unitPrice: 0 }], expectedDate: defaultExpected } });
  const { fields, append, remove } = useFieldArray({ control, name: "lines" });
  const lines = useWatch({ control, name: "lines" }) ?? [];
  const total = lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unitPrice) || 0), 0);
  const create = useAction((v: PoValues) => api.post("/procurement/purchase-orders", { ...v, expectedDate: new Date(v.expectedDate).toISOString() }), { success: (r: any) => `Draft ${r.data.number} created`, invalidate: ["purchase-orders"], onSuccess: onDone });
  return (
    <form onSubmit={handleSubmit((v) => create.mutate(v))} className="space-y-4" noValidate>
      <div className="grid gap-3 sm:grid-cols-3">
        <Select label="Supplier" placeholder="Select…" options={opt(suppliers.data?.filter((s) => s.status !== "SUSPENDED"), (s) => `${s.code} · ${s.name}`)} {...register("supplierId")} error={errors.supplierId?.message} />
        <Select label="Deliver to" placeholder="Select…" options={opt(warehouses.data?.filter((w) => !w.isSandbox), (w) => `${w.code} · ${w.name}`)} {...register("warehouseId")} error={errors.warehouseId?.message} />
        <Input label="Expected delivery" type="date" {...register("expectedDate")} error={errors.expectedDate?.message} />
      </div>
      <div className="space-y-2">
        <p className="text-sm font-medium text-ink-700">Lines</p>
        {fields.map((f, i) => (
          <div key={f.id} className="grid grid-cols-12 items-end gap-2">
            <div className="col-span-6"><Select label={`Item ${i + 1}`} placeholder="Select…" options={opt(items.data?.filter((x) => x.type !== "FINISHED"), (x) => `${x.sku} · ${x.name}`)} {...register(`lines.${i}.itemId`, { onChange: (e) => { const it = items.data?.find((x) => x.id === e.target.value); if (it) setValue(`lines.${i}.unitPrice`, Number(it.standardCost)); } })} error={errors.lines?.[i]?.itemId?.message} /></div>
            <div className="col-span-2"><Input label="Qty" type="number" step="any" {...register(`lines.${i}.qty`)} error={errors.lines?.[i]?.qty?.message} /></div>
            <div className="col-span-3"><Input label="Unit price (₹)" type="number" step="any" {...register(`lines.${i}.unitPrice`)} error={errors.lines?.[i]?.unitPrice?.message} /></div>
            <div className="col-span-1 pb-1"><Button type="button" variant="ghost" aria-label={`Remove line ${i + 1}`} disabled={fields.length === 1} onClick={() => remove(i)}><Trash2 className="h-4 w-4" /></Button></div>
          </div>
        ))}
        {errors.lines?.root?.message && <p className="text-xs text-red-600">{errors.lines.root.message}</p>}
        {typeof errors.lines?.message === "string" && <p className="text-xs text-red-600">{errors.lines.message}</p>}
        <Button type="button" variant="secondary" size="sm" onClick={() => append({ itemId: "", qty: 1, unitPrice: 0 })}><Plus className="h-3 w-3" />Add line</Button>
      </div>
      <div className="flex items-center justify-between border-t pt-3">
        <p className="text-sm text-ink-700">Estimated total <span className="font-semibold tabular-nums">{inr(total, 2)}</span> <span className="text-xs text-ink-500">(recomputed by the server)</span></p>
        <Button type="submit" loading={create.isPending}>Create draft PO</Button>
      </div>
    </form>
  );
}
