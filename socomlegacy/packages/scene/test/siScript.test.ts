import { describe, expect, it } from 'vitest';
import { decodeEffectOp } from '../src/effects';
import {
  decodeSiScriptCommand, readSiFrames, siBeginState, siPosition, siQuatExp, siQuatMul, siRotation, siScriptOf, siScriptTick,
  type SiPose, type SiScript, type SiSubRun,
} from '../src/siScript';

/**
 * CMD26-MOTION (research 237 s6): `OBJECT_MOTION_SI_SCRIPT`'s reader and tick (`FUN_0025f050` / `FUN_0025f1b0` /
 * `FUN_0025f3c0`, D:L108529-108801; the decode `CMD26-chopper-decode.md` sha256 413c1547..., reading, pending review).
 * The two frames below are MP52's `chop_path1.anm` (`chopper1`, script 0) frames 0 and 1 as the decode's frame dump
 * prints them (`mp52.frames.out`, 4 decimals): decoded values, no disc bytes. Tolerances: positions 0.01 u, rotations
 * 1e-3 (the dump's rounding); the disc itself is `siScriptDisc.test.ts`.
 */

type Track = { key: number[]; rate: number[]; cubic: number[] };
const F0 = {
  start: 0, end: 0.5,
  T: { key: [683.03, 32.4391, 2697.0601, 0], rate: [176.366, 32.7484, 86.2998, 0], cubic: [683.03, 0, 703.0438, -700.6238, 32.4391, 0, 129.1226, -127.2516, 2697.0601, 0, 346.939, -348.6787] },
  R: { key: [0.0424, -0.8473, 0.0685, 0.5249], rate: [-0.0034, 0.0128, 0.007, 0], cubic: [0, 0, -0.0137, 0.0137, 0, 0, 0.0502, -0.049, 0, 0, 0.0278, -0.0274] },
};
const F1 = {
  start: 0.5, end: 1,
  T: { key: [771.213, 48.8133, 2740.21, 0], rate: [178.786, 34.6194, 84.5601, 0], cubic: [771.213, 177.576, 2.4922, -0.1443, 48.8133, 33.6839, 1.7958, 0.1504, 2740.21, 85.4299, -1.3594, -0.7607] },
  R: { key: [0.045, -0.8437, 0.0715, 0.5302], rate: [-0.0035, 0.014, 0.0074, 0], cubic: [0, -0.0035, -0.0001, 0, 0, 0.0134, 0.001, 0.0003, 0, 0.0072, 0.0004, 0] },
};

/** A frame's bytes: the 16-byte header, then an 80-byte track per flag bit (key, rate, the cubics). */
function frameBytes(flags: number, start: number, end: number, tracks: Track[]): number[] {
  const out = [flags, start, end, 0];
  for (const t of tracks) out.push(...t.key, ...t.rate, ...t.cubic);
  return out;
}
function scriptData(frames: number[][], flagWords: number[]): Uint8Array {
  const n = frames.reduce((a, f) => a + f.length, 0);
  const v = new DataView(new ArrayBuffer(n * 4));
  let o = 0;
  frames.forEach((f, i) => f.forEach((x, k) => { if (k === 0) v.setUint32(o, flagWords[i]!, true); else v.setFloat32(o, x, true); o += 4; }));
  return new Uint8Array(v.buffer);
}
const pathData = scriptData([frameBytes(3, F0.start, F0.end, [F0.T, F0.R]), frameBytes(3, F1.start, F1.end, [F1.T, F1.R])], [3, 3]);
const near = (a: readonly number[], b: readonly number[], tol: number): void => a.forEach((x, i) => expect(Math.abs(x - b[i]!), `${a} vs ${b}`).toBeLessThanOrEqual(tol));

function run(script: SiScript, flags = 0, offset: [number, number, number] = [0, 0, 0]): { r: SiSubRun; poses: SiPose[] } {
  const poses: SiPose[] = [];
  return { r: { sub: { flags, node: 1, script: 0, offset }, script, resolved: true, state: siBeginState(), write: (p) => poses.push(p) }, poses };
}

