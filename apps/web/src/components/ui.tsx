"use client";
import { createContext, forwardRef, ReactNode, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import clsx from "clsx";
import { AlertTriangle, CheckCircle2, Inbox, Loader2, X } from "lucide-react";
import { humanize, tone } from "@/lib/format";

const TONES = {
  green: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
  amber: "bg-amber-50 text-amber-800 ring-amber-600/20",
  red: "bg-red-50 text-red-700 ring-red-600/20",
  blue: "bg-blue-50 text-blue-700 ring-blue-600/20",
  slate: "bg-slate-100 text-slate-700 ring-slate-500/20",
  violet: "bg-violet-50 text-violet-700 ring-violet-600/20",
};
export function Badge({ status, label }: { status: string; label?: string }) {
  return <span className={clsx("inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap", TONES[tone(status)])}>{label ?? humanize(status)}</span>;
}

export function Button({ variant = "primary", size = "md", loading, className, children, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "danger" | "ghost"; size?: "sm" | "md"; loading?: boolean }) {
  return (
    <button
      {...p}
      disabled={p.disabled || loading}
      className={clsx(
        "inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50",
        size === "sm" ? "px-2.5 py-1 text-xs" : "px-3.5 py-2 text-sm",
        variant === "primary" && "bg-brand-600 text-white hover:bg-brand-700",
        variant === "secondary" && "bg-white text-ink-700 ring-1 ring-inset ring-ink-300 hover:bg-ink-100",
        variant === "danger" && "bg-red-600 text-white hover:bg-red-700",
        variant === "ghost" && "text-ink-700 hover:bg-ink-100",
        className,
      )}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export function Card({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={clsx("rounded-lg border border-slate-200 bg-white shadow-sm", className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold text-ink-900">{title}</h2>
          <div className="flex items-center gap-2">{actions}</div>
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Stat({ label, value, hint, status }: { label: string; value: ReactNode; hint?: ReactNode; status?: "good" | "warn" | "bad" }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-xs font-medium uppercase tracking-wide text-ink-500">{label}</p>
      <p className={clsx("mt-1 text-2xl font-semibold tabular-nums", status === "bad" ? "text-red-600" : status === "warn" ? "text-amber-600" : "text-ink-900")}>{value}</p>
      {hint && <p className="mt-1 text-xs text-ink-500">{hint}</p>}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold text-ink-900">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-ink-500">{subtitle}</p>}
      </div>
      <div className="flex flex-wrap gap-2">{actions}</div>
    </div>
  );
}

export const Spinner = ({ label = "Loading…" }: { label?: string }) => (
  <div role="status" className="flex items-center justify-center gap-2 py-10 text-sm text-ink-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />{label}</div>
);
export const Empty = ({ message = "Nothing here yet." }: { message?: string }) => (
  <div className="flex flex-col items-center justify-center gap-2 py-10 text-sm text-ink-500"><Inbox className="h-6 w-6" aria-hidden />{message}</div>
);
export const ErrorState = ({ error, retry }: { error: unknown; retry?: () => void }) => (
  <div role="alert" className="flex flex-col items-center gap-2 rounded-md bg-red-50 p-6 text-sm text-red-700">
    <AlertTriangle className="h-5 w-5" aria-hidden />
    <span>{(error as Error)?.message ?? "Something went wrong"}</span>
    {retry && <Button variant="secondary" size="sm" onClick={retry}>Try again</Button>}
  </div>
);

// ---- Form fields (accessible: label + described error)
type FieldProps = { label: string; error?: string; hint?: string };
// forwardRef so react-hook-form's register() can attach to the native element.
export const Input = forwardRef<HTMLInputElement, FieldProps & React.InputHTMLAttributes<HTMLInputElement>>(function Input({ label, error, hint, ...p }, ref) {
  const id = useId();
  return (
    <div className="block text-sm">
      <label htmlFor={id} className="mb-1 block font-medium text-ink-700">{label}</label>
      <input ref={ref} id={id} aria-invalid={!!error} aria-describedby={error ? `${id}-e` : undefined} {...p} className={clsx("w-full rounded-md border px-3 py-2 text-sm shadow-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500", error ? "border-red-400" : "border-ink-300")} />
      {hint && !error && <span className="mt-1 block text-xs text-ink-500">{hint}</span>}
      {error && <span id={`${id}-e`} className="mt-1 block text-xs text-red-600">{error}</span>}
    </div>
  );
});
export const Select = forwardRef<HTMLSelectElement, FieldProps & React.SelectHTMLAttributes<HTMLSelectElement> & { options: { value: string; label: string }[]; placeholder?: string }>(function Select({ label, error, options, placeholder, ...p }, ref) {
  const id = useId();
  return (
    <div className="block text-sm">
      <label htmlFor={id} className="mb-1 block font-medium text-ink-700">{label}</label>
      <select ref={ref} id={id} aria-invalid={!!error} aria-describedby={error ? `${id}-e` : undefined} {...p} className={clsx("w-full rounded-md border bg-white px-3 py-2 text-sm shadow-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500", error ? "border-red-400" : "border-ink-300")}>
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {error && <span id={`${id}-e`} className="mt-1 block text-xs text-red-600">{error}</span>}
    </div>
  );
});

// ---- Modal & confirm
export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    ref.current?.querySelector<HTMLElement>("input,select,textarea,button")?.focus();
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink-900/40 p-4 pt-16" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} className={clsx("w-full rounded-lg bg-white shadow-xl", wide ? "max-w-4xl" : "max-w-lg")}>
        <div className="flex items-center justify-between border-b px-5 py-3">
          <h2 className="font-semibold text-ink-900">{title}</h2>
          <button aria-label="Close" onClick={onClose} className="rounded p-1 text-ink-500 hover:bg-ink-100"><X className="h-4 w-4" /></button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export function useConfirm() {
  const [state, setState] = useState<{ message: string; resolve: (v: boolean) => void; danger?: boolean } | null>(null);
  const confirm = useCallback((message: string, danger = false) => new Promise<boolean>((resolve) => setState({ message, resolve, danger })), []);
  const dialog = (
    <Modal open={!!state} onClose={() => { state?.resolve(false); setState(null); }} title="Please confirm">
      <p className="text-sm text-ink-700">{state?.message}</p>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={() => { state?.resolve(false); setState(null); }}>Cancel</Button>
        <Button variant={state?.danger ? "danger" : "primary"} onClick={() => { state?.resolve(true); setState(null); }}>Confirm</Button>
      </div>
    </Modal>
  );
  return { confirm, dialog };
}

// ---- Toasts
type Toast = { id: number; kind: "success" | "error"; message: string };
const ToastCtx = createContext<(kind: Toast["kind"], message: string) => void>(() => undefined);
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((kind: Toast["kind"], message: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, kind, message }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div aria-live="polite" className="fixed bottom-4 right-4 z-[60] flex w-80 flex-col gap-2">
        {toasts.map((t) => (
          <div key={t.id} role={t.kind === "error" ? "alert" : "status"} className={clsx("flex items-start gap-2 rounded-md px-3 py-2 text-sm shadow-lg ring-1", t.kind === "success" ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-red-50 text-red-800 ring-red-200")}>
            {t.kind === "success" ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />}
            <span>{t.message}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function Tabs({ tabs, value, onChange }: { tabs: { value: string; label: string }[]; value: string; onChange: (v: string) => void }) {
  return (
    <div role="tablist" className="mb-4 flex gap-1 border-b border-slate-200">
      {tabs.map((t) => (
        <button key={t.value} role="tab" aria-selected={value === t.value} onClick={() => onChange(t.value)} className={clsx("-mb-px border-b-2 px-3 py-2 text-sm font-medium", value === t.value ? "border-brand-600 text-brand-700" : "border-transparent text-ink-500 hover:text-ink-700")}>{t.label}</button>
      ))}
    </div>
  );
}

export function KeyValue({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
      {items.map(([k, v]) => (
        <div key={k}><dt className="text-xs font-medium uppercase tracking-wide text-ink-500">{k}</dt><dd className="mt-0.5 text-sm text-ink-900">{v ?? "—"}</dd></div>
      ))}
    </dl>
  );
}
