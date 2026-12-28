// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ControllerInput } from '../src/controllerInput';
import { noInput, padInput, type Input } from '../src/gamepad';
import { playerLanes, type LaneParts } from '../src/matchLanes';
import { pressureDetector } from '../src/pressureDetect';
import { PRESSURE_PAD_ID } from '../src/pressurePad';
import { StanceButton, type StanceMode } from '../src/stanceButton';
import { SETUP_KEY, controllerStanceMode, defaultController, setControllerStanceMode, type ControllerConfig } from '../src/startupSettings';
import type { Stance } from '../src/walk';

/**
 * LATER 3598: a pressure pad whose buttons rest at exactly 0 plays, act for act and frame for frame, as at ca33a0d2b9 -- before
 * the rest was read by the pad's digital bit and a button resting above 0 kept the timed rule. Random presses (light, firm,
 * rising, falling, quick, held, a jump inside, cancelled frames) on the WebHID pad and on a listed one; the number of acts
 * and a hash of every act with its frame, taken from that commit's own code. One difference is meant, held by its own row
 * below; a second turns this file red.
 */
const LISTED = 'Sony PLAYSTATION(R)3 Controller (STANDARD GAMEPAD Vendor: 054c Product: 0268)';
const CASES: readonly [string, StanceMode, Partial<ControllerConfig>][] = [
  ['COMBINED', 'pop', {}], ['SEPARATE, one button', 'separate', { prone: 3, crouch: 3 }], ['SEPARATE, Prone on L1', 'separate', { prone: 4, crouch: -1 }], ['SEPARATE, nothing bound', 'separate', {}],
];
beforeEach(() => { localStorage.clear(); pressureDetector.clear(); });
afterEach(() => { localStorage.clear(); pressureDetector.clear(); });

