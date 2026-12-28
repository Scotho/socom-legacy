import { afterAll, beforeAll, expect } from 'vitest';
import { setTurnStepClips, TURN_STEP_CLIP_NAMES, turnStepClipsLoaded } from '../../../viewer/src/footPlant';
import { clipsFromPack } from '../../../viewer/src/motionTable';
import { fixture, FIXTURES_ABSENT } from '../../../archive/test/fixtures';

/**
 * The two states a room's bodies can run in, for a describe run once in each. `setup.ts` clears the turn-step clips before
 * every test file, so a room built in a test has no foot plant; a started match server loads them for its process
 * (`../../src/server.ts` `boot`) and never clears them, so every live room has it. `suffix` is empty for the first, so a
 * test's title there is the one it always had.
 */
export const PLANT_STATES = [{ plant: false, suffix: '' }, { plant: true, suffix: ' [turn-step clips loaded, as a live server]' }] as const;

/** What a describe of `plant` is skipped for: the clips' pack absent, said by name; null when it can run (without the plant it always can). */
export function plantSkip(plant: boolean): string | null {
  return plant && fixture('RUN/MOTION_P.ZAR') === null ? FIXTURES_ABSENT : null;
}

/**
 * Called in a describe: the turn-step clips loaded for its tests alone when `plant`, cleared after them (the workers are
 * shared). Either state is checked before the first test: `setTurnStepClips` leaves the plant off, with no word, for a pack
 * that lacks a clip.
 */
export function usePlantState(plant: boolean): void {
  beforeAll(() => {
    if (plant) setTurnStepClips(clipsFromPack(new Uint8Array(fixture('RUN/MOTION_P.ZAR')!), [...TURN_STEP_CLIP_NAMES]));
    expect(turnStepClipsLoaded(), plant ? 'the turn-step clips are loaded' : 'no turn-step clips are loaded').toBe(plant);
  });
  if (!plant) return;
  afterAll(() => { setTurnStepClips(null); });
}
