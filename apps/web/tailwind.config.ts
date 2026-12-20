import type { Config } from "tailwindcss";
export default {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: { sans: ["Inter", "ui-sans-serif", "system-ui", "Segoe UI", "sans-serif"], mono: ["ui-monospace", "SFMono-Regular", "monospace"] },
      colors: { brand: { 50: "#eef6ff", 100: "#d9eaff", 500: "#2563eb", 600: "#1d4ed8", 700: "#1e40af", 900: "#0f1f44" }, ink: { 900: "#0b1220", 700: "#334155", 500: "#64748b", 300: "#cbd5e1", 100: "#f1f5f9" } },
    },
  },
  plugins: [],
} satisfies Config;
