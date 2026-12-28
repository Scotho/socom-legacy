import { describe, expect, it } from 'vitest';
import { soundLendRequest } from '../src/snowFootsteps';

// SNOW-STEPS-LEND (the owner on the test box, 2026-12-21: Frostroads' snow footsteps silent in a live match): the snow
// step cues' lend (MP82, OT.R251) and the map reply's borrowed sounds (XMAS-FIRE-AUDIO, the fire from M53) are ONE
// `lend`; the second spread over the first replaced it and dropped the snow steps.
const SNOW = new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1, 1]);
const SNOW_LEND = { from: 'MP82', names: ['.STEP_SNOW', '.STEALTH_SNOW', '.CRAWL_SNOW', '.SNOW_JUMP'] };
const FIRE = { lend: [{ from: 'M53', names: ['~FIRE_SM'] }],
  emitters: [{ anim: 'loop_cfire2', sound: '~FIRE_SM', node: 'forge/object_2', position: [820.7, 95, 1432.1] as [number, number, number] }] };

describe('SNOW-STEPS-LEND: the sound request lends the snow steps and the borrowed sounds together', () => {
  it('a stock map (neither) asks with no lend and no emitters at all', () => {
    const r = soundLendRequest(undefined, undefined);
    expect(r).not.toHaveProperty('lend');
    expect(r).not.toHaveProperty('emitters');
    expect(soundLendRequest(new Float32Array(0), { lend: [], emitters: [] })).toEqual({});
  });

  it('snow only: the MP82 step cues, as before', () => {
    expect(soundLendRequest(SNOW, undefined)).toEqual({ lend: [SNOW_LEND] });
  });

  it('borrowed only: the reply\'s lend and emitters', () => {
    expect(soundLendRequest(undefined, FIRE)).toEqual({ lend: FIRE.lend, emitters: FIRE.emitters });
  });

  it('both (Frostroads): both lends, the snow entry first, and the emitters', () => {
    expect(soundLendRequest(SNOW, FIRE)).toEqual({ lend: [SNOW_LEND, ...FIRE.lend], emitters: FIRE.emitters });
  });
});
