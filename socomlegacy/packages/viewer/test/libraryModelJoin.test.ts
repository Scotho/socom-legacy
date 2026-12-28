import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FsAssetSource } from '@s2u/archive/node';
import { FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { applyR0004MapPatch, decodeEffectProgram, hullModels, NODE_CALLER, NODE_ROOT, parseAnimSets, parseSceneGraph, ZCMD, type EffectOp, type EffectProgram, type SceneNode, type ZAnimAnimation } from '@s2u/scene';
import { InstancedMesh, Matrix4, Mesh, type Object3D } from 'three';
import { LIBRARY_JOIN_HELD_OUT_PLACEHOLDER, loadMap, type LoadedMap } from '../src/loadMap';
import { readMapMeta } from '../src/mapMeta';
import { buildPageWorld, type PageWorldHooks } from '../src/matchWorld';
import { buildWorld } from '../src/world';
import type { WorldState } from '../src/worldState';

/**
 * LIBRARY-MODEL-JOIN (LATER 1238, research 436 s4; reading, pending review): an instance node whose model the map's own
 * graph does not hold resolves, in the original, through the registered asset libraries -- `FUN_00310da0`
 * (D:L212317-212372) asks `FUN_0031fd10` (D:L221084-221088) -> `FUN_00320f10(0x45c3c0, name)` (D:L221752-221773), which
 * walks the registered list in order and asks each library (`FUN_00312120` D:L213014-213036, a case-insensitive name
 * compare), first hit wins -- and copies the model whole (`FUN_00317d90`): drawn and collided alike. The port's hull joined
 * the libraries already (`hullModels`, LATER 1003); the draw joined only the turrets' parts, so Crossroads' sky
 * (`ZM72 : mp72_sky`), MP53's `SP53 : sky` (its mist with it) and MP52's seven smashed cars
 * (`BM52 : mp52_car_smashed01`) collided but were not drawn -- and, the loader over every map found, the pavehawks of
 * MP10, MP11 and MP82 and the campaign maps' library props. The fix draws every library instance from the hull's own
 * joined set; the hull, the merged world and the turrets are pinned unchanged on every map of the disc, the props as
 * before plus exactly what the join adds (the numbers are the loader's before the change, taken on this host off the
 * committed fixtures and the disc).
 */
const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));
const fixtureAbsent = !existsSync(resolve(FIXTURES, 'RUN/MP72.ZDB'));
/** The disc, `SOCOM_DISC` (the dev-disc tier); the maps not among the committed fixtures. */
const DISC = process.env.SOCOM_DISC && existsSync(resolve(process.env.SOCOM_DISC, 'RUN/MP52.ZDB')) ? process.env.SOCOM_DISC : null;

/** Crossroads is read by two cases, so it is kept; every other map is loaded once and let go (the host's memory). */
let mp72: Promise<LoadedMap> | null = null;
function load(root: string, stem: string): Promise<LoadedMap> {
  if (stem !== 'MP72') return loadMap(new FsAssetSource(root), `RUN/${stem}.ZDB`);
  return (mp72 ??= loadMap(new FsAssetSource(root), `RUN/${stem}.ZDB`));
}
type Prop = LoadedMap['props'][number];
const propsOf = (map: LoadedMap, model: string): Prop[] => map.props.filter((p) => p.modelName === model);
/** Every placement's translation (column-major: 12..14) and path, of the props drawing `model`. */
function placementsOf(map: LoadedMap, model: string): { at: [number, number, number]; path: string; alternate: boolean }[] {
  return propsOf(map, model).flatMap((p) => Array.from({ length: p.matrices.length / 16 }, (_, i) => ({
    at: [p.matrices[i * 16 + 12]!, p.matrices[i * 16 + 13]!, p.matrices[i * 16 + 14]!] as [number, number, number],
    path: p.paths?.[i] ?? '', alternate: p.alternate,
  })));
}
const near = (a: readonly number[], b: readonly number[], tol = 0.1): boolean => a.every((v, k) => Math.abs(v - b[k]!) <= tol);
const noChain = (map: LoadedMap): string[] => map.diagnostics.filter((d) => /no such chain/.test(d));
const turretShape = (map: LoadedMap): string[] => map.props.filter((p) => /turret/i.test(p.modelName))
  .map((p) => `${p.modelName} n=${p.matrices.length / 16} parts=${p.parts.length} ${(p.paths ?? []).join(',')}`).sort();

/** The loader's counts before the change (hull polygons, merged world draws, prop groups), per map: every map on the disc. */
const BEFORE: Record<string, { hull: number; world: number; props: number }> = {
  // MP72's hull: the disc's 9866 and CROSSROADS-ARCH-UNDERSIDE's 13 downward twins (`scene/src/archUnderside.ts`, an
  // owner's departure, MISSION OT.R236 (1): the two arches' 12, the SEAL flat passage's 1) -- not the join's.
  MP72: { hull: 9866 + 13, world: 164, props: 205 }, MP2: { hull: 3321, world: 142, props: 185 },
  MP6: { hull: 5887, world: 92, props: 342 }, MP71: { hull: 8948, world: 393, props: 150 },
  MP11: { hull: 3640, world: 140, props: 58 },
  MP1: { hull: 9291, world: 163, props: 216 }, MP5: { hull: 7507, world: 177, props: 47 },
  MP7: { hull: 8387, world: 113, props: 168 }, MP8: { hull: 11853, world: 195, props: 24 },
  MP9: { hull: 14714, world: 235, props: 369 }, MP10: { hull: 10770, world: 248, props: 73 },
  // MP12's hull: the disc's 7970 and RUINS-TERRACE-WEDGE's one face on the terrace over the wedge
  // (`scene/src/ruinsTerraceWedge.ts`, an owner's departure, HUMAN_TASKS H543; research 462 s3-s4) -- not the join's.
  MP12: { hull: 7970 + 1, world: 121, props: 64 }, MP51: { hull: 9006, world: 323, props: 180 },
  MP52: { hull: 4734, world: 335, props: 40 }, MP53: { hull: 7659, world: 356, props: 6 },
  MP61: { hull: 5632, world: 420, props: 137 }, MP62: { hull: 6439, world: 333, props: 78 },
  MP64: { hull: 13138, world: 288, props: 280 }, MP73: { hull: 14202, world: 532, props: 250 },
  // MP81 / M81 world +1 / +2: step 1b (LATER 1954) keeps their spun fan blades' chunks apart (lodDrawsDisc SPIN_SPLIT).
  MP81: { hull: 4204, world: 363, props: 150 }, MP82: { hull: 19494, world: 500, props: 88 },
  MP83: { hull: 15643, world: 534, props: 344 },
  M51: { hull: 14617, world: 749, props: 48 }, M52: { hull: 10765, world: 529, props: 199 },
  M53: { hull: 12033, world: 565, props: 365 }, M61: { hull: 9130, world: 718, props: 203 },
  M62: { hull: 15157, world: 511, props: 158 }, M63: { hull: 11725, world: 233, props: 283 },
  M71: { hull: 17604, world: 562, props: 97 }, M72: { hull: 15857, world: 987, props: 156 },
  M73: { hull: 16394, world: 588, props: 128 }, M81: { hull: 15586, world: 218, props: 282 },
  M82: { hull: 13772, world: 468, props: 440 }, M83: { hull: 9937, world: 373, props: 449 },
};
/**
 * The prop groups the join adds, by library model, per map (none on any other). The read-only census before the build saw
 * 13 multiplayer maps; the loader over all 34 found the same instances there and these besides: the pavehawk on MP10,
 * MP11 and MP82, and the campaign maps' library props (M71 the most: 71 groups of signs, crates, nets, kitchen pieces,
 * lamps). M72's second tank (`tank2`) joins the first's groups as a second member (no group more).
 */
