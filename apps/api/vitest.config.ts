import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    environment: "node",
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 60000,
    setupFiles: ["test/setup.ts"],
    globalSetup: ["test/global-setup.ts"],
    coverage: { provider: "v8", reporter: ["text-summary", "lcov", "json-summary"], include: ["src/**"], exclude: ["src/generated/**", "src/server.ts", "src/worker.ts"] },
  },
});
