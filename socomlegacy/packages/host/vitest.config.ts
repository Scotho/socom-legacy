import { defineConfig } from 'vitest/config';
// @s2u/host: the host's supervisor (the server split, SA-5), no tests until SA-5 writes them; written by SA-3's move script.
export default defineConfig({ test: { testTimeout: 30000, hookTimeout: 30000, include: ['test/**/*.test.ts'], environment: 'node', passWithNoTests: true } });
