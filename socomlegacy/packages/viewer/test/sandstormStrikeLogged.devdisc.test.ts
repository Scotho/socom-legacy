// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Zar, parseZdb, zdbMember } from '@s2u/archive';
import { GAME_FRAME_DT, parseSceneGraph } from '@s2u/scene';
import { readMapMeta } from '../src/mapMeta';
import { groundGrid, packGround } from '../src/mover';
import { WorldState } from '../src/worldState';

/**
 * MP73's AIRSTRIKE AT CLIFFS against the original running (research 174 section 11.5): the port's own world, off the disc,
 * beside numbers read out of the captures of 2026-12-22 (two consoles, r0004 in PCSX2; `J2-A-CALLED`, `-2`, `-3`, `J2-C2B`:
 * each console's `chopper1` translation, frame clock and round pool, logged twice a frame). Decoded extracts only.
 *
 * The console's clock moves in video fields: a frame is two of them, now and then one or three.
 */
const FIELD = GAME_FRAME_DT / 2, FRAMES = 590;

/**
 * [fields since the helicopter first showed, its position]: ten logs (five strikes, two consoles) that agree with one
 * another at the same field to 0.011 units but at three fields of 1,291, where one console's log is a field off.
 */
const LOGGED: readonly (readonly [number, number, number, number])[] = [
  [1, 3493.671, 408.195, 710.046], [2, 3492.649, 407.93, 710.047], [3, 3491.031, 407.51, 710.05], [4, 3488.902, 406.959, 710.054],
  [40, 3382.765, 381.239, 710.386], [120, 3158.166, 336.486, 711.609], [160, 3045.268, 317.281, 712.204], [200, 2932.112, 299.714, 712.647],
  [240, 2818.739, 283.624, 712.838], [280, 2705.166, 268.955, 712.65], [360, 2477.478, 244.248, 710.285], [400, 2363.39, 234.983, 707.2],
  [440, 2249.169, 229.247, 701.472], [480, 2135.146, 229.379, 691.259], [520, 2022.569, 239.365, 673.336], [560, 1912.043, 256.586, 648.869],
  [600, 1799.922, 267.938, 628.641], [640, 1686.468, 275.881, 615.438], [680, 1572.386, 284.499, 612.548], [720, 1458.839, 296.248, 621.371],
  [760, 1345.122, 307.543, 625.051], [800, 1234.165, 310.834, 598.163], [840, 1122.851, 307.889, 573.103], [880, 1009.468, 310.48, 585.743],
  [920, 899.821, 321.607, 616.673], [960, 791.362, 335.306, 650.759], [1000, 680.901, 345.292, 679.112], [1040, 568.032, 348.764, 697.817],
  [1080, 453.899, 344.489, 705.0], [1120, 340.224, 332.199, 700.118], [1160, 228.41, 313.05, 684.755], [1200, 118.35, 289.941, 663.211],
  [1280, -99.64, 239.961, 613.805], [1320, -210.277, 218.437, 593.877], [1360, -290.951, 217.428, 600.066], [1362, -290.26, 217.373, 599.923],
  [1370, -290.052, 217.357, 599.88],
];

/**
 * Four consoles' frames about a strike, frame 0 being 260 before the first rocket: the frames that were not two fields
 * long, and the frame each rocket was first seen in. Two consoles of ONE strike fire 12 and 13, twice over.
 */
