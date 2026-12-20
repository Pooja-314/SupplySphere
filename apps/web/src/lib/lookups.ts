"use client";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

/** Shared reference data for dropdowns (cached). */
export const useWarehouses = () => useQuery({ queryKey: ["warehouses"], queryFn: () => api.get<{ data: any[] }>("/inventory/warehouses").then((r) => r.data), staleTime: 60_000 });
export const useSuppliers = () => useQuery({ queryKey: ["supplier-options"], queryFn: () => api.get<{ data: any[] }>("/suppliers?pageSize=100&sort=name&order=asc").then((r) => r.data), staleTime: 60_000 });
export const useItems = (type?: string) => useQuery({ queryKey: ["item-options", type], queryFn: () => api.get<{ data: any[] }>(`/inventory/items?pageSize=100&sort=sku&order=asc${type ? `&type=${type}` : ""}`).then((r) => r.data), staleTime: 60_000 });
export const useWorkCenters = () => useQuery({ queryKey: ["work-centers"], queryFn: () => api.get<{ data: any[] }>("/production/work-centers").then((r) => r.data), staleTime: 60_000 });
export const opt = (rows: any[] | undefined, label: (r: any) => string) => (rows ?? []).map((r) => ({ value: r.id, label: label(r) }));
