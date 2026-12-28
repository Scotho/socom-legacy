import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { setTurnStepClips, TURN_STEP_CLIP_NAMES, turnStepClipsLoaded } from '../../viewer/src/footPlant';
import { clipsFromPack } from '../../viewer/src/motionTable';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { clearWorkerState } from './helpers/workerState';

const PACK = fixture('RUN/MOTION_P.ZAR');
const configOf = (name: string): string => resolve(__dirname, '../..', name);

describe('a test file starts with nothing left by the one before it in its worker', () => {
  it('no turn-step clips are loaded when a file starts, whichever file ran before', () => {
    expect(turnStepClipsLoaded()).toBe(false);
  });

  it.skipIf(!PACK)(`the clips a started server leaves are cleared${PACK ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
    setTurnStepClips(clipsFromPack(PACK!, [...TURN_STEP_CLIP_NAMES]));
    expect(turnStepClipsLoaded()).toBe(true);
    clearWorkerState();
    expect(turnStepClipsLoaded()).toBe(false);
  });

  // A copy of the repository may hold one of the two packages alone: the other's settings are then not there to read.
  const configs = ['match/vitest.config.ts', 'match/vitest.alone.config.ts', 'central/vitest.config.ts', 'central/vitest.alone.config.ts'];
  it.each(configs.filter((name) => existsSync(configOf(name))))('%s, whose files share workers, runs it before each file', (name) => {
    const config = readFileSync(configOf(name), 'utf8');
    expect(config).toContain('isolate: false');
    expect(config).toMatch(/setupFiles: \['[./a-z]*test\/setup\.ts'\]/);
  });
});
