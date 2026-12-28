import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseZdb, zdbMember, Zar } from '@s2u/archive';
import { GAME_FRAME_DT, GameFrameAccumulator, parseWorldRoot } from '@s2u/scene';
import { fixture } from '../../archive/test/fixtures';
import { bandStep } from '../src/sceneScroll';

/**
 * DF-11 (the Desert Glory / Fish Hook release, 2026-11-08): the sky's scroll rate, named and held.
 *
 * - **The unit** (`world.ts` `SKY_SCROLL_TICKS_READING`, research 82 §8): a `TextureScroll_Object` band adds `du, dv`
 *   times the scheduler's dT once a frame (`FUN_003c0120` D:L313834-313853, from the task "Update visual effects"), and
 *   dT is in seconds -- the state tick's `param_1`, the value it hands the pad reader, whose flush passes 1/30 for one
 *   frame (`FUN_001ebed0` D:L50795-50801; research 205 §5.2). So the multiplier is 1: `du` is texture widths a second.
 *   A reading (the decompilation), not measured running; a frame pair of Fish Hook's sky is its evidence still owed
 *   (`waterLook.spec.ts`'s MP71 `08-sky-a` / `08-sky-b`, listed and not run).
 * - **The two maps' bands** (the disc's data through `parseWorldRoot`, `MP<N>.ZED`'s `TextureScroll_Object`): Desert Glory
 *   carries none (its sky does not scroll); Fish Hook carries one, `mp71_sky` / `whispy_scroller` at (0.08, 0.01) --
 *   at the reading, a texture width every 12.5 s across u and every 100 s across v. MP6 from the committed fixture, MP71
 *   from `SOCOM_DISC` (no fixture yet: DF-2); each half skips without its source, and a skip is not a pass.
 *   These are the DATA's rates. The drift as drawn is slower: the engine moves a band in whole 1/4096ths of a texture
 *   once a game frame and drops the rest (C-4 #4; r0004 `FUN_003e2270` D4:339580-339598 -> `FUN_003e2030`
 *   D4:339514-339576; `./sceneScroll` `bandStep`), which the last two groups hold, the second over every band of every
 *   map (the committed golden of the disc's world roots).
 */
const SRC = resolve(import.meta.dirname, '../src');
const world = readFileSync(resolve(SRC, 'world.ts'), 'utf8');
const DISC = process.env.SOCOM_DISC;
const MP71 = DISC && existsSync(resolve(DISC, 'RUN/MP71.ZDB')) ? new Uint8Array(readFileSync(resolve(DISC, 'RUN/MP71.ZDB'))) : null;
const MP6 = fixture('RUN/MP6.ZDB');

const bands = (zdb: Uint8Array, stem: string) =>
  parseWorldRoot(Zar.parse(zdbMember(zdb, parseZdb(zdb), `${stem}.ZED`))).textureScroll
    .map((b) => ({ model: b.modelName, node: b.nodeName, du: Number(b.du.toFixed(6)), dv: Number(b.dv.toFixed(6)) }));

