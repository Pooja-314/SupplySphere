"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Plus } from "lucide-react";
import { api, session } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { pct } from "@/lib/format";
import { Badge, Button, Input, Modal, PageHeader, Select } from "@/components/ui";
import { DataTable } from "@/components/DataTable";

const supplierSchema = z.object({
  code: z.string().regex(/^[A-Z0-9-]{3,20}$/, "3-20 chars: A-Z, 0-9, -"),
  name: z.string().min(2), category: z.string().min(2), contactName: z.string().min(2), email: z.string().email(), phone: z.string().min(6),
  address: z.string().min(3), paymentTerms: z.string().min(2), leadTimeDays: z.coerce.number().int().min(0).max(365),
});

function ScoreBar({ v }: { v: number }) {
  const n = Number(v);
  return <div className="flex items-center gap-2"><div className="h-1.5 w-20 rounded bg-slate-100"><div className={`h-1.5 rounded ${n >= 80 ? "bg-emerald-500" : n >= 60 ? "bg-amber-500" : "bg-red-500"}`} style={{ width: `${n}%` }} /></div><span className="tabular-nums text-xs">{pct(n)}</span></div>;
}

export default function SuppliersPage() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { register, handleSubmit, reset, formState: { errors } } = useForm<z.input<typeof supplierSchema>, unknown, z.output<typeof supplierSchema>>({ resolver: zodResolver(supplierSchema), defaultValues: { paymentTerms: "NET30", leadTimeDays: 7 } });
  const create = useAction((v: z.infer<typeof supplierSchema>) => api.post("/suppliers", v), { success: "Supplier registered", invalidate: ["suppliers"], onSuccess: () => { setOpen(false); reset(); } });
  return (
    <>
      <PageHeader title="Supplier directory" subtitle="Registration, status, terms and live performance scoring" actions={session.can("supplier:write") && <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" />Register supplier</Button>} />
      <DataTable queryKey="suppliers" path="/suppliers" statuses={["ACTIVE", "ON_PROBATION", "SUSPENDED"]} defaultSort={{ key: "name", order: "asc" }} onRowClick={(r: any) => router.push(`/suppliers/detail/?id=${r.id}`)} columns={[
        { key: "code", header: "Code", sortable: true }, { key: "name", header: "Supplier", sortable: true, render: (r: any) => <span className="font-medium text-ink-900">{r.name}</span> },
        { key: "category", header: "Category" }, { key: "status", header: "Status", render: (r: any) => <Badge status={r.status} /> },
        { key: "paymentTerms", header: "Terms" }, { key: "leadTimeDays", header: "Lead time", sortable: true, render: (r: any) => `${r.leadTimeDays} d` },
        { key: "performanceScore", header: "Performance", sortable: true, render: (r: any) => <ScoreBar v={r.performanceScore} /> },
      ]} />
      <Modal open={open} onClose={() => setOpen(false)} title="Register supplier" wide>
        <form onSubmit={handleSubmit((v) => create.mutate(v))} className="grid gap-3 sm:grid-cols-2" noValidate>
          <Input label="Supplier code" placeholder="SUP-013" {...register("code")} error={errors.code?.message} />
          <Input label="Legal name" {...register("name")} error={errors.name?.message} />
          <Input label="Category" placeholder="Metals" {...register("category")} error={errors.category?.message} />
          <Input label="Contact person" {...register("contactName")} error={errors.contactName?.message} />
          <Input label="Email" type="email" {...register("email")} error={errors.email?.message} />
          <Input label="Phone" {...register("phone")} error={errors.phone?.message} />
          <Input label="Address" {...register("address")} error={errors.address?.message} />
          <Select label="Payment terms" options={["ADVANCE", "NET15", "NET30", "NET45", "NET60"].map((v) => ({ value: v, label: v }))} {...register("paymentTerms")} />
          <Input label="Lead time (days)" type="number" {...register("leadTimeDays")} error={errors.leadTimeDays?.message} />
          <div className="flex items-end justify-end gap-2 sm:col-span-2"><Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" loading={create.isPending}>Register</Button></div>
        </form>
      </Modal>
    </>
  );
}
