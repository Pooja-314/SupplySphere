"use client";
import { useQuery } from "@tanstack/react-query";
import { api, ANALYTICS_URL, API_URL, request, session } from "@/lib/api";
import { humanize } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import { Badge, Button, Card, KeyValue, PageHeader } from "@/components/ui";
import { SimpleTable } from "@/components/DataTable";
import { dateTime } from "@/lib/format";

const health = (base: string) => fetch(base.replace(/\/api\/v1$/, "") + "/ready").then((r) => r.json()).catch(() => ({ status: "unreachable" }));

export default function SettingsPage() {
  const u = session.user();
  const me = useQuery({ queryKey: ["me"], queryFn: () => request<{ data: any }>("/auth/me").then((r) => r.data) });
  const apiH = useQuery({ queryKey: ["health-api"], queryFn: () => health(API_URL) });
  const anH = useQuery({ queryKey: ["health-analytics"], queryFn: () => health(ANALYTICS_URL) });
  const canJobs = session.can("job:manage");
  const jobs = useQuery({ queryKey: ["jobs"], queryFn: () => api.get<{ data: any[] }>("/jobs?pageSize=20").then((r) => r.data), enabled: canJobs });
  const retry = useAction((id: string) => api.post(`/jobs/${id}/retry`), { success: "Job re-queued", invalidate: ["jobs"] });
  return (
    <>
      <PageHeader title="Settings" subtitle="Profile, environment and system health" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="My profile"><KeyValue items={[["Name", u?.name], ["Email", u?.email], ["Role", u && humanize(u.role)], ["Approval limit", me.data?.approvalLimit ?? (u?.role === "ADMIN" ? "Unlimited" : "—")], ["Warehouse scope", me.data?.warehouseIds?.length ? `${me.data.warehouseIds.length} assigned` : "All"], ["Permissions", u?.permissions.length]]} /></Card>
        <Card title="System health">
          <KeyValue items={[["API", <Badge key="a" status={apiH.data?.status === "ready" ? "OK" : "FAILED"} label={apiH.data?.status ?? "…"} />], ["Database", apiH.data?.database ?? "…"], ["Redis cache", apiH.data?.cache ?? "…"], ["Analytics service", <Badge key="b" status={anH.data?.status === "ready" ? "OK" : "FAILED"} label={anH.data?.status ?? "…"} />], ["API URL", API_URL], ["Analytics URL", ANALYTICS_URL]]} />
          <p className="mt-3 text-xs text-ink-500">Free-tier services sleep when idle; the first request after a pause can take 30–60 s.</p>
        </Card>
      </div>
      {canJobs && (
        <Card title="Background jobs (PostgreSQL queue)" className="mt-4">
          <SimpleTable rows={jobs.data ?? []} columns={[{ key: "type", header: "Type" }, { key: "status", header: "Status", render: (j: any) => <Badge status={j.status} /> }, { key: "attempts", header: "Attempts", render: (j: any) => `${j.attempts}/${j.maxAttempts}` }, { key: "lastError", header: "Last error", render: (j: any) => j.lastError ?? "—" }, { key: "createdAt", header: "Created", render: (j: any) => dateTime(j.createdAt) }, { key: "act", header: "", render: (j: any) => j.status === "FAILED" ? <Button size="sm" variant="secondary" onClick={() => retry.mutate(j.id)}>Retry</Button> : null }]} />
        </Card>
      )}
      <Card title="Demo environment notice" className="mt-4"><p className="text-sm text-ink-700">All data is synthetic. Demo passwords (Demo@12345) must be changed and the seed must not be run before any real deployment.</p></Card>
    </>
  );
}