describe("the sky's scroll unit, named (world.ts)", () => {
  it('SKY_SCROLL_TICKS_READING = 1 (dT in seconds: FUN_003c0120, FUN_001ebed0), the one multiplier of the step of a band; the bare name gone', () => {
    expect(world).toMatch(/\nconst SKY_SCROLL_TICKS_READING = 1;\n/);
    // PR #6 (the Forge's cloud speed, a browser adaptation): a factor `k` on both axes, 1 for every band but a sky's and
    // for a sky's too unless the Forge sets it -- the reading stays the one multiplier of the original's rate.
    // C-4 #4: a whole step a game frame, the game frames counted off the frame's own dt.
    expect(world).toContain('for (let n = bandFrames.advance(dt); n > 0; n--) {');
    expect(world).toContain('bandStep(s.offset.value, s.carry, s.du * k * SKY_SCROLL_TICKS_READING, s.dv * k * SKY_SCROLL_TICKS_READING);');
    expect(world).toContain('const k = s.sky ? skyScrollScale : 1;');
    expect(world).toMatch(/\n  let skyScrollScale = 1; /);
    expect(world).not.toContain('SCROLL_TICKS_PER_SECOND');
  });

  it('only the Forge sets the sky scale (PR #6): no game path calls setSkyScrollScale, so a match scrolls at the read rate', () => {
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(resolve(d, e.name)) : e.name.endsWith('.ts') ? [resolve(d, e.name)] : []));
    const callers = walk(SRC).filter((f) => readFileSync(f, 'utf8').includes('setSkyScrollScale('))
      .map((f) => relative(SRC, f).replace(/\\/g, '/'));
    expect(callers).toContain('forge/page.ts');                     // the scan reads the tree (not vacuous)
    expect(callers.filter((f) => !f.startsWith('forge/') && f !== 'world.ts')).toEqual([]);
  });
});

describe.skipIf(!MP6)('Desert Glory: no scrolling band (the committed fixture)', () => {
  it('MP6.ZED holds no TextureScroll_Object band: its sky stands still', () => {
    expect(bands(MP6!, 'MP6')).toEqual([]);
  });
});

describe.skipIf(!MP71)(`Fish Hook: the one band${MP71 ? '' : ' (SOCOM_DISC with RUN/MP71.ZDB absent)'}`, () => {
  it('MP71.ZED holds one band, mp71_sky / whispy_scroller at (0.08, 0.01): 12.5 s a width across u, 100 s across v at the reading', () => {
    const got = bands(MP71!, 'MP71');
    expect(got).toEqual([{ model: 'mp71_sky', node: 'whispy_scroller', du: 0.08, dv: 0.01 }]);
    const rate = 1;   // SKY_SCROLL_TICKS_READING, pinned in the source above
    expect([1 / (got[0]!.du * rate), 1 / (got[0]!.dv * rate)].map((s) => Number(s.toFixed(3)))).toEqual([12.5, 100]);
  });
});

/** A band run over `seconds` of page frames of `dt` each, as `world.ts` `frame` runs it: its offset after. */
function run(du: number, dv: number, frames: number, dt: number): { x: number; y: number } {
  const offset = { x: 0, y: 0 }, carry: [number, number] = [0, 0], clock = new GameFrameAccumulator();
  for (let i = 0; i < frames; i++) for (let n = clock.advance(dt); n > 0; n--) bandStep(offset, carry, du, dv);
  return offset;
}
/**
 * The travel of `n` game frames in 1/4096ths, worked out apart from the code under test: a step a frame of the whole
 * part, or, where one frame's is under 1, one unit each time enough frames have gone to fill it (the carry then cleared).
 */
function travel(rate: number, n: number): number {
  const step = Math.abs(rate * GAME_FRAME_DT * 4096);
  if (step === 0) return 0;
  return Math.sign(rate) * (step >= 1 ? n * Math.floor(step) : Math.floor(n / Math.ceil(1 / step)));
}
const kept = (units: number): number => (((units / 4096) % 1) + 1) % 1;

