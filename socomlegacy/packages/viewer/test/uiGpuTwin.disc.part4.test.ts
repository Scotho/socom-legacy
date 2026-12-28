import { vi } from 'vitest';
import { recorder } from './support/drawRecorder';
import { twinPart } from './uiGpuTwinCorpus';

// GM-08, the f32 twin on the menu corpus, part 4: the test, its words and its bounds are `uiGpuTwinCorpus.ts`'s.
vi.mock('../src/uiCompositorView', async (original) => (await import('./support/drawRecorder')).recording(await original<typeof import('../src/uiCompositorView')>()));

twinPart(recorder, 4);
