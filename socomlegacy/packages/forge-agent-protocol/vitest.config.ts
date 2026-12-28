import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    testTimeout: 30000, hookTimeout: 30000,
    name: "forge-agent-protocol",
    include: ["test/**/*.test.ts"],
    maxWorkers: 2,
  },
});