describe('CMD26: the SoftImage script frames (Script_Data)', () => {
  it('reads 16-byte headers and an 80-byte track per flag bit, in cursor order', () => {
    const frames = readSiFrames(pathData);
    expect(frames.map((f) => [f.at, f.flags, f.size, f.start, f.end])).toEqual([[0, 3, 176, 0, 0.5], [176, 3, 176, 0.5, 1]]);
    expect(frames[0]!.position!.key[0]).toBeCloseTo(683.03, 3);
    expect(frames[1]!.rotation!.key[3]).toBeCloseTo(0.5302, 4);
    expect(readSiFrames(new Uint8Array(0))).toEqual([]);                // MP6's f18_*.zan: 0 bytes, no frame
    expect(() => readSiFrames(pathData.subarray(0, 100))).toThrow(/runs past/);
  });

  it('the spline position is a + u(b + u(c + u d)): frame 0 at its start is its key and at its end frame 1\'s key', () => {
    const [f0] = readSiFrames(pathData);
    near(siPosition(f0!.position!, 0, true, { flags: 0, offset: [0, 0, 0] }), [683.03, 32.4391, 2697.0601], 1e-3);
    near(siPosition(f0!.position!, 0.5, true, { flags: 0, offset: [0, 0, 0] }), [771.213, 48.8133, 2740.21], 0.01);
    near(siPosition(f0!.position!, 0.5, false, { flags: 0, offset: [0, 0, 0] }), [683.03 + 88.183, 32.4391 + 16.3742, 2697.0601 + 43.1499], 0.01); // linear: key + rate u
    near(siPosition(f0!.position!, 0.3, true, { flags: 0x10, offset: [0, 0, 0] }), [683.03, 32.4391, 2697.0601], 1e-3);   // 0x10 holds the key
    near(siPosition(f0!.position!, 0, true, { flags: 1, offset: [1, 2, 3] }), [684.03, 34.4391, 2700.0601], 1e-3);         // 1 adds the offset
  });

  it('the rotation is norm(exp(v) (x) key): frame 0 at its start is its key and at its end frame 1\'s key', () => {
    const [f0] = readSiFrames(pathData);
    near(siRotation(f0!.rotation!, 0, true, { flags: 0 }), F0.R.key, 1e-4);
    near(siRotation(f0!.rotation!, 0.5, true, { flags: 0 }), F1.R.key, 1e-3);
    near(siQuatExp([0, 0, 0]), [0, 0, 0, 1], 0);
    near(siQuatExp([0, Math.PI / 4, 0]), [0, Math.SQRT1_2, 0, Math.SQRT1_2], 1e-9);          // half-angle log: |v| = pi/4 is 90 deg
    near(siQuatMul([0, 0, 0, 1], [0.1, 0.2, 0.3, 0.9]), [0.1, 0.2, 0.3, 0.9], 1e-12);
    near(siQuatMul([1, 0, 0, 0], [0, 1, 0, 0]), [0, 0, 1, 0], 1e-12);                          // i j = k: exp(v) on the left
  });

  it('a command-26 record: +4 the count, then 60-byte sub-records (+4 flags, +5 node, +7 script, +0x14 offset)', () => {
    const b = new Uint8Array(128), v = new DataView(b.buffer);
    v.setUint32(0, 0x0200001a, true); v.setUint16(4, 2, true);
    b[8 + 5] = 1; b[8 + 7] = 0; b[68 + 4] = 0x11; b[68 + 5] = 2; b[68 + 7] = 1; v.setFloat32(68 + 0x14, 5, true);
    expect(decodeSiScriptCommand(b)).toEqual([
      { flags: 0, node: 1, script: 0, offset: [0, 0, 0] },
      { flags: 0x11, node: 2, script: 1, offset: [5, 0, 0] },
    ]);
    // The effect decoder names it (was `other`): set 0's command 26 is the op the world's host runs.
    expect(decodeEffectOp({ set: 0, cmd: 26, bytes: b }, ['NA'])).toEqual({ op: 'siScript', subs: decodeSiScriptCommand(b) });
    expect(decodeEffectOp({ set: 2, cmd: 26, bytes: new Uint8Array(36) }, ['NA'])).toEqual({ op: 'other', cmd: 26, name: 'ai::SIGNAL' });
  });
});

