import { defineConfig } from 'vitest/config';

// The design system's own guards: contrast, tokens, the CSS contract, the fonts, the typewriter (jsdom for its DOM).
export default defineConfig({ test: { testTimeout: 30000, hookTimeout: 30000, globals: true, environment: 'jsdom', include: ['ds/**/*.test.ts'] } });