const ADDED: Record<string, Record<string, number>> = {
  MP72: { mp72_sky: 1 }, MP11: { pavehawk: 5 }, MP10: { pavehawk: 5 }, MP82: { pavehawk: 5 },
  MP52: { mp52_car_smashed01: 7, pavehawk: 5 }, MP53: { sky: 3, pavehawk: 5 },
  M51: { car_benz_black: 12 }, M53: { ivy: 3, ivy2: 2, m53_benz_blue: 3, m53_benz_red: 3 },
  M61: { car_komet_broke1: 3, truck_blue_old: 18 }, M63: { security_camera: 3, truck_foodservice: 2 },
  M82: { ka50ig: 8, security_camera: 3 }, M83: { bell430_destroyed: 9 },
};
/**
 * Held out of the join (`LIBRARY_JOIN_HELD_OUT_PLACEHOLDER`, the owner 2026-11-29): M62's AH-6 (`ah6`, five groups the join
 * would add) is not drawn -- the port's draw before the join drew none of it -- while its hull is unchanged (BEFORE).
 */
const HELD_OUT_GROUPS: Record<string, Record<string, number>> = { M62: { ah6: 5 } };
/** M71's added groups, too many models to list one by one. */
const M71_ADDED = 71;
const added = (stem: string): number => stem === 'M71' ? M71_ADDED : Object.values(ADDED[stem] ?? {}).reduce((a, b) => a + b, 0);
/** Crossroads' turret groups before the change: the join must leave them as they were. */
const MP72_TURRETS = 11;

/**
 * The review fold's J1: the opening state of a library part, its zAnim references resolved over the JOINED graph -- the
 * set the draw places (`place`'s `alternate`). A reference to a node inside a library model reached no placement while the
 * opening was read off the map's own graph, so a part switched off at the start (bit 31) was drawn: M83's wreck's
 * `fuse_back`, `fuse_front`, `bad_parts` (`no_broken_bell430`); M71's seven lamps' `bulboff` beside their `bulb`
 * (`break_lite01`..`07`); M71's and M72's tanks' `destroyed` (`tank1startpoint`, `tank2_call_destroy`). The pavehawk's
 * still rotors (MP52, MP53, MP82) are off by the same references, latent while `chopper1` is off as a whole. Each root
 * here: every drawn placement at or under it opens `alternate` as given, and there is one.
 */
const OPENING: Record<string, Record<string, boolean>> = {
  M83: Object.fromEntries([['fuse_back', true], ['fuse_front', true], ['bad_parts', true]]
    .map(([n, off]) => [`worldmodel/broken_bell430/bell430_destroyed=bell430_destroyed/${n}`, off as boolean])),
  M71: {
    ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7].flatMap((k) => [
      [`worldmodel/break_lite0${k}/light_round=light_round/bulboff`, true], [`worldmodel/break_lite0${k}/light_round=light_round/bulb`, false]])),
    'worldmodel/tank1/t72_tankyellow=t72_tankyellow/destroyed': true, 'worldmodel/tank1/t72_tankyellow=t72_tankyellow/healthy': false,
    'worldmodel/tank1/t72_tankyellow=t72_tankyellow/parts': true,
  },
  M72: Object.fromEntries(['tank1', 'tank2'].flatMap((t) => [[`worldmodel/${t}/t72_tankyellow=t72_tankyellow/destroyed`, true],
    [`worldmodel/${t}/t72_tankyellow=t72_tankyellow/healthy`, false], [`worldmodel/${t}/t72_tankyellow=t72_tankyellow/parts`, true]])),
  ...Object.fromEntries(['MP52', 'MP53', 'MP82'].map((stem) => [stem, {
    'worldmodel/chopper1/pavehawk=pavehawk/rot/mainrotorstill': true, 'worldmodel/chopper1/pavehawk=pavehawk/rot/tailrotorstill': true,
  }])),
};
/** L1: `LoadedMap.libraryOff`'s length per map -- the library parts off at the start; none on any other map. */
const LIBRARY_OFF: Record<string, number> = { M71: 9, M72: 4, M83: 3, MP52: 2, MP53: 2, MP82: 2 };
/** Every prop placement's path and `alternate`. */
const allPlacements = (map: LoadedMap): { path: string; alternate: boolean }[] =>
  map.props.flatMap((p) => (p.paths ?? []).map((path) => ({ path, alternate: p.alternate })));
const under = (path: string, root: string): boolean => path === root || path.startsWith(`${root}/`) || path.startsWith(`${root}=`);
/** The opening `alternate` of every placement under each of `OPENING[stem]`'s roots, as a map root -> the distinct values. */
function openingOf(map: LoadedMap, stem: string): Record<string, boolean[]> {
  const all = allPlacements(map);
  return Object.fromEntries(Object.keys(OPENING[stem] ?? {}).map((root) =>
    [root, [...new Set(all.filter((p) => under(p.path, root)).map((p) => p.alternate))]]));
}
const opensAs = (map: LoadedMap, stem: string): void => {
  expect(openingOf(map, stem), `${stem}: the library parts' opening state`)
    .toEqual(Object.fromEntries(Object.entries(OPENING[stem] ?? {}).map(([root, off]) => [root, [off]])));
};

/** The hull and the merged world as before, the props as before plus what the join adds, and every chunk found. */
function asBefore(map: LoadedMap, stem: string): void {
  expect({ hull: map.collision.polygons, world: map.world.length }).toEqual({ hull: BEFORE[stem]!.hull, world: BEFORE[stem]!.world });
  expect(map.props.length).toBe(BEFORE[stem]!.props + added(stem));
  for (const [model, groups] of Object.entries(ADDED[stem] ?? {})) expect(propsOf(map, model).length, `${stem} ${model}`).toBe(groups);
  expect(noChain(map)).toEqual([]);
  opensAs(map, stem);
  expect(map.libraryOff?.length ?? 0, `${stem}: libraryOff`).toBe(LIBRARY_OFF[stem] ?? 0);
}

describe.skipIf(fixtureAbsent)(`LIBRARY-MODEL-JOIN on the committed fixtures${fixtureAbsent ? ` (${FIXTURES_ABSENT})` : ''}`, () => {
  it("Crossroads draws its sky (ZM72 : mp72_sky) at its instance's transform (1000, 0, 1500), switched on, its chunks found", async () => {
    const map = await load(FIXTURES, 'MP72');
    const sky = placementsOf(map, 'mp72_sky');
    expect(sky.map((s) => s.path)).toEqual(['worldmodel/mp72_sky=mp72_sky']);
    expect(near(sky[0]!.at, [1000, 0, 1500])).toBe(true);
    expect(sky[0]!.alternate).toBe(false);
    expect(propsOf(map, 'mp72_sky').flatMap((p) => p.parts).length).toBeGreaterThan(0);
    expect(noChain(map)).toEqual([]);
  }, 180_000);

  it('Crossroads: the hull and the turrets unchanged; one prop group more (the sky)', async () => {
    const map = await load(FIXTURES, 'MP72');
    asBefore(map, 'MP72');
    expect(turretShape(map).length).toBe(MP72_TURRETS);
    expect(turretShape(map).every((l) => / n=1 /.test(l))).toBe(true);
  }, 180_000);

  it.each(['MP2', 'MP6', 'MP71'])('%s (no library instance but its turrets): draws and collides exactly as before', async (stem) => {
    asBefore(await load(FIXTURES, stem), stem);
  }, 180_000);

  it('MP11: its pavehawk (PAVE) drawn where its node stands, (1080, 239, 1604), on at the start (no zAnim switch); the rest as before', async () => {
    const map = await load(FIXTURES, 'MP11');
    asBefore(map, 'MP11');
    const hawk = placementsOf(map, 'pavehawk');
    expect(hawk.length).toBe(5);
    expect(hawk.every((h) => !h.alternate)).toBe(true);
    expect(hawk.some((h) => h.path === 'worldmodel/chopper1/pavehawk=pavehawk/rot' && near(h.at, [1080, 239, 1604], 1))).toBe(true);
  }, 180_000);
});