describe('CMD26: the tick on the command\'s clock (FUN_0025f050 / FUN_0025f1b0 / FUN_0025f3c0)', () => {
  const script = siScriptOf(0x19, pathData);

  it('samples in closed form at the step\'s end: 1 s in steps of 1/60 s ends where one step of 1 s does', () => {
    const a = run(script), b = run(script);
    let clock = 0, res = { done: false, left: 0 };
    for (let i = 0; i < 60 && !res.done; i++) { res = siScriptTick([a.r], clock, 1 / 60); clock += 1 / 60 - res.left; }
    const one = siScriptTick([b.r], 0, 1);
    near(a.poses.at(-1)!.translation!, b.poses.at(-1)!.translation!, 0.01);
    // The step ends exactly at the last frame's end with no time left: not done yet (the cursor advances only while time
    // is left, D:L108620); the next tick advances it past the end and hands its whole dt on (D:L108633).
    expect(one).toEqual({ done: false, left: 0 });
    const after = siScriptTick([b.r], 1, 1 / 60);
    expect(after.done).toBe(true);
    expect(after.left).toBeCloseTo(1 / 60, 9);
    near(b.poses.at(-1)!.translation!, siPosition(readSiFrames(pathData)[1]!.position!, 0.5, true, { flags: 0, offset: [0, 0, 0] }), 1e-6);
  });

  it('is not done mid-flight and hands on nothing; done at the end hands on the time past the last frame', () => {
    const a = run(script);
    expect(siScriptTick([a.r], 0, 0.25)).toEqual({ done: false, left: 0 });
    near(a.poses.at(-1)!.translation!, siPosition(readSiFrames(pathData)[0]!.position!, 0.25, true, { flags: 0, offset: [0, 0, 0] }), 1e-6);
    const end = siScriptTick([a.r], 0.25, 1);                              // 0.75 s of flight left: 0.25 s handed on
    expect(end.done).toBe(true);
    expect(end.left).toBeCloseTo(0.25, 6);
  });

  it('waits before a frame\'s start (nothing written), and consumes the gap first', () => {
    const late = siScriptOf(0x19, scriptData([frameBytes(1, 2, 3, [F0.T])], [1]));
    const a = run(late);
    expect(siScriptTick([a.r], 0, 1)).toEqual({ done: false, left: 0 });
    expect(a.poses).toEqual([]);
    const r = siScriptTick([a.r], 1, 1.25);                                // 1 s gap, then 0.25 s into the frame
    expect(r.done).toBe(false);
    near(a.poses.at(-1)!.translation!, siPosition(readSiFrames(pathData)[0]!.position!, 0.25, true, { flags: 0, offset: [0, 0, 0] }), 1e-6);
  });

  it('an empty script (0 bytes: MP6\'s f18_*.zan) is done in the tick it begins, its time untouched', () => {
    const empty = run(siScriptOf(0x11, new Uint8Array(0)));
    expect(siScriptTick([empty.r], 0, 1 / 60)).toEqual({ done: true, left: 1 / 60 });
    expect(empty.poses).toEqual([]);
    expect(siScriptTick([], 0, 0.1)).toEqual({ done: true, left: 0.1 });  // no sub-records: done at once
  });

  it('many sub-records: done only when all are, the least time left handed on', () => {
    const short = siScriptOf(0x19, scriptData([frameBytes(3, F0.start, F0.end, [F0.T, F0.R])], [3]));
    const a = run(script), b = run(short);
    const first = siScriptTick([a.r, b.r], 0, 0.75);                     // b ends (0.25 left), a does not (0 left)
    expect(first).toEqual({ done: false, left: 0 });
    const second = siScriptTick([a.r, b.r], 0.75, 0.5);                   // a ends with 0.25 left; b is done, its dt whole
    expect(second.done).toBe(true);
    expect(second.left).toBeCloseTo(0.25, 6);
    const unresolved: SiSubRun = { ...run(script).r, resolved: false };
    expect(siScriptTick([unresolved], 0, 0.1)).toEqual({ done: true, left: 0.1 });   // a node not placed: done at once
  });
});
