// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { ControllerInput } from '../src/controllerInput';
import { padInput, padRaw, type GamepadLike } from '../src/gamepad';
import { SETUP_KEY, defaultController, padZones, parseController, PAD_DEAD_ZONE_DEFAULT_ADAPTATION } from '../src/startupSettings';
import { CONTROLLER_CONFIG_NAMES } from '../src/controllerConfigs';

/**
 * R386 PAD-DEADZONE-PER-STICK (product track; a browser adaptation, MISSION OT.R133's family). The owner's word via the
 * main controller, 2026-12-02T00:46:20Z: the launcher's "Pad dead zone (this browser)" splits into a LEFT and a RIGHT
 * stick's, each its own row. His compatibility rule: nobody's stick feels different until they move a slider -- the
 * stored key `deadZone` stays and stays valid; `deadZoneLeft` / `deadZoneRight` are optional and each, absent, IS
 * `deadZone`; no save is rewritten on load; transfer accepts both shapes.
 */
const device = (): { index: number; id: string; connected: boolean; mapping: string; axes: number[]; buttons: { pressed: boolean; value: number }[] } => ({
  index: 0, id: 'Pad 0', connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
  buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
});
const BIND = Array.from({ length: 16 }, (_, i) => i);
const stored = (): [string, string][] => {
  const out: [string, string][] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)!;
    if (k.startsWith(`${SETUP_KEY}.pad.[`)) out.push([k, localStorage.getItem(k)!]);
  }
  return out;
};

beforeEach(() => { localStorage.clear(); });

describe('R386: the stored shapes', () => {
  it('every old profile (no per-stick fields) gives both sticks its deadZone, and the read adds no field', () => {
    for (const dz of [0, PAD_DEAD_ZONE_DEFAULT_ADAPTATION, 0.15, 0.2, 0.4]) {
      const c = parseController(JSON.stringify({ version: 1, bindings: BIND, deadZone: dz, crouch: -1, prone: -1 }));
      expect(padZones(c)).toEqual([dz, dz]);
      expect('deadZoneLeft' in c || 'deadZoneRight' in c).toBe(false);
      expect(c.deadZone).toBe(dz);
    }
    expect(padZones(defaultController())).toEqual([PAD_DEAD_ZONE_DEFAULT_ADAPTATION, PAD_DEAD_ZONE_DEFAULT_ADAPTATION]);
    expect('deadZoneLeft' in defaultController()).toBe(false);
  });

  it('a new profile keeps each field; one absent is deadZone; an invalid one is dropped (the profile is not reset)', () => {
    const base = { version: 1, bindings: BIND, deadZone: 0.2, crouch: -1, prone: -1 };
    expect(padZones(parseController(JSON.stringify({ ...base, deadZoneLeft: 0.1, deadZoneRight: 0.3 })))).toEqual([0.1, 0.3]);
    expect(padZones(parseController(JSON.stringify({ ...base, deadZoneRight: 0 })))).toEqual([0.2, 0]);
    expect(padZones(parseController(JSON.stringify({ ...base, deadZoneLeft: 0.4 })))).toEqual([0.4, 0.2]);
    for (const bad of [-0.1, 0.41, 'x', null, Number.NaN]) {
      const c = parseController(JSON.stringify({ ...base, bindings: [1, 0, ...BIND.slice(2)], deadZoneLeft: bad }));
      expect(padZones(c)).toEqual([0.2, 0.2]);
      expect(c.bindings.slice(0, 2)).toEqual([1, 0]);                 // the profile itself kept
      expect('deadZoneLeft' in c).toBe(false);
    }
  });

  it('loading a pad writes nothing: an old profile stays the text it was', () => {
    const a = device(), input = new ControllerInput();
    input.poll({ getGamepads: () => [a] });                          // the profile's key, as the reader names it
    const [[key]] = stored().length ? stored() : [[`${SETUP_KEY}.pad.["Pad 0","standard",17,4]`]];
    const old = JSON.stringify({ version: 1, bindings: BIND, deadZone: 0.2, crouch: -1, prone: -1 });
    localStorage.setItem(key!, old);
    const again = new ControllerInput();
    again.poll({ getGamepads: () => [a] });
    again.poll({ getGamepads: () => [a] });
    expect(localStorage.getItem(key!)).toBe(old);
    expect(padZones(again.config)).toEqual([0.2, 0.2]);
  });
});