const DISC_ONLY = Object.keys(BEFORE).filter((s) => !['MP72', 'MP2', 'MP6', 'MP71', 'MP11', 'MP52', 'MP53', 'M72', 'M62'].includes(s));

/** The helicopters' rotor nodes (LATER 1238; research 237 s8): the AH-6's blades and blurs, the Pave Hawk's four. */
const ROTOR = /^(mainrotor|mainrotorstill|tailrotor|tailrotorstill|mr_blur|tr_blur)$/i;
/** One op of the census: an op that names a rotor node. */
interface RotorOp { anim: string; flags: number; op: string; node: string; via?: string; from?: number; to?: number }
interface RotorCensus {
  names: Set<string>; ops: RotorOp[]; si: Set<string>; unresolved: string[];
  /**
   * The animations an op of which names NODE_CALLER while no program of the map hands one a caller: the host's or the
   * game's to give. An animation some program hands a caller is not listed, even where the host may call it too (a mixed
   * caller): the host's part of a mixed caller is not shown here.
   */
  hostCaller: Set<string>;
  /** Per callee (lower case): the nodes the map's programs hand it as type-3 records -- flag 4's caller, flag 1's copy -- its NODE_CALLER. */
  handed: Map<string, Set<string>>;
  /** Per callee (lower case): the nodes handed it as type-2 records -- flag 2's node at +8, flag 1's copy; what reads a type-2 record is unread. */
  handedTwo: Map<string, Set<string>>;
  /** Every node a FOR_CHILDREN of the map's programs binds its variable to. */
  loopBound: Set<string>;
  /** The calls carrying flag 1 or 2, `<caller> -> <callee> flags 0x<word & 3>`, once each in program order. */
  flagged: string[];
}
/**
 * A CALL_ANIMATION op with the two fields the decoder does not keep (`decodeEffectOp` keeps flag 4's `caller` and flag 8's
 * `place`): the command's u16 at +4 (`handFlags`) and flag 2's node, the byte at +8 (`typeTwo`). r0004 `FUN_0025e130`
 * (D4:L114004-114046): flag 1 copies every input record of the calling animation (the list at its +0x18), its type-3
 * caller node included; flag 2 hands the node at +8 as a type-2 record; flag 4 the node at +9 as a type-3 record.
 */
type CensusCall = Extract<EffectOp, { op: 'call' }> & { handFlags?: number; typeTwo?: number };
/** A decoded program with each call's `handFlags` and `typeTwo` read off the command's own bytes (the commands the decoder reads). */
function withHandFlags(anim: ZAnimAnimation): EffectProgram {
  const p = decodeEffectProgram(anim);
  p.sequences.forEach((s, i) => {
    const cmds = anim.sequences[i]!.commands.filter((c) => !(c.set === 0 && c.cmd === ZCMD.QUAD_ALIGN));
    s.ops.forEach((o, k) => {
      if (o.op !== 'call') return;
      const b = cmds[k]!;
      if (b.set !== 0 || b.cmd !== ZCMD.CALL_ANIMATION) throw new Error(`${anim.name}: op ${k} is not CALL_ANIMATION`);
      Object.assign(o, { handFlags: (b.bytes[4] ?? 0) | ((b.bytes[5] ?? 0) << 8), typeTwo: ((b.bytes[8] ?? 0) << 24) >> 24 });
    });
  });
  return p;
}
/**
 * The census over a map's decoded programs: every op that names a node `rotor` matches -- directly by its reference, or
 * through a FOR_CHILDREN variable, or through NODE_CALLER -- taken to its fixed point over the map's programs.
 * - A FOR_CHILDREN binds its variable to each child of the loop's parent (`childrenOf`, the scene's own graph: null when
 *   no node is so named; r0004 `FUN_0025ef60` D4:L114472-114498), nested loops through the outer variable's children.
 *   The slot is the animation INSTANCE's (the child written into the instance's reference table, D4:L114496-114497; every
 *   sequence resolves the same slot, `FUN_002703f0` D4:L124801-124806), so an op of any sequence on the variable reaches
 *   every child any loop of the program binds it to -- and, outside a loop of its own sequence over it, the reference's
 *   own name too (the census over-counts, never under).
 * - NODE_CALLER is the nodes the program's callers hand it as type-3 records: a CALL_ANIMATION's flag 4 (`caller`,
 *   D:L107605-107613; `FUN_0026f4e0` D:L118164-118168) and flag 1, which copies the caller's own records to the callee
 *   (`FUN_0025e130` D4:L114004-114021); flag 2's node (D4:L114023-114034) is kept apart, `handedTwo`. Flag 1 also
 *   forwards the records the HOST gave the caller, which the census cannot see: where the host starts A on a node and A
 *   calls B with flag 1, the host's node is counted in neither A's nor B's set (the mixed-caller limit, reached through flag 1).
 * - NODE_ROOT resolves to the root reference's name only: the original takes the instance's node first (+0x3c) and falls
 *   back to the root reference (D4:L124788-124798), so an op on NODE_ROOT of an animation the host starts on a node is
 *   counted nowhere here.
 * A loop whose parent resolves to no node is said in `unresolved`, never passed.
 */
