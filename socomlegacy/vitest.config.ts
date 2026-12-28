import { defineConfig } from 'vitest/config';
import { LongFirst } from './vitest.order';

// vitest 3 deprecated the workspace file; the same per-package configs are listed here instead. Central's and match's
// vitest.alone.config.ts are projects of their own: their files run after every other file, central's group then
// match's, then the viewer's, one after the other (LATER 567; R565 (2), WM-29's bench; R591 (1), the stick sweeps).
export default defineConfig({ test: { projects: ['packages/*/vitest.config.ts', 'packages/central/vitest.alone.config.ts', 'packages/match/vitest.alone.config.ts', 'packages/viewer/vitest.alone.config.ts', 'tools/vitest.config.ts'], sequence: { sequencer: LongFirst } } });
