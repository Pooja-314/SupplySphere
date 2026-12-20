import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Badge, Input, Modal, ToastProvider, useConfirm } from "@/components/ui";
import { DataTable, SimpleTable } from "@/components/DataTable";
import { inr, tone, humanize } from "@/lib/format";
import { qs, request, session, ApiError } from "@/lib/api";

const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider>{ui}</ToastProvider></QueryClientProvider>);
afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

describe("format helpers", () => {
  it("maps statuses to tones and humanizes", () => {
    expect(tone("FAILED")).toBe("red");
    expect(tone("RECEIVED")).toBe("green");
    expect(tone("PENDING_APPROVAL")).toBe("amber");
    expect(humanize("MATERIALS_RESERVED")).toBe("Materials reserved");
    expect(inr(1234567)).toContain("12,34,567");
    expect(inr(undefined)).toBe("—");
  });
  it("builds query strings without empty values", () => {
    expect(qs({ a: 1, b: "", c: undefined, d: "x y" })).toBe("a=1&d=x%20y");
  });
});

describe("ui primitives", () => {
  it("Badge renders a humanized status", () => {
    render(<Badge status="ON_HOLD" />);
    expect(screen.getByText("On hold")).toBeInTheDocument();
  });
  it("Input links label and announces errors", () => {
    render(<Input label="Quantity" error="Must be > 0" />);
    const input = screen.getByLabelText("Quantity");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Must be > 0")).toBeInTheDocument();
  });
  it("Modal closes on Escape", async () => {
    const onClose = vi.fn();
    render(<Modal open onClose={onClose} title="Dialog"><button>ok</button></Modal>);
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });
  it("confirm dialog resolves true/false", async () => {
    let result: boolean | undefined;
    function C() { const { confirm, dialog } = useConfirm(); return <>{dialog}<button onClick={async () => { result = await confirm("Ship it?"); }}>go</button></>; }
    render(<C />);
    await userEvent.click(screen.getByText("go"));
    expect(screen.getByText("Ship it?")).toBeInTheDocument();
    await userEvent.click(screen.getByText("Confirm"));
    await waitFor(() => expect(result).toBe(true));
  });
});

describe("tables", () => {
  it("SimpleTable sorts client-side and shows empty state", async () => {
    const { rerender } = render(<SimpleTable rows={[{ n: "b" }, { n: "a" }]} columns={[{ key: "n", header: "Name", sortable: true }]} />);
    await userEvent.click(screen.getByText("Name"));
    expect(screen.getAllByRole("cell").map((c) => c.textContent)).toEqual(["a", "b"]);
    rerender(<SimpleTable rows={[]} empty="Nothing" columns={[{ key: "n", header: "Name" }]} />);
    expect(screen.getByText("Nothing")).toBeInTheDocument();
  });

  it("DataTable fetches paged data, shows loading then rows, and paginates", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => new Response(JSON.stringify({ data: [{ id: "1", name: String(url).includes("page=2") ? "Second" : "First" }], meta: { page: 1, pageSize: 15, total: 30, totalPages: 2 } }), { status: 200 }));
    wrap(<DataTable queryKey="t" path="/things" columns={[{ key: "name", header: "Name" }]} />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    expect(await screen.findByText("First")).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText("Next page"));
    expect(await screen.findByText("Second")).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("page=2"))).toBe(true);
  });

  it("DataTable shows an error state with retry", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ error: { code: "FORBIDDEN", message: "You do not have permission" } }), { status: 403 }));
    wrap(<DataTable queryKey="e" path="/x" columns={[{ key: "a", header: "A" }]} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("You do not have permission");
    expect(screen.getByText("Try again")).toBeInTheDocument();
  });
});

describe("api client", () => {
  it("refreshes the access token once on 401 and retries", async () => {
    session.set({ accessToken: "old", refreshToken: "r1-xxxxxxxxxxxxxxxxxxxx", user: { id: "u", email: "e", name: "n", role: "ADMIN", supplierId: null, permissions: [] } });
    const calls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      calls.push(String(url));
      if (String(url).endsWith("/auth/refresh")) return new Response(JSON.stringify({ data: { accessToken: "new", refreshToken: "r2-xxxxxxxxxxxxxxxxxxxx", user: session.user() } }), { status: 200 });
      const auth = new Headers(init?.headers).get("Authorization");
      return auth === "Bearer new" ? new Response(JSON.stringify({ data: "ok" }), { status: 200 }) : new Response("{}", { status: 401 });
    });
    await expect(request("/things")).resolves.toEqual({ data: "ok" });
    expect(calls.filter((c) => c.endsWith("/auth/refresh"))).toHaveLength(1);
    expect(localStorage.getItem("ss.refresh")).toBe("r2-xxxxxxxxxxxxxxxxxxxx");
  });
  it("maps network failures to a friendly ApiError", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(request("/auth/login", { method: "POST" })).rejects.toBeInstanceOf(ApiError);
  });
});