describe('a scrolling band drifts by whole 1/4096ths a game frame (C-4 #4; FUN_003e2270 D4:339580-339598, FUN_003e2030 D4:339514-339576)', () => {
  it("Fish Hook's (0.08, 0.01): 30 game frames are 300 and 30 of 4096, whatever the page's rate", () => {
    expect(run(0.08, 0.01, 30, GAME_FRAME_DT)).toEqual({ x: 300 / 4096, y: 30 / 4096 });
    expect(run(0.08, 0.01, 60, GAME_FRAME_DT / 2)).toEqual({ x: 300 / 4096, y: 30 / 4096 });      // 60 page frames a second
    expect(run(0.08, 0.01, 144, GAME_FRAME_DT * 30 / 144)).toEqual({ x: 300 / 4096, y: 30 / 4096 });
    expect(run(0.08, 0.01, 15, GAME_FRAME_DT * 2)).toEqual({ x: 300 / 4096, y: 30 / 4096 });
  });

  it('a step a game frame and none between: the offset stands on a page frame no game frame ends in', () => {
    const offset = { x: 0, y: 0 }, carry: [number, number] = [0, 0], clock = new GameFrameAccumulator();
    const xs: number[] = [];
    for (let i = 0; i < 6; i++) { for (let n = clock.advance(GAME_FRAME_DT / 2); n > 0; n--) bandStep(offset, carry, 0.08, 0.01); xs.push(offset.x * 4096); }
    expect(xs).toEqual([0, 10, 10, 20, 20, 30]);
  });

  it("the other rates of the brief's table: MP12's sky 0.02 -> 2 a frame, Frostfire's ocean 0.04 -> 5", () => {
    expect(run(0.02, 0.04, 30, GAME_FRAME_DT)).toEqual({ x: 60 / 4096, y: 150 / 4096 });
  });

  it('a rate too small for one step is carried until it makes one; a rate of 0 (the Forge\'s cloud speed at 0) stands still; the offset stays in 0..1 either way it runs', () => {
    expect(run(0.001, 0, 7, GAME_FRAME_DT)).toEqual({ x: 0, y: 0 });
    expect(run(0.001, 0, 8, GAME_FRAME_DT)).toEqual({ x: 1 / 4096, y: 0 });
    expect(run(0.001, 0, 16, GAME_FRAME_DT)).toEqual({ x: 2 / 4096, y: 0 });
    expect(run(0.08 * 0, 0.01 * 0, 300, GAME_FRAME_DT)).toEqual({ x: 0, y: 0 });
    expect(run(0.08, -0.15, 1000, GAME_FRAME_DT)).toEqual({ x: kept(10_000), y: kept(-20_000) });
    const back = run(0, -0.15, 1, GAME_FRAME_DT);
    expect(back).toEqual({ x: 0, y: (4096 - 20) / 4096 });
  });
});

describe("every band of the disc's maps drifts at the engine's whole steps", () => {
  // The committed golden of every archive's own world root, 22 online maps and 12 of the campaign's: `@s2u/scene`'s
  // `worldRoots.parity.test.ts` holds it to the disc's bytes where a disc is.
  const golden = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../scene/test/golden/world-roots.json'), 'utf8')) as
    { roots: { stem: string; raw: { TextureScroll: [string, string, number, number][] | null } }[] };
  const maps = golden.roots.map((r) => ({ stem: r.stem, list: r.raw.TextureScroll ?? [] })).filter((r) => r.list.length > 0);

  it('34 archives, 25 of them with a band: each band, 10 s of page frames at twice the game rate, is its whole steps, never faster than the data', () => {
    expect([golden.roots.length, maps.length]).toEqual([34, 25]);
    for (const { stem, list } of maps) {
      for (const [model, node, du, dv] of list) {
        const what = `${stem} ${model}/${node} (${du}, ${dv})`;
        expect(run(du, dv, 600, GAME_FRAME_DT / 2), what).toEqual({ x: kept(travel(du, 300)), y: kept(travel(dv, 300)) });
        for (const rate of [du, dv]) {
          const step = Math.abs(rate * GAME_FRAME_DT * 4096);
          expect(Math.abs(travel(rate, 300)), what).toBeLessThanOrEqual(300 * step);
          if (step > 0) expect(Math.abs(travel(rate, 300)), `${what} moves`).toBeGreaterThan(0);
          // No rate of the disc sits on a whole step, where the console's 32-bit product and this 64-bit one could part.
          if (step > 0) expect(Math.abs(step - Math.round(step)), `${what}: ${step} steps a frame`).toBeGreaterThan(1e-3);
        }
      }
    }
  });
});
