import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, push: vi.fn() }), usePathname: () => "/login/", useSearchParams: () => new URLSearchParams() }));
import LoginPage from "@/app/login/page";

describe("login page", () => {
  it("validates input before calling the API", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    render(<LoginPage />);
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Enter a valid email")).toBeInTheDocument();
    expect(screen.getByText("Password is required")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows server errors and routes suppliers to their portal", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: "INVALID_CREDENTIALS", message: "Invalid email or password" } }), { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { accessToken: "a", refreshToken: "r".repeat(30), user: { id: "1", email: "s", name: "S", role: "SUPPLIER", supplierId: "x", permissions: ["po:read"] } } }), { status: 200 }));
    render(<LoginPage />);
    await userEvent.click(screen.getByText("Supplier (Bharat Steel)"));
    await userEvent.clear(screen.getByLabelText("Password"));
    await userEvent.type(screen.getByLabelText("Password"), "bad");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Invalid email or password")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/purchase-orders/"));
  });
});