function trace(id: string, mode: StanceMode, c: Partial<ControllerConfig>, seeds: number, hz: number): { acts: number; hash: string } {
  let acts = 0, hash = 0x811c9dc5;
  const put = (s: string): void => { acts++; for (let i = 0; i < s.length; i++) hash = Math.imul(hash ^ s.charCodeAt(i), 0x01000193) >>> 0; };
  for (let seed = 1; seed <= seeds; seed++) {
    localStorage.clear(); pressureDetector.clear();
    let r = seed * 7919;
    const rnd = (n: number): number => { r = (r * 16807) % 2147483647; return r % n; };
    const p = { index: 0, id, mapping: 'standard', connected: true, axes: [0, 0, 0, 0], stanceCancelled: false as boolean | undefined, buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
    localStorage.setItem(`${SETUP_KEY}.pad.${JSON.stringify([p.id, p.mapping, 17, 4])}`, JSON.stringify({ ...defaultController(), nativePressure: true, ...c }));
    setControllerStanceMode(mode);
    let now = 0, frame = 0, stance: Stance = 'stand', armed = false;
    const input = new ControllerInput();
    input.waitForRest = false; input.pressClock = () => now;
    const go = (s: Stance): boolean => { stance = s; put(`${seed}:${frame}:${s};`); return true; };
    const l: LaneParts = {
      walk: { mode: () => 'walk', isDead: () => false, stance: () => stance, stanceIntent: () => stance, stanceMode: () => (input.stanceByPressure ? 'separate' : controllerStanceMode()),
        jump: () => true, crouch: () => go(stance === 'crouch' ? 'stand' : 'crouch'), setStance: go, pronePress: () => { armed = true; return go('prone'); }, disarmPop: () => { armed = false; },
        jumpPress: () => { put(`${seed}:${frame}:${armed ? 'pop' : 'jump'};`); armed = false; return true; } },
      firearm: { stepZoom: () => 1, switchFireMode: () => 'auto', viewLanes: () => {}, fire: { reload: () => true } }, stanceButton: new StanceButton(), shoulder: () => {},
    };
    let before: Input = noInput();
    const button = mode === 'separate' && (c.prone ?? -1) >= 0 ? c.prone! : 3;
    const step = (v: number, jump = false, cancelled = false): void => {
      now += 1000 / hz; frame++;
      p.buttons[button] = { pressed: v > 0, value: v }; p.buttons[2] = { pressed: jump, value: jump ? 1 : 0 }; p.stanceCancelled = cancelled || undefined;
      const i = padInput(input.poll({ getGamepads: () => [p] }));
      if (input.crouch) i.crouch = true;
      if (input.prone) i.prone = true;
      playerLanes(l, before, i, 1 / hz, { walking: true, menu: false }); before = i;
    };
    p.buttons[0] = { pressed: false, value: 0.2 }; step(0); p.buttons[0] = { pressed: false, value: 0 };
    for (let i = 0; i < 6; i++) step(0);
    for (let press = 0; press < 12; press++) {
      const top = [0.1, 0.2, 0.29, 0.3, 0.5, 1][rnd(6)]!, up = rnd(4), hold = rnd(30), down = rnd(4), gap = 1 + rnd(12), jumpAt = rnd(5) === 0 ? rnd(hold + 1) : -1, cut = rnd(9) === 0 ? rnd(hold + 1) : -1;
      for (let i = 1; i <= up; i++) step((top * i) / (up + 1));
      for (let i = 0; i <= hold; i++) step(top, i === jumpAt, i === cut);
      for (let i = down; i >= 1; i--) step((top * i) / (down + 1));
      for (let i = 0; i < gap; i++) step(0);
    }
  }
  return { acts, hash: hash.toString(16) };
}

/** From ca33a0d2b9's own code, by case and pad: the acts and the hash at 60 pictures a second, and at 144. */
const PINNED: Readonly<Record<string, readonly [string, string]>> = {
  'COMBINED, the WebHID DualShock 3': ['440 f737d282', '306 eb4555d9'], 'COMBINED, a listed pad': ['441 5c423b23', '306 d53d1cf8'],
  'SEPARATE, one button, the WebHID DualShock 3': ['440 f737d282', '306 eb4555d9'], 'SEPARATE, one button, a listed pad': ['441 5c423b23', '306 d53d1cf8'],
  'SEPARATE, Prone on L1, the WebHID DualShock 3': ['442 3bbbcc6f', '308 badcdc9c'], 'SEPARATE, Prone on L1, a listed pad': ['441 5c423b23', '306 d53d1cf8'],
  'SEPARATE, nothing bound, the WebHID DualShock 3': ['440 f737d282', '306 eb4555d9'], 'SEPARATE, nothing bound, a listed pad': ['441 5c423b23', '306 d53d1cf8'],
};
for (const [name, mode, c] of CASES) for (const [pad, id] of [['the WebHID DualShock 3', PRESSURE_PAD_ID], ['a listed pad', LISTED]] as const) {
  it(`${name}, ${pad}: resting at 0, every act as at ca33a0d2b9`, () => {
    const got = [60, 144].map((hz) => { const t = trace(id, mode, c, 40, hz); return `${t.acts} ${t.hash}`; });
    expect(got).toEqual(PINNED[`${name}, ${pad}`]);
  });
}

/** One pad in COMBINED, its presses given with the pad's digital bit; the acts, from standing. */
function acts(id: string, reads: readonly (readonly [number, boolean])[]): string[] {
  const p = { index: 0, id, mapping: 'standard', connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
  localStorage.setItem(`${SETUP_KEY}.pad.${JSON.stringify([p.id, p.mapping, 17, 4])}`, JSON.stringify({ ...defaultController(), nativePressure: true }));
  setControllerStanceMode('pop');
  const input = new ControllerInput(), out: string[] = [];
  input.waitForRest = false;
  let stance: Stance = 'stand', before: Input = noInput();
  const go = (s: Stance): boolean => { stance = s; out.push(s); return true; };
  const l: LaneParts = {
    walk: { mode: () => 'walk', isDead: () => false, stance: () => stance, stanceIntent: () => stance, stanceMode: () => (input.stanceByPressure ? 'separate' : controllerStanceMode()), jump: () => true, crouch: () => go(stance === 'crouch' ? 'stand' : 'crouch'), setStance: go },
    firearm: { stepZoom: () => 1, switchFireMode: () => 'auto', viewLanes: () => {}, fire: { reload: () => true } }, stanceButton: new StanceButton(), shoulder: () => {},
  };
  for (const [value, pressed] of reads) { p.buttons[3] = { pressed, value }; const i = padInput(input.poll({ getGamepads: () => [p] })); playerLanes(l, before, i, 1 / 60, { walking: true, menu: false }); before = i; }
  return out;
}

it('the one meant difference: a touch the pad does not call pressed is no press (an adaptation, as in v0.4.45\'s COMBINED; at ca33a0d2b9 it was a light one)', () => {
  for (const id of [PRESSURE_PAD_ID, LISTED]) {
    expect(acts(id, [[0, false], [0, false], [0, false], [0.05, false], [0.05, false], [0, false], [0, false]])).toEqual([]);
    expect(acts(id, [[0, false], [0, false], [0, false], [0.05, true], [0.05, true], [0, false], [0, false]])).toEqual(['crouch']);
  }
});

it('a pad first seen with its stance button already down, as at ca33a0d2b9: that press is none, the next goes by pressure', () => {
  for (const id of [PRESSURE_PAD_ID, LISTED]) expect(acts(id, [[0.8, true], [0.8, true], [0, false], [0, false], [0, false], [0.8, true]])).toEqual(['prone']);
});
