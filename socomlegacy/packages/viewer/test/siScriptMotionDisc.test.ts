// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { parseSceneGraph, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { readMapMeta } from '../src/mapMeta';
import { groundGrid, packGround } from '../src/mover';
import { WorldState } from '../src/worldState';

/**
 * CMD26-MOTION (dev-disc, `SOCOM_DISC`; skipped and said without it; research 237 s6). The page's world runs the disc's
 * command-26 users through `SI_SCRIPT_MOTION_PLACEHOLDER`'s runtime:
 *
 * - Desert Glory (MP6): `mp6_parent` (flags 0x21) picks `mp6_f18s_a` / `_b` / `_c` by three `RANDOM_WEIGHT 0.25`s; each
 *   flyover's `f181` / `f182` turn `f18_1` / `f18_2` on, run command 26 and turn a jet off, and its first sequence plays
 *   `.JET_FLYBY` after a 3 s wait. The six scripts are 0 bytes (`siScriptDisc.test.ts`), so each command 26 ends in the
 *   tick it begins (`FUN_0025f1b0` D:L108613): the flight lasts no time, from the jet's placed origin to the same
 *   (`f18_1` (4810, 0, 5240), `f18_2` (-810, 0, -660)), and nothing moves it. `mp6_f18s_b`'s `f182` turns `f18_1` off,
 *   not `f18_2` (the disc's own record): after a `b` flyover `f18_2` stays drawn at its place until `mp6_parent` comes
 *   round again and turns both off (in the port, at its placed spot; the original's `random_rotate` spins the parent, so
 *   its leftover jet stands at a random bearing: research 237 s0.2's caveat).
 * - Wolf's Lair (MP52): `chopper_rescue1` flies `chopper1` along `chop_path1` -- 30.0 s to the decode's end (3520.0, 99.7,
 *   940.9) -- and only then calls `chop_hover` (the decode `CMD26-chopper-decode.md` s7, sha256 413c1547...); the reset
 *   restores its translation only (bit 26, `FUN_0026b430` D:L115708-115721).
 * - The body node `rot` (MP52 / MP82 `chopper_rescue1`, MP10 `chop_hover`) is pinned UNRESOLVED on the OWN-graph meta read
 *   here; the page's JOINED meta resolves and poses it since R365 step 0 (`SI_SCRIPT_MOTION_PLACEHOLDER` point 3, closed;
 *   `chopperBodyRidesDisc.test.ts`).
 * - The airstrikes (the radio's actions): MP62's and MP82's `f18_plane` flies on the room's run and the page's
 *   presentation run alike; MP73's `chopper1` too since protocol 24 (lane MAPS piece 6: an aircraft action's page run
 *   keeps its own valves, `SCENE_PRESENTATION_JOURNAL_ADAPTATION`), where before it flew on the room's only.
 */
const DISC = process.env.SOCOM_DISC;
const RUN = DISC ? resolve(DISC, 'RUN') : null;
const HAVE = !!RUN && existsSync(RUN);

function hullWorld(stem: string, hooks: ConstructorParameters<typeof WorldState>[3]) {
  const bytes = new Uint8Array(readFileSync(resolve(RUN!, `${stem}.ZDB`))), toc = parseZdb(bytes);
  const meta = readMapMeta(bytes, toc, stem, parseSceneGraph(Zar.parse(zdbMember(bytes, toc, `${stem}_GEO.ZED`))));
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
  const poly: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-10, 0, 10, 10, 0, 10, 10, 0, -10, -10, 0, -10]),
  };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor', first: 0, count: 1, flags: 0x1001 }];
  const ground = packGround(params, [poly], owners);
  return { meta, world: new WorldState(meta, ground, groundGrid(ground), hooks) };
}

const JET1 = 'worldmodel/f18s/f18_1', JET2 = 'worldmodel/f18s/f18_2';

/**
 * MP6's world. `autostarts`: the page's autostarts run, their draws all `draw` (0: `mp6_parent`'s first pick, `a`, and its
 * waits at their least); otherwise none runs and a flyover is started by hand (`runDisplay`, as `mp6_parent`'s call starts
 * it: a display run; its 1.5 s range draws 0.5, 0.75 s).
 */
function desertGlory(autostarts: boolean, draw = 0) {
  const seen: { tick: number; path: string; on: boolean }[] = [], sounds: { tick: number; name: string }[] = [];
  const moves: string[] = [];
  let tick = 0;
  const { meta, world } = hullWorld('MP6', {
    visible: (path, on) => { if (path === JET1 || path === JET2) seen.push({ tick, path, on }); },
    sound: (name) => { sounds.push({ tick, name }); },
    translate: (path) => { if (path === JET1 || path === JET2) moves.push(path); },
  });
  world.runAutostartPrograms = autostarts;
  world.autostartRandom = () => draw;
  world.applyInitial();
  seen.length = 0;                                                     // the opening fold's offs
  const step = (dt: number): void => { tick++; world.step(dt); };
  return { meta, world, seen, sounds, moves, step };
}

