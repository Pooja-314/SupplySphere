"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { humanize, inr } from "@/lib/format";
import { useWarehouses } from "@/lib/lookups";
import { Badge, Button, Card, ErrorState, Input, Modal, PageHeader, Select, Spinner, Tabs } from "@/components/ui";
import { SimpleTable } from "@/components/DataTable";

const ROLES = ["ADMIN", "PROCUREMENT_OFFICER", "SUPPLIER", "WAREHOUSE_OPERATOR", "PRODUCTION_PLANNER", "QUALITY_INSPECTOR", "FINANCE_OFFICER"];

export default function UsersPage() {
  const [tab, setTab] = useState("users");
  const users = useQuery({ queryKey: ["users"], queryFn: () => api.get<{ data: any[] }>("/users").then((r) => r.data) });
  const matrix = useQuery({ queryKey: ["permissions"], queryFn: () => api.get<{ data: { permissions: string[]; roles: Record<string, string[]> } }>("/users/permissions").then((r) => r.data) });
  const whs = useWarehouses();
  const [edit, setEdit] = useState<any>(null);
  const save = useAction(() => api.patch(`/users/${edit.id}`, { role: edit.role, active: edit.active, approvalLimit: edit.approvalLimit === "" || edit.approvalLimit === null ? null : Number(edit.approvalLimit), warehouseIds: edit.warehouseIds }), { success: "User updated (audited)", invalidate: ["users"], onSuccess: () => setEdit(null) });
  return (
    <>
      <PageHeader title="Users & permissions" subtitle="Role-based permissions enforced by the API, plus resource scopes: warehouse assignments, supplier isolation and approval limits" />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: "users", label: "Users" }, { value: "matrix", label: "Permission matrix" }]} />
      {tab === "users" && (users.isLoading ? <Spinner /> : users.isError ? <ErrorState error={users.error} /> : (
        <Card>
          <SimpleTable rows={users.data ?? []} columns={[
            { key: "name", header: "Name", sortable: true }, { key: "email", header: "Email" }, { key: "role", header: "Role", sortable: true, render: (u: any) => humanize(u.role) },
            { key: "approvalLimit", header: "Approval limit", render: (u: any) => u.approvalLimit === null ? (u.role === "ADMIN" ? "Unlimited" : "—") : inr(u.approvalLimit) },
            { key: "warehouseIds", header: "Warehouses", render: (u: any) => u.warehouseIds.length ? u.warehouseIds.map((id: string) => whs.data?.find((w) => w.id === id)?.code).join(", ") : "All" },
            { key: "active", header: "Status", render: (u: any) => <Badge status={u.active ? "ACTIVE" : "SUSPENDED"} label={u.active ? "Active" : "Disabled"} /> },
            { key: "act", header: "", render: (u: any) => <Button size="sm" variant="secondary" onClick={() => setEdit({ ...u, approvalLimit: u.approvalLimit ?? "" })}>Edit</Button> },
          ]} />
        </Card>
      ))}
      {tab === "matrix" && (matrix.isLoading ? <Spinner /> : (
        <Card>
          <div className="overflow-x-auto">
            <table className="text-xs">
              <thead><tr><th className="sticky left-0 bg-white px-2 py-1 text-left">Permission</th>{ROLES.map((r) => <th key={r} className="px-2 py-1 font-medium">{humanize(r)}</th>)}</tr></thead>
              <tbody>{matrix.data?.permissions.map((p) => (
                <tr key={p} className="border-t"><td className="sticky left-0 bg-white px-2 py-1 font-mono">{p}</td>{ROLES.map((r) => <td key={r} className="px-2 py-1 text-center">{matrix.data.roles[r].includes(p) ? <Check className="mx-auto h-3.5 w-3.5 text-emerald-600" aria-label="granted" /> : <span className="text-ink-300">·</span>}</td>)}</tr>
              ))}</tbody>
            </table>
          </div>
        </Card>
      ))}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={`Edit ${edit?.name ?? ""}`}>
        {edit && (
          <div className="space-y-3">
            <Select label="Role" value={edit.role} onChange={(e) => setEdit({ ...edit, role: e.target.value })} options={ROLES.map((r) => ({ value: r, label: humanize(r) }))} />
            <Input label="PO approval limit (₹, blank = none)" type="number" value={edit.approvalLimit} onChange={(e) => setEdit({ ...edit, approvalLimit: e.target.value })} />
            <fieldset><legend className="mb-1 text-sm font-medium text-ink-700">Warehouse access (operators are restricted to these)</legend>
              <div className="flex flex-wrap gap-3">{(whs.data ?? []).filter((w) => !w.isSandbox).map((w) => (
                <label key={w.id} className="flex items-center gap-1 text-sm"><input type="checkbox" checked={edit.warehouseIds.includes(w.id)} onChange={(e) => setEdit({ ...edit, warehouseIds: e.target.checked ? [...edit.warehouseIds, w.id] : edit.warehouseIds.filter((x: string) => x !== w.id) })} />{w.code}</label>
              ))}</div>
            </fieldset>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} />Active (disabling revokes all sessions)</label>
            <div className="flex justify-end"><Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button></div>
          </div>
        )}
      </Modal>
    </>
  );
}
