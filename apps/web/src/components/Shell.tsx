"use client";
import { ReactNode, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import {
  Activity, AlertOctagon, BarChart3, Bell, Boxes, ClipboardCheck, ClipboardList, Cog, Factory, FileClock, GitBranch, LayoutDashboard,
  LogOut, Menu, Network, PackageCheck, PackageOpen, Plug, Scale, ShieldCheck, ShoppingCart, Truck, Users, Warehouse, Wrench, Layers, Calculator,
} from "lucide-react";
import { api, logout, session, User } from "@/lib/api";
import { dateTime, humanize } from "@/lib/format";

export const NAV: { group: string; items: { href: string; label: string; icon: any; perm?: string }[] }[] = [
  { group: "Overview", items: [{ href: "/dashboard/", label: "Executive dashboard", icon: LayoutDashboard, perm: "dashboard:read" }, { href: "/analytics/", label: "Analytics", icon: BarChart3, perm: "analytics:read" }] },
  { group: "Procurement", items: [
    { href: "/suppliers/", label: "Suppliers", icon: Network, perm: "supplier:read" },
    { href: "/procurement/", label: "Procurement", icon: ShoppingCart, perm: "po:read" },
    { href: "/purchase-orders/", label: "Purchase orders", icon: ClipboardList, perm: "po:read" },
    { href: "/goods-receipts/", label: "Goods receipts", icon: PackageOpen, perm: "po:read" },
  ] },
  { group: "Warehouse", items: [
    { href: "/warehouses/", label: "Warehouses", icon: Warehouse, perm: "inventory:read" },
    { href: "/inventory/", label: "Inventory ledger", icon: Boxes, perm: "inventory:read" },
    { href: "/adjustments/", label: "Stock adjustments", icon: Scale, perm: "inventory:read" },
  ] },
  { group: "Planning & Production", items: [
    { href: "/boms/", label: "Bills of materials", icon: GitBranch, perm: "bom:read" },
    { href: "/mrp/", label: "MRP planning", icon: Calculator, perm: "mrp:run" },
    { href: "/production/", label: "Production planning", icon: Factory, perm: "wo:read" },
    { href: "/work-orders/", label: "Work orders", icon: Wrench, perm: "wo:read" },
    { href: "/batches/", label: "Batches", icon: Layers, perm: "inventory:read" },
  ] },
  { group: "Quality & Dispatch", items: [
    { href: "/quality/", label: "Quality inspections", icon: ClipboardCheck, perm: "quality:read" },
    { href: "/finished-goods/", label: "Finished goods", icon: PackageCheck, perm: "dispatch:read" },
    { href: "/dispatch/", label: "Dispatch", icon: Truck, perm: "dispatch:read" },
  ] },
  { group: "Operations", items: [
    { href: "/integrations/", label: "Integration center", icon: Plug, perm: "integration:use" },
    { href: "/incidents/", label: "Incidents", icon: AlertOctagon, perm: "incident:read" },
    { href: "/audit/", label: "Audit history", icon: FileClock, perm: "audit:read" },
    { href: "/users/", label: "Users & permissions", icon: Users, perm: "user:manage" },
    { href: "/settings/", label: "Settings", icon: Cog },
  ] },
];

const subscribeStorage = (cb: () => void) => { window.addEventListener("storage", cb); return () => window.removeEventListener("storage", cb); };

export function Shell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const qc = useQueryClient();
  // Session lives in localStorage; read it as an external store (null during static prerender).
  const raw = useSyncExternalStore(subscribeStorage, () => localStorage.getItem("ss.user"), () => undefined);
  const user = useMemo<User | null>(() => (raw ? (JSON.parse(raw) as User) : null), [raw]);
  const [open, setOpen] = useState(false);
  const [bell, setBell] = useState(false);
  useEffect(() => { if (raw === null) router.replace("/login/"); }, [raw, router]);
  const notes = useQuery({ queryKey: ["notifications"], queryFn: () => api.get<{ data: any[] }>("/notifications"), enabled: !!user, refetchInterval: 60_000 });
  if (!user) return null;
  const unread = notes.data?.data.filter((n) => !n.readAt).length ?? 0;
  const nav = NAV.map((g) => ({ ...g, items: g.items.filter((i) => !i.perm || user.permissions.includes(i.perm)) })).filter((g) => g.items.length);
  // Supplier portal: suppliers land on their PO list.
  const home = user.role === "SUPPLIER" ? "/purchase-orders/" : "/dashboard/";

  return (
    <div className="min-h-screen bg-slate-50">
      <aside className={clsx("fixed inset-y-0 left-0 z-40 w-64 transform overflow-y-auto bg-ink-900 text-slate-300 transition-transform lg:translate-x-0", open ? "translate-x-0" : "-translate-x-full")} aria-label="Main navigation">
        <Link href={home} className="flex items-center gap-2 px-5 py-4 text-white">
          <span className="grid h-8 w-8 place-items-center rounded-md bg-brand-600 font-bold">S</span>
          <span><span className="block font-semibold leading-tight">SupplySphere</span><span className="block text-[11px] text-slate-400">Manufacturing operations</span></span>
        </Link>
        <nav className="px-3 pb-6">
          {nav.map((g) => (
            <div key={g.group} className="mt-4">
              <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{g.group}</p>
              {g.items.map((i) => (
                <Link key={i.href} href={i.href} onClick={() => setOpen(false)} aria-current={pathname.startsWith(i.href) ? "page" : undefined} className={clsx("flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm", pathname.startsWith(i.href) ? "bg-white/10 text-white" : "hover:bg-white/5 hover:text-white")}>
                  <i.icon className="h-4 w-4" aria-hidden />{i.label}
                </Link>
              ))}
            </div>
          ))}
        </nav>
      </aside>
      {open && <div className="fixed inset-0 z-30 bg-black/30 lg:hidden" onClick={() => setOpen(false)} />}
      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur">
          <button className="rounded p-1.5 hover:bg-ink-100 lg:hidden" aria-label="Open navigation" onClick={() => setOpen(true)}><Menu className="h-5 w-5" /></button>
          <div className="hidden items-center gap-1.5 text-xs text-ink-500 sm:flex"><Activity className="h-3.5 w-3.5 text-emerald-500" />Pune Assembly Plant · live data</div>
          <div className="ml-auto flex items-center gap-2">
            <div className="relative">
              <button aria-label={`Notifications (${unread} unread)`} onClick={() => setBell((b) => !b)} className="relative rounded p-2 hover:bg-ink-100">
                <Bell className="h-5 w-5 text-ink-700" />
                {unread > 0 && <span className="absolute right-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">{unread}</span>}
              </button>
              {bell && (
                <div className="absolute right-0 mt-2 w-80 rounded-lg border bg-white p-2 shadow-lg">
                  <p className="px-2 py-1 text-xs font-semibold text-ink-500">Notifications</p>
                  {!notes.data?.data.length && <p className="px-2 py-4 text-sm text-ink-500">You&apos;re all caught up.</p>}
                  <ul className="max-h-80 overflow-y-auto">
                    {notes.data?.data.map((n) => (
                      <li key={n.id}>
                        <button className={clsx("w-full rounded px-2 py-2 text-left text-sm hover:bg-ink-100", !n.readAt && "font-medium")} onClick={async () => { await api.post(`/notifications/${n.id}/read`); qc.invalidateQueries({ queryKey: ["notifications"] }); }}>
                          <span className="block text-ink-900">{n.title}</span><span className="block text-xs text-ink-500">{n.body} · {dateTime(n.createdAt)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
            <div className="hidden text-right sm:block">
              <p className="text-sm font-medium text-ink-900">{user.name}</p>
              <p className="flex items-center justify-end gap-1 text-[11px] text-ink-500"><ShieldCheck className="h-3 w-3" />{humanize(user.role)}</p>
            </div>
            <button aria-label="Sign out" className="rounded p-2 hover:bg-ink-100" onClick={async () => { await logout(); qc.clear(); router.replace("/login/"); }}><LogOut className="h-5 w-5 text-ink-700" /></button>
          </div>
        </header>
        <main className="mx-auto max-w-[1400px] p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
