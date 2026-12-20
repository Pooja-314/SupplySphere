"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Factory, ShieldAlert } from "lucide-react";
import { login } from "@/lib/api";
import { Button, Input } from "@/components/ui";

const schema = z.object({ email: z.string().email("Enter a valid email"), password: z.string().min(1, "Password is required") });
type F = z.infer<typeof schema>;

const DEMO_ACCOUNTS = [
  ["admin", "Administrator"], ["procurement", "Procurement officer"], ["warehouse", "Warehouse operator"], ["planner", "Production planner"],
  ["quality", "Quality inspector"], ["finance", "Finance officer"], ["supplier", "Supplier (Bharat Steel)"],
] as const;

export default function LoginPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, setValue, formState: { errors, isSubmitting } } = useForm<F>({ resolver: zodResolver(schema) });
  const onSubmit = async (v: F) => {
    setError(null);
    try {
      const u = await login(v.email, v.password);
      router.replace(u.role === "SUPPLIER" ? "/purchase-orders/" : "/dashboard/");
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="hidden flex-col justify-between bg-ink-900 p-10 text-slate-300 lg:flex">
        <div className="flex items-center gap-2 text-white"><span className="grid h-9 w-9 place-items-center rounded-md bg-brand-600 font-bold">S</span><span className="text-lg font-semibold">SupplySphere</span></div>
        <div>
          <Factory className="mb-4 h-10 w-10 text-brand-500" />
          <h2 className="text-3xl font-semibold leading-tight text-white">Procurement, warehouse, production planning and quality — on one ledger.</h2>
          <p className="mt-3 max-w-md text-sm">Immutable stock ledger, backend-enforced work-order engine, explainable MRP, quality holds that block dispatch, and a controlled incident simulation center.</p>
        </div>
        <p className="text-xs text-slate-500">Demo environment with synthetic data.</p>
      </div>
      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <h1 className="text-xl font-semibold text-ink-900">Sign in</h1>
          <p className="mt-1 text-sm text-ink-500">Use your SupplySphere account.</p>
          <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4" noValidate>
            <Input label="Email" type="email" autoComplete="username" {...register("email")} error={errors.email?.message} />
            <Input label="Password" type="password" autoComplete="current-password" {...register("password")} error={errors.password?.message} />
            {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <Button type="submit" className="w-full" loading={isSubmitting}>Sign in</Button>
          </form>
          <div className="mt-8 rounded-lg border border-amber-200 bg-amber-50 p-3">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-800"><ShieldAlert className="h-3.5 w-3.5" />Demo accounts (password Demo@12345) — change before real use</p>
            <div className="mt-2 grid grid-cols-2 gap-1.5">
              {DEMO_ACCOUNTS.map(([u, label]) => (
                <button key={u} type="button" onClick={() => { setValue("email", `${u}@supplysphere.demo`); setValue("password", "Demo@12345"); }} className="rounded border border-amber-200 bg-white px-2 py-1 text-left text-xs text-ink-700 hover:bg-amber-100">{label}</button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
