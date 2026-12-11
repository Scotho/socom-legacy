import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseZdb, zdbMember, Zar } from '@s2u/archive';
import { parseAnimSets, siBeginState, siScriptDuration, siScriptOf, siScriptTick, type SiPose, type SiScript } from '../src';

/**
 * CMD26-MOTION (dev-disc, `SOCOM_DISC`; skipped and said without it): every SoftImage script of the multiplayer maps that
 * carry one, read through `parseAnimSets` (`ZAnimSet.siData`) and `siScriptOf`, and flown by `siScriptTick` at 1/60 s.
 * The expected values are the decode's (`CMD26-chopper-decode.md` s7, sha256 413c1547...: MP52 / MP53 at one decimal;
 * reading, pending review) -- tolerance 0.06 u, the decode's rounding -- and MP6's six `f18_*.zan`, 0 bytes (research 237
 * s6): no flight on the disc, so command 26 ends there in the tick it begins (`FUN_0025f1b0` D:L108613). The review of
 * e45123ab25 (C2): every one of the 22 multiplayer maps' 30 scripts parses whole, its frames its list entry's frame
 * count (MP6's six the only empty ones), and MP62's / MP82's `f18_plane` paths are pinned (34 frames 22.667 s; 20, 13.333 s).
 */
const DISC = process.env.SOCOM_DISC;
const RUN = DISC ? resolve(DISC, 'RUN') : null;
const HAVE = !!RUN && existsSync(RUN);

function scripts(stem: string): { path: string; object: string; script: SiScript }[] {
  const bytes = new Uint8Array(readFileSync(resolve(RUN!, `${stem}.ZDB`)));
  const set = parseAnimSets(Zar.parse(zdbMember(bytes, parseZdb(bytes), 'MZANIM.ZAR'))).sets.find((s) => s.name === 'mission')!;
  return set.siScripts.map((s, i) => ({ path: s.path, object: s.object, script: siScriptOf(s.word, set.siData![i]!) }));
}

/** Flies a script alone at 1/60 s from the command's clock 0: its first and last poses and the clock when it was done. */
function fly(script: SiScript): { first: SiPose | undefined; last: SiPose; doneAt: number } {
  const poses: SiPose[] = [];
  const r = { sub: { flags: 0, node: 1, script: 0, offset: [0, 0, 0] as [number, number, number] }, script, resolved: true, state: siBeginState(), write: (p: SiPose) => poses.push(p) };
  let clock = 0;
  for (let i = 0; i < 60 * 120; i++) {
    const res = siScriptTick([r], clock, 1 / 60);
    clock += 1 / 60 - res.left;
    if (res.done) break;
  }
  const last: SiPose = {};
  for (const p of poses) Object.assign(last, p);
  return { first: poses[0], last, doneAt: clock };
}

/** Every set of the map's `MZANIM.ZAR` with its SoftImage scripts (none where the map has no archive). */
function allScripts(stem: string): { set: string; path: string; frameCount: number; dataSize: number; script: SiScript }[] {
  const bytes = new Uint8Array(readFileSync(resolve(RUN!, `${stem}.ZDB`))), toc = parseZdb(bytes);
  if (!toc.some((e) => /MZANIM\.ZAR$/i.test(e.name))) return [];
  return parseAnimSets(Zar.parse(zdbMember(bytes, toc, 'MZANIM.ZAR'))).sets.flatMap((set) =>
    set.siScripts.map((s, i) => ({ set: set.name, path: s.path, frameCount: s.frameCount, dataSize: s.dataSize, script: siScriptOf(s.word, set.siData![i]!) })));
}

const near = (a: readonly number[] | undefined, b: readonly number[], tol: number): void => {
  expect(a).toBeDefined();
  a!.forEach((x, i) => expect(Math.abs(x - b[i]!), `${a} vs ${b}`).toBeLessThanOrEqual(tol));
};

const PATHS: { stem: string; path: string; frames: number; duration: number; start: number[]; end: number[] }[] = [
  { stem: 'MP52', path: 'data/mp52/zanim/chop_path1.anm', frames: 60, duration: 30, start: [683.0, 32.4, 2697.1], end: [3520.0, 99.7, 940.9] },
  { stem: 'MP52', path: 'data/mp52/zanim/chop_path2.anm', frames: 60, duration: 30, start: [475.2, 314.6, 3180.3], end: [4048.4, 252.0, 3019.7] },
  { stem: 'MP53', path: 'data/mp53/zanim/chop_path1A.anm', frames: 57, duration: 19, start: [2254.4, -35.7, 81.3], end: [1931.2, 137.0, 1415.9] },
  { stem: 'MP53', path: 'data/mp53/zanim/chop_path1B.anm', frames: 57, duration: 19, start: [935.1, 68.9, 373.1], end: [1957.2, 85.0, 1324.5] },
  { stem: 'MP53', path: 'data/mp53/zanim/chop_path2A.anm', frames: 57, duration: 19, start: [-208.1, 364.4, 2765.0], end: [908.2, 306.9, 2450.2] },
  { stem: 'MP53', path: 'data/mp53/zanim/chop_path2B.anm', frames: 57, duration: 19, start: [931.6, 383.2, 554.9], end: [952.7, 300.1, 2640.8] },
];