function rotorCensus(programs: readonly EffectProgram[], rotor: RegExp, childrenOf: (name: string) => string[] | null): RotorCensus {
  type Bound = { names: string[]; via?: string };
  type Handed = Map<string, Map<string, string | undefined>>;   // callee (lower case) -> node handed in -> its loop's parent
  const callers: Handed = new Map(), typeTwo: Handed = new Map();
  // Per program (lower case) and loop variable: every child a FOR_CHILDREN of the program binds it to -> the loop's parent.
  const loopKids = new Map<string, Map<number, Map<string, string>>>();
  const hand = (into: Handed, callee: string, node: string, via: string | undefined): boolean => {
    const m = into.get(callee) ?? new Map<string, string | undefined>();
    into.set(callee, m);
    if (m.has(node)) return false;
    m.set(node, via);
    return true;
  };
  for (;;) {
    let grew = false;
    const names = new Set<string>(), si = new Set<string>(), hostCaller = new Set<string>();
    const ops: RotorOp[] = [], unresolved: string[] = [], flagged: string[] = [];
    for (const a of programs) {
      const key = a.name.toLowerCase();
      for (const r of a.nodes) names.add(r.toLowerCase());
      const handed = callers.get(key);
      const kidsOf = loopKids.get(key) ?? new Map<number, Map<string, string>>();
      loopKids.set(key, kidsOf);
      for (const seq of a.sequences) {
        const open: number[] = [];   // the variables of this sequence's open loops
        // The nodes an index names: the program's loop children of it, and (outside an open loop over it) the reference's
        // own name -- NODE_ROOT the root reference, NODE_CALLER the nodes its callers hand in; a NODE_CALLER no program
        // hands in is the host's.
        const target = (index: number): Bound[] => {
          const out: Bound[] = [...(kidsOf.get(index) ?? [])].map(([n, via]) => ({ names: [n], via }));
          if (open.includes(index)) return out;
          if (index === NODE_CALLER) {
            if (!handed?.size) { hostCaller.add(a.name); return out; }
            return [...out, ...[...handed].map(([n, via]) => ({ names: [n], ...(via ? { via } : {}) }))];
          }
          const own = index === NODE_ROOT && a.root > 0 ? a.nodes[a.root] : index >= 0 ? a.nodes[index] : undefined;
          return own === undefined ? out : [...out, { names: [own] }];
        };
        for (const op of seq.ops) {
          if (op.op === 'endForChildren') { open.pop(); continue; }
          // Every node an op names: command 21's motion node, command 26's sub-scripts' nodes (0 ends a sub at once, `SiSub.node`), a FOR_CHILDREN's parent, a plain node.
          const indices = op.op === 'motion' ? [op.motion.node] : op.op === 'siScript' ? op.subs.map((s) => s.node).filter((n) => n !== 0)
            : op.op === 'forChildren' ? [op.parent] : 'node' in op && typeof op.node === 'number' ? [op.node] : [];
          for (const index of indices) for (const { names: nodes, via } of target(index)) for (const node of nodes) {
            if (op.op === 'siScript') si.add(node.toLowerCase());
            if (!rotor.test(node)) continue;
            ops.push({ anim: a.name, flags: a.flags, op: op.op, node, ...(via ? { via } : {}), ...(op.op === 'opacity' ? { from: op.from, to: op.to } : {}) });
          }
          if (op.op === 'call') {
            const c = op as CensusCall, callee = op.anim.toLowerCase();
            const word = c.handFlags ?? (op.caller !== undefined ? 4 : 0);   // a hand-built call without the word: flag 4 iff a caller
            const f = `${a.name} -> ${op.anim} flags 0x${(word & 3).toString(16)}`;
            if ((word & 3) !== 0 && !flagged.includes(f)) flagged.push(f);
            if ((word & 1) !== 0) {
              for (const [n, via] of handed ?? []) grew = hand(callers, callee, n, via) || grew;
              for (const [n, via] of typeTwo.get(key) ?? []) grew = hand(typeTwo, callee, n, via) || grew;
            }
            // Index 0 hands nothing: r0004 `FUN_002703f0` returns null for it (D4:L124776-124778).
            if ((word & 2) !== 0 && c.typeTwo !== undefined && c.typeTwo !== 0) {
              for (const { names: nodes, via } of target(c.typeTwo)) for (const n of nodes) grew = hand(typeTwo, callee, n, via) || grew;
            }
            if ((word & 4) !== 0 && op.caller !== undefined && op.caller !== 0) {
              for (const { names: nodes, via } of target(op.caller)) for (const n of nodes) grew = hand(callers, callee, n, via) || grew;
            }
          }
          if (op.op !== 'forChildren') continue;
          const parents = target(op.parent).flatMap((b) => b.names);
          if (parents.length === 0) unresolved.push(`${a.name}: FOR_CHILDREN over node ${op.parent}: not a reference`);
          const kids = kidsOf.get(op.variable) ?? new Map<string, string>();
          kidsOf.set(op.variable, kids);
          for (const p of parents) {
            const c = childrenOf(p);
            if (c === null) unresolved.push(`${a.name}: FOR_CHILDREN over ${p}: no node so named`);
            else for (const k of c) if (!kids.has(k)) { kids.set(k, p); grew = true; }
          }
          open.push(op.variable);
        }
      }
    }
    if (!grew) {
      const sets = (h: Handed): Map<string, Set<string>> => new Map([...h].map(([k, m]) => [k, new Set(m.keys())]));
      const loopBound = new Set([...loopKids.values()].flatMap((byVar) => [...byVar.values()].flatMap((m) => [...m.keys()])));
      return { names, ops, si, unresolved: [...new Set(unresolved)], hostCaller, handed: sets(callers), handedTwo: sets(typeTwo), loopBound, flagged };
    }
  }
}

/**
 * A FOR_CHILDREN parent's children by the scene's own reader: the map's graph with the libraries joined (`hullModels`,
 * the instance's model copied whole, `FUN_00317d90`), every node so named (case-insensitive) giving its children, and an
 * instance node the children of its model's root besides (its copy's, `.../pavehawk=pavehawk/rot`). Null: no node so named.
 */
function sceneChildren(bytes: Uint8Array, toc: ReturnType<typeof parseZdb>, stem: string): (name: string) => string[] | null {
  const models = parseSceneGraph(Zar.parse(zdbMember(bytes, toc, `${stem}_GEO.ZED`)));
  applyR0004MapPatch(models, stem);
  const joined = hullModels(bytes, toc, stem, models);
  const byModel = new Map(joined.map((m) => [m.name.toLowerCase(), m]));
  const kids = new Map<string, string[]>();
  const walk = (n: SceneNode): void => {
    const list = kids.get(n.name.toLowerCase()) ?? [];
    const own = [...n.children, ...(n.modelName !== null ? byModel.get(n.modelName.toLowerCase())?.children ?? [] : [])];
    for (const c of own) if (!list.includes(c.name)) list.push(c.name);
    kids.set(n.name.toLowerCase(), list);
    n.children.forEach(walk);
  };
  joined.forEach(walk);
  return (name) => kids.get(name.toLowerCase()) ?? null;
}

/**
 * The census's own reach (the binding review of 1d6edcabe5, finding 1): a FOR_CHILDREN binds its variable to each child
 * of its parent in turn (r0004 `FUN_0025ef60` D4:L114472-114498: the parent's child list at +0x68, the i-th child written
 * into the variable's reference; r0001 `FUN_0025e3f0` D:L108029-108072), so an op on the variable inside the loop reaches
 * every child. A loop over a rotor's parent must be counted, and a loop whose parent the scene does not resolve must be
 * said, never passed as "no switch".
 */