describe('R386: each stick is guarded by its own zone', () => {
  function polled(axes: number[], left: number, right: number) {
    const a = device(), input = new ControllerInput();
    input.poll({ getGamepads: () => [a] });
    input.config.deadZoneLeft = left;
    input.config.deadZoneRight = right;
    a.axes = axes;
    return input.poll({ getGamepads: () => [a] })!;
  }

  it('the left zone acts on axes 0/1 only, the right on 2/3 only; the pad carries both zones', () => {
    const p = polled([0.2, 0, 0.2, 0], 0.3, 0);
    expect([p.axes[0], p.axes[1]]).toEqual([0, 0]);                  // inside the left stick's 30 %
    expect([p.axes[2], p.axes[3]]).toEqual([0.2, 0]);                // past the right stick's 0
    expect(p.stickZones).toEqual([0.3, 0]);
    const q = polled([0.2, 0, 0.2, 0], 0, 0.3);
    expect([q.axes[0], q.axes[2]]).toEqual([0.2, 0]);
    expect(q.stickZones).toEqual([0, 0.3]);
  });

  it('Default: the move pair (left stick) carries the left zone, the look pair (right stick) the right; padRaw gives each push back', () => {
    const p = polled([0.25, 0, 0.1, 0], 0.08, 0.05);
    const s2 = padInput(p);
    expect(s2.moveZone).toBe(0.08);
    expect(s2.lookZone).toBe(0.05);
    const move = padRaw(s2.moveX, s2.moveY, s2.moveZone), look = padRaw(s2.lookX, s2.lookY, s2.lookZone);
    expect(move[0]).toBeCloseTo(0.25, 12);
    expect(look[0]).toBeCloseTo(0.1, 12);
  });

  it('a layout row reads its own stick\'s zone (L-stick left, R-stick right)', () => {
    const pad: GamepadLike = { axes: [0.25, 0, 0.25, 0], buttons: [], stickZones: [0.08, 0.3] };
    const s2 = padInput(pad, [{ control: 'R-stick', action: 'move', documented: '', note: '' }, { control: 'L-stick', action: 'look', documented: '', note: '' }]);
    expect(s2.moveZone).toBe(0.3);
    expect(s2.lookZone).toBe(0.08);
  });

  it('a Cross held through a toast keeps both zones (setupPad crossThroughSeam)', async () => {
    const { GamePad, takeCrossPress } = await import('../src/setupPad');
    const g = new GamePad(), a = device(), src = { getGamepads: () => [a] };
    g.poll(src);
    g.input.config.deadZoneLeft = 0.1; g.input.config.deadZoneRight = 0.2;
    const release = takeCrossPress(() => undefined);
    try {
      g.poll(src);
      a.buttons[0] = { pressed: true, value: 1 };
      const read = g.poll(src) as { buttons: { pressed: boolean }[]; stickZones?: readonly number[] } | null;
      expect(read?.buttons[0]?.pressed).toBe(false);
      expect(read?.stickZones).toEqual([0.1, 0.2]);
    } finally {
      release();
      a.buttons[0] = { pressed: false, value: 0 };
      g.poll(src);
    }
  });
});