describe.skipIf(!HAVE)(`CMD26: the disc's SoftImage scripts flown${HAVE ? '' : ' (SOCOM_DISC absent: skipped)'}`, () => {
  for (const p of PATHS) {
    it(`${p.stem} ${p.path} (chopper1): ${p.frames} frames, ${p.duration} s, the decode's start and end`, () => {
      const s = scripts(p.stem).find((x) => x.path === p.path && x.object === 'chopper1')!;
      expect(s.script.spline).toBe(true);
      expect(s.script.frames.length).toBe(p.frames);
      expect(siScriptDuration(s.script)).toBeCloseTo(p.duration, 4);
      const f = fly(s.script);
      near(f.first?.translation, p.start, 0.06 + 300 / 60);           // the first tick samples 1/60 s in (at most 5 u at the paths' speeds)
      near(s.script.frames[0]!.position!.cubic.map((c) => c[0]!), p.start, 0.06);
      near(f.last.translation, p.end, 0.06);
      expect(f.doneAt).toBeGreaterThan(p.duration - 1e-3);
      expect(f.doneAt).toBeLessThan(p.duration + 1 / 60 + 1e-3);
    });
  }

  it('MP52 chop_path1 (chopper1) ends at the decode\'s rotation (0.0018, -0.0105, 0.0000, 0.9999)', () => {
    const s = scripts('MP52').find((x) => x.path === 'data/mp52/zanim/chop_path1.anm' && x.object === 'chopper1')!;
    near(fly(s.script).last.rotation, [0.0018, -0.0105, 0, 0.9999], 1e-3);
  });

  it('the hover (MP52 script 4, MP53 script 8): 40 frames, 4.0 s, identity to identity', () => {
    for (const [stem, i] of [['MP52', 4], ['MP53', 8]] as const) {
      const s = scripts(stem)[i]!;
      expect(s.path).toBe('data/mp53/zanim/chop_hover.anm');
      expect(s.script.frames.length).toBe(40);
      expect(siScriptDuration(s.script)).toBeCloseTo(4, 4);
      near(fly(s.script).last.rotation, [0, 0, 0, 1], 1e-3);
    }
  });

  it("every SoftImage script of the multiplayer maps parses whole, its frames its list entry's frame count; MP6's six alone are empty", () => {
    const stems = readdirSync(RUN!).filter((f) => /^MP\d+\.ZDB$/i.test(f)).map((f) => f.replace(/\.ZDB$/i, '').toUpperCase()).sort();
    expect(stems.length).toBe(22);
    const empty: string[] = [];
    let total = 0;
    for (const stem of stems) {
      for (const s of allScripts(stem)) {
        total++;
        const at = `${stem} ${s.set} ${s.path}`;
        expect(s.script.size, at).toBe(s.dataSize);
        expect(s.script.frames.length, at).toBe(s.frameCount);
        const last = s.script.frames.at(-1);
        expect(last ? last.at + last.size : 0, `${at}: the frames end on the data's end`).toBe(s.dataSize);
        if (s.frameCount === 0) empty.push(`${stem} ${s.path}`);
      }
    }
    expect(total).toBe(30);                                            // the 22 multiplayer maps' (the review's 711 counts the whole disc)
    expect(empty).toEqual(['f18_1', 'f18_2', 'f18_1b', 'f18_2b', 'f18_1c', 'f18_2c'].map((n) => `MP6 data/mp6/zrdr/${n}.zan`));
  });

  it("MP62 / MP82 f18_plane: MP62's two airstrike paths 34 frames, 22.667 s; MP82's 20 frames, 13.333 s", () => {
    const plane = (stem: string) => scripts(stem).filter((s) => s.object === 'f18_plane');
    const mp62 = plane('MP62'), mp82 = plane('MP82');
    expect(mp62.length).toBe(2);
    for (const s of mp62) {
      expect(s.script.frames.length, s.path).toBe(34);
      expect(siScriptDuration(s.script), s.path).toBeCloseTo(68 / 3, 3);
      expect(fly(s.script).doneAt, s.path).toBeGreaterThan(68 / 3 - 1e-3);
    }
    expect(mp82.length).toBe(1);
    expect(mp82[0]!.script.frames.length).toBe(20);
    expect(siScriptDuration(mp82[0]!.script)).toBeCloseTo(40 / 3, 3);
    expect(fly(mp82[0]!.script).doneAt).toBeLessThan(40 / 3 + 1 / 60 + 1e-3);
  });

  it('MP6: the six f18_*.zan scripts are 0 bytes -- no frame, and the tick is done at once with its time untouched', () => {
    const six = scripts('MP6');
    expect(six.map((s) => s.path)).toEqual(['f18_1', 'f18_2', 'f18_1b', 'f18_2b', 'f18_1c', 'f18_2c'].map((n) => `data/mp6/zrdr/${n}.zan`));
    for (const s of six) {
      expect(s.script.size).toBe(0);
      expect(s.script.frames).toEqual([]);
      const r = { sub: { flags: 0, node: 1, script: 0, offset: [0, 0, 0] as [number, number, number] }, script: s.script, resolved: true, state: siBeginState(), write: () => {} };
      expect(siScriptTick([r], 0, 1 / 60)).toEqual({ done: true, left: 1 / 60 });
    }
  });
});
