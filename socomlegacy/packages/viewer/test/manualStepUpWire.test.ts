// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { CollisionOwner, WorldPoly } from '@s2u/scene';
import { FlyCamera } from '../src/camera';
import { decodeCommands, encodeCommands, MANUAL_STEP_UP_BIT, quantiseCommand, REPITCH_BIT } from '../src/net/codec';
import type { Command } from '../src/net/protocol';
import { packGround, TICK, WalkMode, type GroundData, type Walker } from '../src/walk';

/**
 * AUTO-STEP-UP-SETTING's wire field (`Command.manualStepUp`; the owner's setting, 2026-12-05; a labelled departure, the
 * original has no such switch): bit 6 of the command's WIRE-16 view byte, beside D23's re-pitch in bit 7. SET means the
 * player turned the automatic step-up OFF. The view keeps the byte's low bits (0-12, `viewState`), so the bit changes no
 * view; a command without it is the same bytes as before the field. Additive, no protocol change: an older page never
 * sets it.
 */

const cmd = (over: Partial<Command>): Command => ({ seq: 1, forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0, ...over });
const one = (c: Command): Command => decodeCommands(encodeCommands({ viewTick: 0, commands: [c] })).commands[0]!;

describe('AUTO-STEP-UP-SETTING: manualStepUp on the wire (bit 6 of the view byte)', () => {
  it('the bit is 0x40, beside the re-pitch\'s 0x80', () => {
    expect(MANUAL_STEP_UP_BIT).toBe(0x40);
    expect(REPITCH_BIT).toBe(0x80);
  });

  it('round-trips when set; a command without it carries no key', () => {
    const out = decodeCommands(encodeCommands({ viewTick: 0, commands: [cmd({ seq: 7, separate: true, manualStepUp: true }), cmd({ seq: 8, separate: true })] })).commands;
    expect(out[0]!.manualStepUp).toBe(true);
    expect('manualStepUp' in out[1]!).toBe(false);
    expect(out[0]!.separate).toBe(true);
  });

  it('a command without it encodes to the identical bytes it did before the field', () => {
    // The protocol-16 layout written out (`encodeCommands`' doc): u8 kind 2, f32 view tick 0, u8 count 1, then u32 seq 1,
    // the stick, yaw, pitch, turn and buttons all 0, the stance byte 0, the view byte 0, the sway 0 -- 24 bytes.
    expect([...encodeCommands({ viewTick: 0, commands: [cmd({})] })]).toEqual([2, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    for (const c of [cmd({}), cmd({ view: 5, swayX: 3, swayY: -2 }), cmd({ view: 1, repitch: true }), cmd({ separate: true, raised: true, view: 12 })]) {
      const bytes = encodeCommands({ viewTick: 0, commands: [c] });
      expect(bytes[bytes.length - 3]! & MANUAL_STEP_UP_BIT, JSON.stringify(c)).toBe(0);
      expect(bytes[bytes.length - 3], JSON.stringify(c)).toBe((c.view ?? 0) | (c.repitch === true ? REPITCH_BIT : 0));
    }
  });

  it('the bit rides the view byte itself: view 0 with it is byte 0x40, and the view reads back 0', () => {
    const bytes = encodeCommands({ viewTick: 0, commands: [cmd({ view: 0, manualStepUp: true })] });
    expect(bytes[bytes.length - 3]).toBe(0x40);
    const c = one(cmd({ view: 0, manualStepUp: true }));
    expect(c.view).toBe(0);
    expect(c.manualStepUp).toBe(true);
    expect('repitch' in c).toBe(false);
  });

  it('the view and the re-pitch are unaffected by it: every view 0-12, with and without the re-pitch', () => {
    for (let view = 0; view <= 12; view++) {
      for (const repitch of [false, true]) {
        const base = cmd({ view, ...(repitch ? { repitch: true as const } : {}) });
        const without = one(base), withBit = one({ ...base, manualStepUp: true });
        expect(withBit.view, `view ${view}`).toBe(view);
        expect(withBit.view).toBe(without.view);
        expect(withBit.repitch === true, `view ${view} repitch ${repitch}`).toBe(repitch);
        expect(withBit.manualStepUp).toBe(true);
        const bytes = encodeCommands({ viewTick: 0, commands: [{ ...base, manualStepUp: true }] });
        expect(bytes[bytes.length - 3]).toBe(view | MANUAL_STEP_UP_BIT | (repitch ? REPITCH_BIT : 0));
      }
    }
  });

  it('`quantiseCommand` keeps it only when set (the page predicts on what the room reads)', () => {
    expect(quantiseCommand(cmd({ manualStepUp: true })).manualStepUp).toBe(true);
    expect('manualStepUp' in quantiseCommand(cmd({}))).toBe(false);
  });
});

// ---- the page: the setting laid on its own mover and sent on every command (`WalkMode.setAutomaticStepUp`) -------------

const canvas = (): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.setPointerCapture = () => undefined;
  c.releasePointerCapture = () => undefined;
  c.hasPointerCapture = () => false;
  return c;
};
const poly = (path: string, ditype: number, pts: number[]): WorldPoly =>
  ({ modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, points: Float32Array.from(pts) });
function ground(polys: WorldPoly[]): GroundData {
  return packGround(
    { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
    polys, polys.map((p, i): CollisionOwner => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 })),
  );
}

const made: WalkMode[] = [];
afterEach(() => { for (const m of made.splice(0)) m.unbindKey(); });

describe('AUTO-STEP-UP-SETTING: the page lays the setting on its own mover and sends it on every command', () => {
  it('ON (the default) sends no bit and leaves the mover automatic; OFF marks every command and the mover; ON again clears both', () => {
    const fly = new FlyCamera(canvas());
    fly.setScale(0.1);
    fly.setAspect(16 / 9);
    const mode = new WalkMode(fly, () => undefined);
    made.push(mode);
    mode.setGround(ground([poly('worldmodel/floor', 3, [-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200])]), [0, 0, 0], null);
    fly.setPose({ x: 0, y: 30, z: 0, yaw: 0, pitch: 0 });
    expect(mode.setMode('walk')).toBe(true);
    const sent: Omit<Command, 'seq'>[] = [];
    mode.setNetTap((c) => { sent.push(c); });
    const mover = (): Walker => (mode as unknown as { walker: Walker }).walker;
    for (let i = 0; i < 6; i++) mode.frame(TICK);
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.every((c) => !('manualStepUp' in c))).toBe(true);
    expect(sent.every((c) => c.separate !== undefined), 'every page command states the settings').toBe(true);
    expect(mover().autoStepUp).toBe(true);
    sent.length = 0;
    mode.setAutomaticStepUp(false);
    for (let i = 0; i < 6; i++) mode.frame(TICK);
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.every((c) => c.manualStepUp === true)).toBe(true);
    expect(mover().autoStepUp).toBe(false);
    sent.length = 0;
    mode.setAutomaticStepUp(true);
    for (let i = 0; i < 6; i++) mode.frame(TICK);
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.every((c) => !('manualStepUp' in c))).toBe(true);
    expect(mover().autoStepUp).toBe(true);
  });
});