const CONSOLES: readonly { log: string; press: number; odd: readonly (readonly [number, number])[]; rockets: readonly number[] }[] = [
  { log: 'acalled-2 A', press: 18, rockets: [260, 268, 287, 295, 314, 411, 419, 439, 447, 466, 474, 494],
    odd: [[29, 1], [87, 1], [144, 1], [201, 1], [259, 1], [316, 1], [373, 1], [431, 1], [488, 1], [514, 3]] },
  { log: 'acalled-2 B', press: 18, rockets: [260, 268, 287, 296, 315, 411, 419, 438, 446, 466, 474, 493, 501],
    odd: [[4, 1], [61, 1], [119, 1], [176, 1], [233, 1], [291, 1], [348, 1], [405, 1], [463, 1], [520, 1], [577, 1]] },
  { log: 'c2b-1 A', press: 18, rockets: [260, 268, 287, 295, 313, 407, 415, 434, 442, 461, 469, 488],
    odd: [[23, 1], [81, 1], [138, 1], [195, 1], [253, 1], [280, 3], [286, 3], [292, 3], [309, 3], [317, 3], [331, 3], [424, 3]] },
  { log: 'c2b-1 B', press: 18, rockets: [260, 268, 287, 296, 315, 411, 419, 438, 446, 465, 474, 493, 501],
    odd: [[54, 1], [112, 1], [169, 1], [226, 1], [284, 1], [286, 3], [287, 1], [294, 3], [295, 1], [310, 3], [311, 1], [341, 1], [398, 1],
      [455, 1], [464, 3], [465, 1], [495, 3], [496, 1], [503, 3], [505, 1], [507, 3]] },
];

const disc = process.env.SOCOM_DISC, zdb = disc ? resolve(disc, 'RUN/MP73.ZDB') : '';
describe.skipIf(!disc || !existsSync(zdb))("MP73's strike beside the original's logs (SOCOM_DISC required)", () => {
  const meta = (() => {
    if (!disc || !existsSync(zdb)) return null!;
    const bytes = new Uint8Array(readFileSync(zdb)), toc = parseZdb(bytes);
    return readMapMeta(bytes, toc, 'MP73', parseSceneGraph(Zar.parse(zdbMember(bytes, toc, 'MP73_GEO.ZED'))));
  })();
  const strike = (fire: () => void = () => undefined) => {
    const ground = packGround({ atomCount: 8192, posts: 16, cellDim: 200, cellsX: 1, cellsZ: 1, originX: 0, originZ: 0 }, [], []);
    const world = new WorldState(meta, ground, groundGrid(ground), { fire });
    world.applyInitial();
    const cliffs = meta.actions.find((_, i) => world.actionHasFlight(i))!;
    expect(cliffs.anims).toEqual(['airstrike_1']);
    return { world, press: () => expect(world.executeAction(cliffs.valve, true)).toBe(true) };
  };
  const at = (world: WorldState) => world.nodePose('worldmodel/chopper1')?.translation ?? null;

  it("the helicopter stands where the original's stood, field by field, from its first to its parking place", () => {
    const { world, press } = strike();
    press();
    let steps = 0;
    while (!at(world) && steps < 1000) { world.step(FIELD); steps++; }
    expect(steps).toBeLessThan(1000);
    // The port's first pose is the path's own start; the original's first logged one has its first frame flown already.
    const flown = [at(world)!.slice()];
    for (let f = 1; f <= LOGGED.at(-1)![0]; f++) { world.step(FIELD); flown.push(at(world)!.slice()); }
    const off = LOGGED.map(([f, x, y, z]) => Math.hypot(flown[f]![0]! - x, flown[f]![1]! - y, flown[f]![2]! - z));
    // It flies about 3 units a field: 0.1 is a thirtieth of one. Measured here: 0.057 at most.
    expect(Math.max(...off)).toBeLessThan(0.1);
  });

  it.each(CONSOLES)("$log: stepped by that console's own frames, the port fires its rockets in its frames", ({ press: from, odd, rockets }) => {
    let frame = 0;
    const fired: number[] = [], lengths = new Map(odd);
    const { world, press } = strike(() => { fired.push(frame); });
    press();
    for (frame = from; frame < FRAMES; frame++) world.step((lengths.get(frame) ?? 2) * FIELD);
    expect(fired).toEqual([...rockets]);
  });

  it("on the room's even ticks it is always 12: the thirteenth is the console's uneven frames, not the program's", () => {
    let fired = 0;
    const { world, press } = strike(() => { fired++; });
    press();
    for (let t = 0; t < 60 * 40; t++) world.step(1 / 60);
    expect(fired).toBe(12);
  });
});