describe('the rotor census: an op on a FOR_CHILDREN variable reaches the parent\'s children', () => {
  const program = (nodes: string[], ops: EffectOp[]): EffectProgram =>
    ({ name: 'probe', root: 0, flags: 0x21, nodes, sequences: [{ name: 's', activation: 1, ops }] }) as unknown as EffectProgram;
  const children: Record<string, string[]> = { rot: ['mainrotorstill', 'mainrotor'], chopper1: ['pavehawk'], pavehawk: ['rot'] };
  const childrenOf = (n: string): string[] | null => children[n.toLowerCase()] ?? null;

  it('a loop over `rot` switching its variable off and fading it counts each rotor child', () => {
    const census = rotorCensus([program(['NA', 'rot', 'each'], [
      { op: 'forChildren', parent: 1, variable: 2 }, { op: 'active', node: 2, on: false },
      { op: 'opacity', node: 2, from: 1, to: 0, rate: -1, seconds: 1 }, { op: 'endForChildren' }])], ROTOR, childrenOf);
    expect(census.ops.map((o) => `${o.op} ${o.node} via ${o.via}`)).toEqual(
      ['active mainrotorstill via rot', 'active mainrotor via rot', 'opacity mainrotorstill via rot', 'opacity mainrotor via rot']);
  });

  it('a nested loop (chopper1 -> pavehawk -> rot) reaches the rotors through the inner variable', () => {
    const census = rotorCensus([program(['NA', 'chopper1', 'a', 'b', 'c'], [
      { op: 'forChildren', parent: 1, variable: 2 }, { op: 'forChildren', parent: 2, variable: 3 }, { op: 'forChildren', parent: 3, variable: 4 },
      { op: 'active', node: 4, on: true }, { op: 'endForChildren' }, { op: 'endForChildren' }, { op: 'endForChildren' }])], ROTOR, childrenOf);
    expect(census.ops.map((o) => `${o.op} ${o.node}`)).toEqual(['active mainrotorstill', 'active mainrotor']);
  });

  it('a loop whose parent the scene does not hold, or the caller\'s node, is said unresolved', () => {
    const census = rotorCensus([program(['NA', 'nosuchnode', 'each'], [
      { op: 'forChildren', parent: 1, variable: 2 }, { op: 'active', node: 2, on: false }, { op: 'endForChildren' },
      { op: 'forChildren', parent: NODE_CALLER, variable: 2 }, { op: 'active', node: 2, on: false }, { op: 'endForChildren' }])], ROTOR, childrenOf);
    expect(census.unresolved).toEqual(['probe: FOR_CHILDREN over nosuchnode: no node so named', 'probe: FOR_CHILDREN over node -6: not a reference']);
  });

  it('a loop that hands its variable to a CALL_ANIMATION as the caller reaches the children through the callee\'s NODE_CALLER', () => {
    const census = rotorCensus([
      program(['NA', 'rot', 'each'], [{ op: 'forChildren', parent: 1, variable: 2 }, { op: 'call', anim: 'flypart', caller: 2 }, { op: 'endForChildren' }]),
      { ...program(['NA'], [{ op: 'opacity', node: NODE_CALLER, from: 1, to: 0, rate: -1, seconds: 1 }]), name: 'flypart' } as EffectProgram,
    ], ROTOR, childrenOf);
    expect(census.ops.map((o) => `${o.anim} ${o.op} ${o.node} via ${o.via}`)).toEqual(['flypart opacity mainrotorstill via rot', 'flypart opacity mainrotor via rot']);
  });

  // The slot is the animation instance's (D2): outside its loop the variable holds the own reference, or a child while
  // a loop runs (another sequence's), or null past the end -- the census takes the own name and every child.
  it('outside its loop an op on the variable is counted by the reference\'s own name and the loop\'s children (the census over-counts, never under)', () => {
    const census = rotorCensus([program(['NA', 'rot', 'mainrotor'], [
      { op: 'forChildren', parent: 1, variable: 2 }, { op: 'endForChildren' }, { op: 'opacity', node: 2, from: 1, to: 0.5, rate: -1, seconds: 1 }])], ROTOR, childrenOf);
    expect(census.ops.map((o) => `${o.op} ${o.node} via ${o.via ?? '-'}`)).toEqual(
      ['opacity mainrotorstill via rot', 'opacity mainrotor via rot', 'opacity mainrotor via -']);
  });

  // The delta re-read's D1 (r0004 `FUN_0025e130` D4:L114004-114046): CALL_ANIMATION's flag word (u16 +4, `handFlags`, which
  // the decoder does not keep) -- flag 1 copies every input record of the calling animation, its type-3 caller node
  // included, to the callee; flag 2 hands the node at +8 (`typeTwo`) as a type-2 record; flag 4 the node at +9 as type 3.
  const call = (anim: string, handFlags: number, extra: { caller?: number; typeTwo?: number } = {}): EffectOp =>
    ({ op: 'call', anim, handFlags, ...extra }) as unknown as EffectOp;

  it('a flag-1 call hands the callee its caller\'s own nodes: a loop child handed on twice reaches NODE_CALLER', () => {
    const census = rotorCensus([
      program(['NA', 'rot', 'each'], [{ op: 'forChildren', parent: 1, variable: 2 }, call('middle', 4, { caller: 2 }), { op: 'endForChildren' }]),
      { ...program(['NA'], [call('fade', 1)]), name: 'middle' } as EffectProgram,
      { ...program(['NA'], [{ op: 'opacity', node: NODE_CALLER, from: 1, to: 0, rate: -1, seconds: 1 }]), name: 'fade' } as EffectProgram,
    ], ROTOR, childrenOf);
    expect(census.ops.map((o) => `${o.anim} ${o.op} ${o.node} via ${o.via}`)).toEqual(['fade opacity mainrotorstill via rot', 'fade opacity mainrotor via rot']);
    expect([...census.hostCaller]).toEqual([]);
    expect([...(census.handed.get('fade') ?? [])].sort()).toEqual(['mainrotor', 'mainrotorstill']);
    expect(census.flagged).toEqual(['middle -> fade flags 0x1']);
  });

  it('a flag-2 call hands the node at +8 as a type-2 record: counted in the callee\'s type-2 set', () => {
    const census = rotorCensus([program(['NA', 'mainrotor'], [call('spin', 2, { typeTwo: 1 })]),
      { ...program(['NA'], []), name: 'spin' } as EffectProgram], ROTOR, childrenOf);
    expect([...(census.handedTwo.get('spin') ?? [])]).toEqual(['mainrotor']);
    expect(census.flagged).toEqual(['probe -> spin flags 0x2']);
  });

  it('a flag-2 or flag-4 call whose index byte is 0 hands nothing (`FUN_002703f0` null for index 0, D4:L124776-124778)', () => {
    const census = rotorCensus([program(['mainrotor'], [call('spin', 6, { typeTwo: 0, caller: 0 })]), { ...program(['NA'], []), name: 'spin' } as EffectProgram], ROTOR, childrenOf);
    expect([census.handed.get('spin')?.size ?? 0, census.handedTwo.get('spin')?.size ?? 0]).toEqual([0, 0]);
  });

  it('the loop binds per animation instance: another sequence\'s op on the loop variable reaches the children (D2)', () => {
    const census = rotorCensus([{ name: 'probe', root: 0, flags: 0x21, nodes: ['NA', 'rot', 'mainrotor'], sequences: [
      { name: 'loop', activation: 1, ops: [{ op: 'forChildren', parent: 1, variable: 2 }, { op: 'other', cmd: 0, name: 'WAIT' }, { op: 'endForChildren' }] },
      { name: 'fade', activation: 1, ops: [{ op: 'opacity', node: 2, from: 1, to: 0, rate: -1, seconds: 1 }] },
    ] } as unknown as EffectProgram], ROTOR, childrenOf);
    expect(census.ops.map((o) => `${o.anim} ${o.op} ${o.node} via ${o.via ?? '-'}`).sort()).toEqual(
      ['probe opacity mainrotor via -', 'probe opacity mainrotor via rot', 'probe opacity mainrotorstill via rot']);
    expect([...census.loopBound].sort()).toEqual(['mainrotor', 'mainrotorstill']);
  });
});

