import { vi } from 'vitest';
import { recorder } from './support/drawRecorder';
import { framePlanPart } from './uiFramePlanCorpus';

// GM-07, the executor equals the software on the menu corpus, part 4: the test, its words and its bounds are `uiFramePlanCorpus.ts`'s.
vi.mock('../src/uiCompositorView', async (original) => (await import('./support/drawRecorder')).recording(await original<typeof import('../src/uiCompositorView')>()));

framePlanPart(recorder, 4);