describe.skipIf(!HAVE)(`CMD26: Desert Glory's F-18 flyovers and Wolf's Lair's chopper${HAVE ? '' : ' (SOCOM_DISC absent: skipped)'}`, () => {
  for (const pick of ['a', 'b', 'c'] as const) {
    it(`MP6 mp6_f18s_${pick}: each jet on and off in the tick its empty command 26 begins, .JET_FLYBY once, nothing moved`, () => {
      const dg = desertGlory(false);
      expect(dg.meta.motion?.frames.has(JET1)).toBe(true);              // framed for command 26 (its drawing's move)
      expect(dg.world.isActive(JET1)).toBe(false);
      expect(dg.world.isActive(JET2)).toBe(false);
      expect(dg.world.runDisplay(`mp6_f18s_${pick}`)).toBe(true);
      for (let i = 0; i < 4 * 50; i++) dg.step(0.02);                  // 4 s: past the 3 s wait and the second jet's call
      for (const jet of [JET1, JET2]) {
        const ons = dg.seen.filter((e) => e.path === jet && e.on), offs = dg.seen.filter((e) => e.path === jet && !e.on);
        expect(ons.length, jet).toBe(1);                                 // each jet called once
        if (pick === 'b' && jet === JET2) { expect(offs, 'b: f18_2 left drawn at its place').toEqual([]); continue; }
        // (b's f182 turns f18_1 off before f181 has turned it on: an off at another tick too.)
        expect(offs.some((o) => o.tick === ons[0]!.tick), `${jet}: on and off in one tick`).toBe(true);
        expect(offs.some((o) => o.tick > ons[0]!.tick), `${jet}: never off later -- never drawn past its tick`).toBe(false);
      }
      expect(dg.moves).toEqual([]);                                      // no frame: the jet never leaves its place
      expect(dg.world.nodePose(JET1)).toBeNull();
      expect(dg.world.nodePose(JET2)).toBeNull();
      expect(dg.sounds.filter((s) => s.name === '.JET_FLYBY').length).toBe(1);
      expect(dg.world.running(`mp6_f18s_${pick}`)).toBe(true);           // its last WAIT 11.9 s still runs
      // The wire's own flags stay the opening fold (a display run, PF.R26).
      expect(dg.world.isActive(JET1)).toBe(false);
      expect(dg.world.isActive(JET2)).toBe(false);
    });
  }

  it('MP6 mp6_parent (draws of 0: mp6_f18s_a): f18_1 on and off in one tick; one .JET_FLYBY a pass, again after its 50 s wait', () => {
    const dg = desertGlory(true);
    dg.step(0.02);                                                       // the parent's WAIT 0 passes: mp6_f18s_a called
    expect(dg.world.running('mp6_f18s_a')).toBe(true);
    expect(dg.seen.filter((e) => e.path === JET1).map((e) => [e.tick, e.on])).toEqual([[1, true], [1, false]]);
    for (let i = 0; i < 60 * 50; i++) dg.step(0.02);                   // 60 s
    expect(dg.sounds.filter((s) => s.name === '.JET_FLYBY').length).toBe(2);
    expect(dg.moves).toEqual([]);
  });

  it('MP52 chopper_rescue1: chopper1 flies chop_path1 for 30.0 s to the decode\'s end, then chop_hover is called', () => {
    const seen: string[] = [];
    const { meta, world } = hullWorld('MP52', { translate: (path) => { seen.push(path); } });
    world.applyInitial();
    expect(meta.motion?.frames.has('worldmodel/chopper1')).toBe(true);
    expect(world.runDisplay('chopper_rescue1')).toBe(true);
    let t = 0, hoverAt = -1;
    for (let i = 0; i < 60 * 32 && hoverAt < 0; i++) {
      world.step(1 / 60);
      t += 1 / 60;
      if (world.running('chop_hover')) hoverAt = t;
    }
    expect(hoverAt).toBeGreaterThan(30 - 1e-6);
    expect(hoverAt).toBeLessThan(30 + 2 / 60 + 1e-6);
    const end = world.nodePose('worldmodel/chopper1')!.translation!;
    [3520.0, 99.7, 940.9].forEach((x, k) => expect(Math.abs(end[k]! - x), `${end}`).toBeLessThanOrEqual(0.06));
    expect(seen).toContain('worldmodel/chopper1');
    // chopper_blades' reference saves chopper1's translation only (bit 26; FUN_0026b430 D:L115708-115721 restores each
    // part under its own flag): the reset puts it back at its rest and leaves the rotation the flight wrote.
    const bits = meta.initial.find((e) => e.path === 'worldmodel/chopper1')!;
    expect([bits.saveTranslation, bits.saveRotation]).toEqual([true, false]);
    const q = world.nodePose('worldmodel/chopper1')!.rotation;
    world.reset();
    expect(world.nodePose('worldmodel/chopper1')).toEqual({ translation: null, rotation: q });
  });

  // C1 of the review of e45123ab25 (SI_SCRIPT_MOTION_PLACEHOLDER's open point 3): the body node `rot` is inside the
  // pavehawk library model, not a path of the OWN graph read here, so on this meta its sub-record resolves to no node. The
  // page's JOINED meta (LATER 1805) resolves it and poses it (R365 step 0, `chopperBodyRidesDisc.test.ts`): this pins the own read only.
  for (const stem of ['MP52', 'MP82'] as const) {
    it(`${stem} chopper_rescue1: its rot sub-record resolves to no node -- only worldmodel/chopper1 moves (the body flies level)`, () => {
      const seen = new Set<string>();
      const { meta, world } = hullWorld(stem, { translate: (path) => { seen.add(path); } });
      world.applyInitial();
      const p = meta.scene!.programs.find((x) => x.program.name === 'chopper_rescue1')!.program;
      const subs = p.sequences.flatMap((s) => s.ops).flatMap((o) => (o.op === 'siScript' ? o.subs : []));
      expect(subs.map((s) => p.nodes[s.node])).toEqual(['chopper1', 'rot']);
      expect(meta.instances.some((i) => i.node.toLowerCase() === 'rot')).toBe(false);
      expect(world.runDisplay('chopper_rescue1')).toBe(true);
      for (let i = 0; i < 60 * 5; i++) world.step(1 / 60);
      expect([...seen]).toEqual(['worldmodel/chopper1']);
      expect(meta.instances.filter((i) => world.nodePose(i.path) !== null).map((i) => i.path)).toEqual(['worldmodel/chopper1']);
    });
  }

  it('MP10 chop_hover (an autostart, rot alone): nothing moves -- its one sub-record names rot', () => {
    const seen: string[] = [];
    const { world } = hullWorld('MP10', { translate: (path) => { seen.push(path); } });
    world.runAutostartPrograms = true;
    world.autostartRandom = () => 0;
    world.applyInitial();
    for (let i = 0; i < 60 * 10; i++) world.step(1 / 60);
    expect(world.running('chop_hover')).toBe(true);
    expect(seen).toEqual([]);
  });

  // C2: the airstrikes are actions (the radio's use). The page plays the room's `action` event as a presentation run
  // (PF.R26: no world node turned, no world valve set): MP62's and MP82's f18_plane flies on it. MP73's chopper flies
  // follow_path1 / 2 only on the valve `setairstrike` 1 / 2, which `airstrike_1` / `_2` set before their CALL; since
  // protocol 24 an aircraft action's presentation run writes its valves to a private store (lane MAPS piece 6,
  // `SCENE_PRESENTATION_JOURNAL_ADAPTATION`; research 174 s11.7), so the page's chopper flies from the room's tick too.
  const ACTIONS: { stem: string; valve: string; path: string; page: boolean; firstS: number }[] = [
    { stem: 'MP62', valve: 'airstrike_v1', path: 'worldmodel/f18_plane', page: true, firstS: 0 },   // posed in the action's own tick
    { stem: 'MP82', valve: 'airstrike1_valve', path: 'worldmodel/f18_plane', page: true, firstS: 4 + 1 / 60 },
    { stem: 'MP73', valve: 'airstrike1', path: 'worldmodel/chopper1', page: true, firstS: 3 + 1 / 60 },
  ];
  for (const a of ACTIONS) {
    it(`${a.stem} ${a.valve}: the room's run flies ${a.path.split('/').pop()} from ${a.firstS.toFixed(2)} s; the page's presentation run ${a.page ? 'too' : 'not at all (the valve unset)'}`, () => {
      for (const presentation of [false, true]) {
        let tick = 0, first = -1;
        const { world } = hullWorld(a.stem, { translate: (path) => { if (path === a.path && first < 0) first = tick; } });
        world.applyInitial();
        expect(world.executeAction(a.valve, false, presentation)).toBe(true);
        for (; tick < 60 * 30; ) { tick++; world.step(1 / 60); }
        if (presentation && !a.page) { expect(first, 'presentation').toBe(-1); continue; }
        expect(Math.abs(first / 60 - a.firstS), `presentation ${presentation}`).toBeLessThan(1e-6);
      }
    });
  }
});