describe.skipIf(!DISC)(`LIBRARY-MODEL-JOIN off the disc${DISC ? '' : ' (no SOCOM_DISC: skipped)'}`, () => {
  it('MP53 draws its sky (SP53 : sky), the mist with it, at (2816, 0, 3072); the pavehawk placed but off at the start', async () => {
    const map = await load(DISC!, 'MP53');
    const sky = placementsOf(map, 'sky');
    expect(sky.map((s) => s.path).sort()).toEqual(['worldmodel/sky=sky', 'worldmodel/sky=sky/mist1', 'worldmodel/sky=sky/mist2']);
    expect(sky.every((s) => s.alternate === false)).toBe(true);
    expect(near(sky.find((s) => s.path === 'worldmodel/sky=sky')!.at, [2816, 0, 3072])).toBe(true);
    const hawk = placementsOf(map, 'pavehawk');
    expect(hawk.length).toBe(5);
    expect(hawk.every((h) => h.alternate)).toBe(true);
    asBefore(map, 'MP53');
  }, 240_000);

  it('MP52 draws its seven smashed cars (BM52) at their seven transforms; the pavehawk off at the start; the hull unchanged', async () => {
    const map = await load(DISC!, 'MP52');
    const cars = placementsOf(map, 'mp52_car_smashed01');
    const want: [number, number, number][] = [[3156.6, -25.5, 1680.7], [3208.9, -20.5, 1735.9], [2795.7, -30.8, 2029.3],
      [3406.9, -35.8, 2107.9], [3437.0, -31.0, 2057.9], [3558.6, 74.2, 2782.4], [3571.6, 73.0, 2650.9]];
    const roots = cars.filter((c) => c.path === 'worldmodel/mp52_car_smashed01=mp52_car_smashed01');
    expect(roots.length).toBe(7);
    for (const w of want) expect(roots.some((c) => near(c.at, w)), `a car at ${w.join(', ')}`).toBe(true);
    expect(cars.every((c) => !c.alternate)).toBe(true);
    const hawk = placementsOf(map, 'pavehawk');
    expect(hawk.length).toBe(5);
    expect(hawk.every((h) => h.alternate)).toBe(true);
    asBefore(map, 'MP52');
  }, 240_000);

  it("M72: the second tank (tank2's t72_tankyellow) drawn beside the first, each group two members; the rest as before", async () => {
    const map = await load(DISC!, 'M72');
    asBefore(map, 'M72');
    const tank = propsOf(map, 't72_tankyellow');
    expect(tank.length).toBe(31);
    expect(tank.every((p) => p.matrices.length / 16 === 2)).toBe(true);
  }, 240_000);

  // The rendered regression on the join's head (shadow4's stills of M72, 2026-11-29: a brown sheet over 26-95% of the frame
  // round the tanks): `T72Y_MDL` (the tanks, M71 and M72) and `TCAM_MDL` (M63's security cameras) are drawn in the
  // `'scale'` form -- every one of their chunks, 35 of 35 (31 visual nodes) and 3 of 3, lands inside its own `nparams` bbox read that
  // way and none read `'bias'` (`@s2u/mesh` `SCALE_FORM_ARCHIVES`) -- and read `'bias'` each part spanned the int16
  // range, +-2048 u (a tank is about 70 u nose to tail: tank1's wheels 60 u apart on M72).
  it.each([['M72', 't72_tankyellow'], ['M71', 't72_tankyellow'], ['M63', 'security_camera']])(
    "%s: every drawn part of the library's %s lands within 120 u in the world, its own size", async (stem, model) => {
      const map = await load(DISC!, stem);
      const groups = propsOf(map, model);
      expect(groups.length).toBeGreaterThan(0);
      let widest = 0;
      for (const p of groups) for (let i = 0; i < p.matrices.length / 16; i++) {
        const m = p.matrices.subarray(i * 16, i * 16 + 16);
        for (const part of p.parts) {
          const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
          for (let v = 0; v < part.positions.length; v += 3) for (let a = 0; a < 3; a++) {
            const w = m[a]! * part.positions[v]! + m[4 + a]! * part.positions[v + 1]! + m[8 + a]! * part.positions[v + 2]! + m[12 + a]!;
            lo[a] = Math.min(lo[a]!, w); hi[a] = Math.max(hi[a]!, w);
          }
          widest = Math.max(widest, ...hi.map((h, a) => h - lo[a]!));
        }
      }
      expect(widest, `${stem} ${model}: the widest part's world extent`).toBeLessThan(120);
    }, 240_000);

  // J1's guard: the room and the page's world read the map's own meta (`readMapMeta` over the own graph: its instance ids,
  // PF.R15, and its opening). Resolved over the joined graph, the own graph's paths must open exactly as before -- the join
  // only adds the library parts' -- on every map; the loaded map's `meta` stays the own graph's.
  it.each(Object.keys(BEFORE))("%s: the opening over the joined graph is the own graph's on every own path", (stem) => {
    const bytes = new Uint8Array(readFileSync(resolve(DISC!, `RUN/${stem}.ZDB`)));
    const toc = parseZdb(bytes);
    const models = parseSceneGraph(Zar.parse(zdbMember(bytes, toc, `${stem}_GEO.ZED`)));
    applyR0004MapPatch(models, stem);
    const own = readMapMeta(bytes, toc, stem, models);
    const joined = readMapMeta(bytes, toc, stem, hullModels(bytes, toc, stem, models));
    const ownPaths = new Set(own.instances.map((i) => i.path));
    expect(joined.initial.filter((e) => ownPaths.has(e.path))).toEqual(own.initial);
    expect((joined.autostart ?? []).filter((e) => ownPaths.has(e.path))).toEqual(own.autostart ?? []);
    const extra = joined.initial.filter((e) => !ownPaths.has(e.path) && e.deactivate).map((e) => e.path);
    expect(extra.length > 0, `${stem}: library parts off at the start`).toBe(stem in OPENING);
  }, 60_000);

  it('M62: the AH-6 (ah6) is held out of the draw (blades and blur both drawn); the hull unchanged; MP10 and MP11 keep the pavehawk', async () => {
    const m62 = await load(DISC!, 'M62');
    expect(Object.keys(HELD_OUT_GROUPS.M62!).map((m) => propsOf(m62, m).length)).toEqual([0]);
    expect(LIBRARY_JOIN_HELD_OUT_PLACEHOLDER).toEqual([{ map: 'M62', model: 'ah6' }]);
    asBefore(m62, 'M62');
    for (const stem of ['MP10', 'MP11']) {
      const map = await load(DISC!, stem);
      expect(propsOf(map, 'pavehawk').length, `${stem} pavehawk`).toBe(5);
    }
  }, 240_000);

  /**
   * LATER 1238 ROTOR-BLADES-BLUR (research 237 s8; reading, pending review): the disc's own scripts over the rotor nodes,
   * pinned as read. No command 25 (`opacity`) or 26 (`siScript`) switches a still blade against its blur on any of the
   * six helicopter maps; M62 names neither blur node at all, so the original's opening draws the AH-6's blades and blur on at once
   * (opacity 1, `FUN_00316e30` D:L215844) -- the hold-out is not lifted by a switching rule (`ROTOR_BLUR_DRAW_PLACEHOLDER`,
   * research 436 s6). MP11's rotors only turn (command 21); MP10's turn and go to opacity 0.5 (command 25, which writes the
   * opacity only: `FUN_0025f960` / `FUN_0025f880` D:L108804-108847). The census reaches through FOR_CHILDREN and a call's
   * caller (`rotorCensus`; the binding review's finding 1): no op reaches a rotor node indirectly on any of the six, every
   * loop's parent resolves but MP52's two (its bases' `parts`, a node the map does not hold: the loop binds nothing), and
   * the animations whose NODE_CALLER only the host hands in are named per map -- doors, flying parts, M62's drug bulbs and
   * pick-ups, none of them a rotor's; a new loop, a new unresolved parent or a new host-called animation fails here. The
   * delta re-read's D1 and D2: CALL_ANIMATION's flags 1 and 2 are followed too (the raw u16 at +4, `withHandFlags`), the
   * loop binds per animation instance, and neither what a callee is handed (types 3 and 2) nor what a loop binds holds a
   * rotor node on the six; the calls carrying flag 1 or 2 are pinned per map (`FLAGGED`).
   */
  it('the rotor nodes\' scripts as read: M62 names no blur; no command 25 / 26 / 17 switches a blade against its blur on the six maps', () => {
    const rotorOps = (stem: string): RotorCensus => {
      const bytes = new Uint8Array(readFileSync(resolve(DISC!, `RUN/${stem}.ZDB`))), toc = parseZdb(bytes);
      const sets = parseAnimSets(Zar.parse(zdbMember(bytes, toc, 'MZANIM.ZAR'))).sets;
      return rotorCensus(sets.flatMap((x) => x.anims).map(withHandFlags), ROTOR, sceneChildren(bytes, toc, stem));
    };
    const reach: Record<string, { unresolved: string[]; hostCaller: string[] }> = {
      M62: { unresolved: [], hostCaller: ['obj_orbit', 'orbit_rig', 'obj_item_spin', 'pdoor_open', 'pdoor_close',
        ...['off', 'on'].flatMap((s) => [1, 2, 3, 4, 5, 6].map((k) => `${s}_drug_bulb0${k}`)), 'get_wiremap'] },
      MP10: { unresolved: [], hostCaller: [] },
      MP11: { unresolved: [], hostCaller: ['plank_part_fly'] },
      MP52: { unresolved: ['destroy_terrorist_base', 'destroy_seal_base'].map((a) => `${a}: FOR_CHILDREN over parts: no node so named`),
        hostCaller: ['base_explosion1', 'flybaseparts'] },
      MP53: { unresolved: [], hostCaller: [] },
      MP82: { unresolved: [], hostCaller: ['singleDoor_left', 'kick_Door_left', 'singleDoor_right', 'kick_Door_right', 'fuseDoor_right', 'plank_part_fly'] },
    };
    // The calls carrying CALL_ANIMATION's flag 1 or 2 (the raw u16 at +4), per map, as read.
    // Every map's bullet hits hand bullet_hit_stone their records (flag 1); M62's three scripts (two objectives, a tutorial) hand draw_arrow its `arrow` (flag 2,
    // a type-2 record, its consumer unread); M62's obj_orbit and MP82's airstrike chain hand on theirs (flag 1). None a rotor's.
    const hits = ['asphalt', 'carpet', 'plaster'].map((m) => `bullet_hit_${m} -> bullet_hit_stone flags 0x1`);
    const FLAGGED: Record<string, string[]> = {
      M62: ['m62obj3 -> draw_arrow flags 0x2', 'm62obj6 -> draw_arrow flags 0x2', 'obj_orbit -> orbit_rig flags 0x1', 'm62tut01 -> draw_arrow flags 0x2', ...hits],
      MP10: hits, MP11: hits, MP52: hits, MP53: hits,
      MP82: ['airstrike_anim_1 -> f18_airstrike_1 flags 0x1', 'f18_airstrike_1 -> destroy_ladderhit flags 0x1', 'destroy_ladderhit -> knockdown_everything flags 0x1', ...hits],
    };
    const census = Object.fromEntries(Object.keys(reach).map((stem) => [stem, rotorOps(stem)]));
    for (const [stem, want] of Object.entries(reach)) {
      expect({ unresolved: census[stem]!.unresolved, hostCaller: [...census[stem]!.hostCaller] }, `${stem}: the census's reach`).toEqual(want);
      expect(census[stem]!.ops.filter((o) => o.via !== undefined), `${stem}: no rotor reached through a loop or a caller`).toEqual([]);
      // D1: what each callee is handed (types 3 and 2) and what each loop binds holds no rotor node, whatever an op does with it.
      const handedRotors = (h: Map<string, Set<string>>): string[] => [...h].flatMap(([callee, nodes]) => [...nodes].filter((n) => ROTOR.test(n)).map((n) => `${callee} <- ${n}`));
      expect(handedRotors(census[stem]!.handed), `${stem}: no rotor handed as a caller (flags 1, 4)`).toEqual([]);
      expect(handedRotors(census[stem]!.handedTwo), `${stem}: no rotor handed as a type-2 record (flags 1, 2)`).toEqual([]);
      expect([...census[stem]!.loopBound].filter((n) => ROTOR.test(n)), `${stem}: no loop binds a rotor`).toEqual([]);
      expect(census[stem]!.flagged, `${stem}: the calls carrying flag 1 or 2`).toEqual(FLAGGED[stem]);
    }
    // The handed sets are read, not empty by a wrong offset (the delta's N1): M62's three scripts (two objectives, a tutorial) hand draw_arrow its `arrow`
    // (flag 2, byte +8); MP52's flag-4 calls (byte +9; its only flag-1 calls are the bullet hits) hand burn_and_smolder its three points.
    expect([...(census.M62!.handedTwo.get('draw_arrow') ?? [])], "M62: draw_arrow's type-2 records").toEqual(['arrow']);
    expect([...census.M62!.handedTwo.keys()], 'M62: the one callee handed a type-2 record').toEqual(['draw_arrow']);
    expect([...(census.MP52!.handed.get('burn_and_smolder') ?? [])], "MP52: burn_and_smolder's callers").toEqual(['effect_point1', 'effect_point2', 'effect_point3']);
    for (const stem of ['MP52', 'MP53', 'MP82']) {
      expect(census[stem]!.ops.map((o) => `${o.anim} ${o.op} ${o.node}`), `${stem}: the rotor ops`).toEqual(
        ['chopper_blades motion mainrotor', 'chopper_blades motion tailrotor']);
    }
    const m62 = census.M62!;
    expect(m62.names.has('mr_blur') || m62.names.has('tr_blur')).toBe(false);
    // Command 26 is seen (it moves `badhelo` and `ah6` among M62's nodes) and names no rotor node: the ops below hold none.
    expect(['ah6', 'badhelo'].every((n) => m62.si.has(n)), 'M62: command 26 seen').toBe(true);
    expect([...m62.si].filter((n) => ROTOR.test(n)), 'M62: command 26 names no rotor').toEqual([]);
    expect(m62.ops.map((o) => `${o.anim} ${o.op} ${o.node}`)).toEqual(['badhelo_anims motion mainrotor', 'badhelo_anims motion tailrotor']);
    expect(m62.ops.every((o) => (o.flags & 3) === 2)).toBe(true);                  // not an autostart: it runs at the take-off
    const mp11 = census.MP11!;
    expect(mp11.ops.map((o) => `${o.anim} ${o.op} ${o.node}`).sort()).toEqual(
      ['mainrotor', 'mainrotorstill', 'tailrotor', 'tailrotorstill'].map((n) => `mp11copter motion ${n}`));
    const mp10 = census.MP10!;
    expect(mp10.ops.filter((o) => o.op !== 'motion')).toEqual(['mainrotor', 'mainrotorstill', 'tailrotor', 'tailrotorstill'].map((node) => (
      { anim: 'mp10copter', flags: mp10.ops[0]!.flags, op: 'opacity', node, from: 1, to: 0.5 })));
    expect(mp10.ops.filter((o) => o.op === 'motion').map((o) => o.node)).toEqual(['mainrotor', 'mainrotorstill', 'tailrotor', 'tailrotorstill']);
    // The AH-6's model: each blur is its blades' child (one spin turns both), every rotor node's m_active (bit 0) set.
    const bytes = new Uint8Array(readFileSync(resolve(DISC!, 'RUN/M62.ZDB'))), toc = parseZdb(bytes);
    const find = (nodes: SceneNode[], name: string): SceneNode | null => {
      for (const n of nodes) { if (n.name === name) return n; const c = find(n.children, name); if (c) return c; }
      return null;
    };
    const ah6 = parseSceneGraph(Zar.parse(zdbMember(bytes, toc, 'AH6_GEO.ZED')));
    for (const [blades, blur] of [['mainrotor', 'mr_blur'], ['tailrotor', 'tr_blur']] as const) {
      const b = find(ah6, blades)!;
      expect(b.children.map((c) => c.name)).toContain(blur);
      expect([b.flags & 1, find(b.children, blur)!.flags & 1, b.visuals, find(b.children, blur)!.visuals]).toEqual([1, 1, 2, 1]);
    }
  }, 120_000);

  it.each(DISC_ONLY)('%s: the hull and the world as before, the props as before plus the join\'s (ADDED)', async (stem) => {
    asBefore(await load(DISC!, stem), stem);
  }, 240_000);
});