describe('R386: the presets, against today', () => {
  async function configStages(name: string, axes: number[], zones: { deadZone: number; left?: number; right?: number }) {
    const { controllerConfigs } = await import('../src/controllerConfigs');
    const { padMapInput, padMapOf } = await import('../src/gamepad');
    expect(controllerConfigs.select(name)).toBe(true);
    try {
      const a = device(), input = new ControllerInput();
      input.poll({ getGamepads: () => [a] });
      input.config.deadZone = zones.deadZone;
      if (zones.left !== undefined) input.config.deadZoneLeft = zones.left;
      if (zones.right !== undefined) input.config.deadZoneRight = zones.right;
      a.axes = axes;
      const s2 = padMapInput(input.poll({ getGamepads: () => [a] })!, padMapOf(controllerConfigs.record()));
      return { move: padRaw(s2.moveX, s2.moveY, s2.moveZone), look: padRaw(s2.lookX, s2.lookY, s2.lookZone), s2 };
    } finally { controllerConfigs.select('Default'); }
  }

  it('Config4\'s mixed pairs at equal zones are today\'s, value for value (padZoneGuard.test.ts F1\'s numbers), both shapes', async () => {
    for (const shape of [{}, { left: 0.3, right: 0.3 }]) {
      const at3 = await configStages('Config4', [0.25, 0.25, 0, 0], { deadZone: 0.3, ...shape });
      expect(at3.move.map((v) => Number(v.toFixed(12)))).toEqual([0, -0.25]);
      expect(at3.look.map((v) => Number(v.toFixed(12)))).toEqual([0.25, 0]);
      const inside = await configStages('Config4', [0.2, 0.2, 0, 0], { deadZone: 0.3, ...shape });
      expect(inside.move.map((v) => Math.abs(v))).toEqual([0, 0]);
      expect(inside.look.map((v) => Math.abs(v))).toEqual([0, 0]);
    }
    for (const shape of [{}, { left: 0, right: 0 }]) {
      const at0 = await configStages('Config4', [0.05, 0.02, 0.01, 0], { deadZone: 0, ...shape });
      expect(at0.move.map((v) => Number(v.toFixed(12)))).toEqual([0.01, -0.02]);
      expect(at0.look.map((v) => Number(v.toFixed(12)))).toEqual([0.05, 0]);
    }
  });

  it('every preset at equal per-stick zones reads exactly as the old single zone does', async () => {
    const names = CONTROLLER_CONFIG_NAMES;
    const axes = [0.31, -0.12, 0.07, 0.44];
    for (const name of names) {
      for (const z of [0, 0.05, 0.15, 0.3]) {
        const old = await configStages(name, axes, { deadZone: z });
        const split = await configStages(name, axes, { deadZone: 0.4, left: z, right: z });
        expect(split.move, `${name} at ${z}`).toEqual(old.move);
        expect(split.look, `${name} at ${z}`).toEqual(old.look);
        expect([split.s2.moveZone, split.s2.lookZone]).toEqual([old.s2.moveZone, old.s2.lookZone]);
      }
    }
  });

  it('Reverse: the move pair is the right stick\'s, so it carries the right zone', async () => {
    const r = await configStages('Reverse', [0.25, 0.25, 0.1, 0], { deadZone: 0.4, left: 0.08, right: 0.05 });
    expect(r.s2.moveZone).toBe(0.05);
    expect(r.s2.lookZone).toBe(0.08);
    expect(r.move[0]).toBeCloseTo(0.1, 12);
  });

  // Codex cx-pad-deadzone finding 1: a stick at exactly 0.15 (PZG's identity zone: its guard is the 0.15 adapter on a pair
  // read whole off it) beside an unequal other stick must keep its guard on a mixed or partial pair, where the pair is
  // shaped at 0 -- moving the OTHER stick's slider never switches this stick's guard off.
  it('Config4: the left stick at 15 % keeps its guard on the mixed pairs when only the right zone moves', async () => {
    const equal = await configStages('Config4', [0.1, 0, 0, 0], { deadZone: 0.4, left: 0.15, right: 0.15 });
    expect([...equal.look, ...equal.move].map((v) => Math.abs(v))).toEqual([0, 0, 0, 0]);
    const unequal = await configStages('Config4', [0.1, 0, 0, 0], { deadZone: 0.4, left: 0.15, right: 0.05 });
    expect([...unequal.look, ...unequal.move].map((v) => Math.abs(v))).toEqual([0, 0, 0, 0]);
    const past = await configStages('Config4', [0.25, 0, 0, 0], { deadZone: 0.4, left: 0.15, right: 0.05 });
    expect(past.look[0]).toBeCloseTo(0.25, 12);                    // past its 15 %: the push itself, no rescale
  });

  it('aim cutting MoveLong (a partial pair): the 15 % stick keeps its guard when the other zone differs', async () => {
    const { controllerConfigs } = await import('../src/controllerConfigs');
    const { padMapInput, padMapOf, PAD_BUTTON } = await import('../src/gamepad');
    const map0 = padMapOf(controllerConfigs.record());
    const map = { ...map0, record: { ...map0.record, moveLongOffInAim: true }, aimMode: 'L1' as const };
    const read = (left: number, right: number, axes: number[]) => {
      const a = device(), input = new ControllerInput();
      input.poll({ getGamepads: () => [a] });
      input.config.deadZoneLeft = left; input.config.deadZoneRight = right;
      a.axes = axes;
      a.buttons[PAD_BUTTON.L1] = { pressed: true, value: 1 };
      const s2 = padMapInput(input.poll({ getGamepads: () => [a] })!, map);
      return padRaw(s2.moveX, s2.moveY, s2.moveZone);
    };
    expect(read(0.15, 0.15, [0.1, 0, 0, 0]).map((v) => Math.abs(v))).toEqual([0, 0]);
    expect(read(0.15, 0.05, [0.1, 0, 0, 0]).map((v) => Math.abs(v))).toEqual([0, 0]);
    expect(read(0.15, 0.05, [0.25, 0, 0, 0])[0]).toBeCloseTo(0.25, 12);
  });

  it('the 15 % stick read whole (Default: move off the left) gives the push the single 15 % zone gives, whatever the right zone', async () => {
    for (const axes of [[0.1, 0, 0, 0], [0.31, -0.12, 0, 0], [-0.8, 0.4, 0, 0], [1, 1, 0, 0]]) {
      const single = await configStages('Default', axes, { deadZone: 0.15 });
      const split = await configStages('Default', axes, { deadZone: 0.4, left: 0.15, right: 0.05 });
      split.move.forEach((v, i) => expect(v).toBeCloseTo(single.move[i]!, 12));
      expect(split.s2.moveZone).toBe(single.s2.moveZone);
    }
  });
});
