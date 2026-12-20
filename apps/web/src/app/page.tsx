"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { session } from "@/lib/api";
import { Spinner } from "@/components/ui";

export default function Home() {
  const router = useRouter();
  useEffect(() => {
    const u = session.user();
    router.replace(!u ? "/login/" : u.role === "SUPPLIER" ? "/purchase-orders/" : "/dashboard/");
  }, [router]);
  return <Spinner />;
}