/**
 * The re-review's L1 (LIBRARY-MODEL-JOIN): a library part off at the start keeps its own flag off whatever its own-graph
 * ancestors do -- the original's bit 31 sets the node's own active flag (`FUN_0026b5e0` D:L115740-115750) and a node is
 * drawn only while it and every ancestor are active -- so switching an ancestor on, or the round's reset putting one back
 * on, does not draw it. The drawn map (`buildWorld`) under the page's world (`buildPageWorld`, its `visible` hook the
 * view's `setNodeActive`), as `./main` wires them; counted per root: the placements drawn of those placed.
 */
function drawnUnder(group: Object3D, root: string): { drawn: number; placed: number } {
  let drawn = 0, placed = 0;
  const m = new Matrix4();
  group.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    if (o.parent instanceof Mesh && o.parent.geometry === o.geometry) return;   // a detail or reflection pass
    if (o instanceof InstancedMesh) {
      ((o.userData.nodePaths as string[] | undefined) ?? []).forEach((p, i) => {
        if (!under(p, root)) return;
        placed++;
        o.getMatrixAt(i, m);
        if (o.visible && !(m.elements[0] === 0 && m.elements[5] === 0 && m.elements[10] === 0)) drawn++;
      });
      return;
    }
    const path = (o.userData.nodePath ?? o.userData.switchPath ?? null) as string | null;
    if (path === null || !under(path, root)) return;
    placed++;
    if (o.visible) drawn++;
  });
  return { drawn, placed };
}
async function pageOf(stem: string): Promise<{ group: Object3D; world: WorldState }> {
  const map = await load(DISC!, stem);
  const view = buildWorld(map);
  for (const task of [...view.revealWorld, ...view.revealProps]) task();
  const noop = (): void => {};
  const hooks = { setNodeActive: (path: string, on: boolean) => { view.setNodeActive(path, on); }, sound: noop, effect: noop, log: noop };
  return { group: view.group, world: buildPageWorld(map, hooks as unknown as PageWorldHooks)!.world };
}
const hawk = (part: string): string => `worldmodel/chopper1/pavehawk=pavehawk/rot/${part}`;
const bell = (part: string): string => `worldmodel/broken_bell430/bell430_destroyed=bell430_destroyed/${part}`;
const tank = (part: string, which = 'tank1'): string => `worldmodel/${which}/t72_tankyellow=t72_tankyellow/${part}`;
/**
 * Per map: how the ancestor is switched, the library parts that must stay hidden, and a part under it drawn after (null:
 * M83's wreck is those three parts and nothing else -- 31 placements of 31 -- so nothing under it is drawn either way).
 */
const HELD: [string, string, 'on' | 'off-reset', string[], string | null][] = [
  ['MP52', 'worldmodel/chopper1', 'on', [hawk('mainrotorstill'), hawk('tailrotorstill')], hawk('mainrotor')],
  ['MP53', 'worldmodel/chopper1', 'on', [hawk('mainrotorstill'), hawk('tailrotorstill')], hawk('mainrotor')],
  ['MP82', 'worldmodel/chopper1', 'on', [hawk('mainrotorstill'), hawk('tailrotorstill')], hawk('mainrotor')],
  ['M83', 'worldmodel/broken_bell430', 'off-reset', [bell('fuse_back'), bell('fuse_front'), bell('bad_parts')], null],
  ['M71', 'worldmodel/tank1', 'off-reset', [tank('destroyed'), tank('parts')], tank('healthy')],
  // The fold's P4: M72's two tanks (each opens off here: switched off then on, then the reset) and M71's lamps (`bulboff` held, `bulb` drawn).
  ['M72', 'worldmodel/tank1', 'on', [tank('destroyed'), tank('parts')], tank('healthy')],
  ['M72', 'worldmodel/tank2', 'on', [tank('destroyed', 'tank2'), tank('parts', 'tank2')], tank('healthy', 'tank2')],
  ...[1, 2, 3, 4, 5, 6, 7].map((k): [string, string, 'on' | 'off-reset', string[], string | null] =>
    ['M71', `worldmodel/break_lite0${k}`, 'on', [`worldmodel/break_lite0${k}/light_round=light_round/bulboff`], `worldmodel/break_lite0${k}/light_round=light_round/bulb`]),
];

describe.skipIf(!DISC)(`LIBRARY-MODEL-JOIN L1: the opening's library parts stay off${DISC ? '' : ' (no SOCOM_DISC: skipped)'}`, () => {
  it.each(HELD)('%s: %s switched %s leaves the library parts off at the start hidden', async (stem, ancestor, how, held, shown) => {
    const { group, world } = await pageOf(stem);
    const state = (): Record<string, string> => Object.fromEntries([...held, ...(shown ? [shown] : [])].map((r) => {
      const d = drawnUnder(group, r);
      return [r, `${d.drawn}/${d.placed}`];
    }));
    for (const r of held) expect(drawnUnder(group, r).placed, `${stem} ${r}: placed`).toBeGreaterThan(0);
    if (how === 'on') { world.setActive(ancestor, false); world.setActive(ancestor, true); }   // off then on: M72's tanks and M71's lamps open off
    else { world.setActive(ancestor, false); world.reset(); }
    const after = state();
    expect(Object.fromEntries(held.map((r) => [r, after[r]!.split('/')[0]])), `${stem} after ${ancestor} ${how}: ${JSON.stringify(after)}`)
      .toEqual(Object.fromEntries(held.map((r) => [r, '0'])));
    expect(world.isActive(ancestor), `${stem} ${ancestor}: active after the switch`).toBe(true);
    if (shown) expect(drawnUnder(group, shown).drawn, `${stem} ${shown}: drawn after the switch`).toBeGreaterThan(0);
    if (how === 'on') {
      world.reset();
      for (const r of held) expect(drawnUnder(group, r).drawn, `${stem} ${r} after the reset`).toBe(0);
    }
  }, 300_000);
});

/**
 * LATER 1805's second reader, F1: a library part switched ON while an ancestor is off is drawn once the ancestor comes
 * back on. Its own flag changes beneath the inactive ancestor (`FUN_0026b5e0` D:L115740-115750: the node's own flag; the
 * world emits nothing, the ancestor being off), so the drawing must take it from the world when the ancestor turns on --
 * through the page's wiring (`buildPageWorld` -> `WorldView.setNodeActive`), the drawn state equal to `isActive`.
 */
describe.skipIf(!DISC)(`LATER 1805 F1: a library part switched on beneath an inactive ancestor${DISC ? '' : ' (no SOCOM_DISC: skipped)'}`, () => {
  it('M71: break_lite01 off, its bulboff on, break_lite01 on -- bulboff drawn as the world has it (active)', async () => {
    const { group, world } = await pageOf('M71');
    const lamp = 'worldmodel/break_lite01', child = `${lamp}/light_round=light_round/bulboff`, bulb = `${lamp}/light_round=light_round/bulb`;
    expect(drawnUnder(group, child).placed, 'bulboff placed').toBeGreaterThan(0);
    expect({ active: world.isActive(child), drawn: drawnUnder(group, child).drawn }, 'opening').toEqual({ active: false, drawn: 0 });
    world.setActive(lamp, false);
    world.setActive(child, true);
    expect({ active: world.isActive(child), drawn: drawnUnder(group, child).drawn }, 'under the off lamp').toEqual({ active: false, drawn: 0 });
    world.setActive(lamp, true);
    expect(world.isActive(child), 'bulboff active after the lamp is back on').toBe(true);
    expect(drawnUnder(group, child).drawn > 0, `bulboff drawn as active: ${JSON.stringify(drawnUnder(group, child))}`).toBe(true);
    expect(drawnUnder(group, bulb).drawn > 0, 'bulb drawn').toBe(world.isActive(bulb));
    world.reset();
    expect({ active: world.isActive(child), drawn: drawnUnder(group, child).drawn }, 'after the reset').toEqual({ active: false, drawn: 0 });
  }, 300_000);
});

/**
 * The fold's P1 (a product caller, the forge's hide of a drawn placement, `WorldView.setPlacementActive`): putting a
 * placement back on does not draw a library part still off at the start -- M72's tank1 `destroyed` -- once the alternate
 * view is off again (`FUN_0026b5e0` D:L115740-115750: the node's own flag).
 */
describe.skipIf(!DISC)(`LIBRARY-MODEL-JOIN L1 fold P1: setPlacementActive(on) holds a library part off${DISC ? '' : ' (no SOCOM_DISC: skipped)'}`, () => {
  it('M72: a tank1 destroyed placement hidden then shown with the alternate view on stays hidden when it goes off', async () => {
    const map = await load(DISC!, 'M72');
    const view = buildWorld(map);
    for (const task of [...view.revealWorld, ...view.revealProps]) task();
    const root = tank('destroyed');
    let key = '';
    map.props.forEach((p, pi) => (p.paths ?? []).forEach((path, i) => { if (key === '' && under(path, root)) key = `${pi}:${i}`; }));
    expect(key, 'a placement under tank1 destroyed').not.toBe('');
    expect(drawnUnder(view.group, root).drawn, 'opening').toBe(0);
    view.setAlternate(true);
    expect(view.setPlacementActive(key, false)).toBeGreaterThan(0);
    expect(view.setPlacementActive(key, true)).toBeGreaterThan(0);
    view.setAlternate(false);
    expect(drawnUnder(view.group, root).drawn, 'after off, on, alternate off').toBe(0);
  }, 300_000);
});
