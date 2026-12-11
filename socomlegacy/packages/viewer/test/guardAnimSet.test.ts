import { describe, expect, it } from 'vitest';
import { parseRdr, rdrGet, Zar, type RdrNode } from '@s2u/archive';
import { buildGrid, parseCharacterTable, type CollisionOwner, type GridParams, type MotionClip, type MotionPart, type WorldPoly } from '@s2u/scene';
import {
  animSetOf, CIV_ANIM_SET, entryOf, GUARD_ANIM_SET, MOTION_CLIPS, motionOf, PISTOL_ANIMS, SEAL_ANIM_SET, setsOf, standPlay,
  type AnimSet, type SetName,
} from '../src/locomotion';
import { clipsFromPack, motionTableFromArchive } from '../src/motionTable';
import { TRAVERSAL_CLIPS, Traversal, TraversalShapes } from '../src/traversal';
import { shapeTravel } from '../src/clipPath';
import { tiltTopOfSnapshot } from '../src/rootTilt';
import { popSeen, showsPronePop } from '../src/animator';
import { bodyOf, snapshotOf } from '../src/net/body';
import { popStance } from '../src/stanceButton';
import { flat } from './parity/world';
import { Walker, type WalkInput } from '../src/walk';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';

/**
 * GUARD-ANIM-SET (LATER 1024; simulation track, reading, pending review): a multiplayer Terrorist plays the disc's
 * `Guard anim set`, a SEAL the `Seal anim set`. The original binds a body's set from its character type -- the type's
 * first `anim_set` found by name and kept as the body's default (`InitBodyAnimSet`, r0001 0x58C600, the matched source's
 * `gamez/zseal/seal_cfg.cpp`) -- and plays each action's clip out of that set (`AnimSet::GetScript`, `FUN_005e3c20`).
 * `character.rdr` gives `mp_terror` the Guard set and `mp_seal` the Seal set, and every `mp*_terror*` / `mp*_seal*` type
 * inherits it through its bases (the dev-disc half below). The two sets differ, for a player (the default mode, which a
 * human's body never leaves: L1024-133A-PC2), in four rows the port draws -- Walk (`seal_walk`, the Seal set's
 * `seal_walk_alert`), Jog (`seal_jog` / `seal_jog_alert`), the Crouch idle (`seal_crouch` alone / three idles) and
 * `dive_to_prone` (`guard_dive2prone` / `seal_dive2prone`) -- and in the signals, which the Guard set has none of and the
 * port draws for nobody. The original captured (L1024-PC2, a PINE memory trace of 7 games on MP2, not harness-scored): a
 * human Terrorist plays exactly those Guard rows, and at a stick of 0.376 jogs where a SEAL walks (both walk at 0.264 and
 * jog at 0.488). The port posed every player on the Seal set (`./locomotion` `SEAL_ANIM_SET` everywhere): a Terrorist's
 * dive was the SEAL's. Unit cases need no game data; the `animset.rdr`, `character.rdr`, `motion.rdr` and
 * `MOTION_P.ZAR` cases read the tracked fixture and skip without it.
 */

const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };

function flatWalker(set?: AnimSet): { w: Walker; t: Traversal } {
  const floor: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
  };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
  const grid = buildGrid(PARAMS, [], [], [floor], owners);
  const w = new Walker(grid), t = new Traversal(grid, [floor]);
  if (set) t.setAnimSet(set);
  w.driver = t;
  expect(w.place(0, 10, 0)).toBe(true);
  w.settle();
  return { w, t };
}

/** A run up to speed, the dive, and every tick of it: the clips and keys drawn, the tilt's phase, where it ends. */
function dive(set?: AnimSet) {
  const { w, t } = flatWalker(set);
  for (let i = 0; i < 60; i++) w.tick(FORWARD);
  expect(t.canDive(w)).toBe(true);
  expect(t.dive(w)).toBe(true);
  const clips = new Set<string>(), frames: number[] = [], phases: Array<[number, number]> = [];
  let ticks = 0;
  for (; ticks < 600 && t.inDive(); ticks++) {
    const p = t.pose();
    if (p) {
      clips.add(p.clip);
      frames.push(p.frame);
      const top = w.tiltTop();
      if (top.diving) phases.push([p.frame, top.phase]);
    }
    w.tick(STILL);
  }
  return { clips: [...clips], frames, phases, ticks, at: [w.state.x, w.state.z] };
}

/** A clip of `frames` keys whose root travels `speed` a second ahead (`./locomotion.test.ts`'s). */
function travelling(name: string, frames: number, speed: number): MotionClip {
  const t: number[] = [];
  for (let i = 0; i <= frames; i++) { const k = i === frames ? 0 : i; t.push(0, 10, -(speed / 30) * k); }
  const root: MotionPart = { index: 0, name: 'skel_root', flags: 0x1c, translations: Float32Array.from(t), rotations: Float32Array.of(0, 0, 0, 1) };
  return { name, version: 5, duration: frames / 30, frameCount: frames, rate: 30, unknown10: -1, unknown14: 1, parts: [root] };
}

describe('GUARD-ANIM-SET (LATER 1024): a Terrorist plays the Guard anim set, a SEAL the Seal set', () => {
  it('the side picks the set: a Terrorist the Guard set, a SEAL the Seal set', () => {
    expect(animSetOf('terrorist')).toBe(GUARD_ANIM_SET);
    expect(GUARD_ANIM_SET.name).toBe('Guard anim set');
    expect(animSetOf('seal')).toBe(SEAL_ANIM_SET);
  });

  it("the Guard set's rows where the two differ -- Walk, Jog, the Crouch idle, the dive -- and the Seal set's everywhere else", () => {
    expect(GUARD_ANIM_SET.sets.forward).toEqual(['seal_walk', 'seal_jog', 'seal_run']);
    expect(SEAL_ANIM_SET.sets.forward).toEqual(['seal_walk_alert', 'seal_jog_alert', 'seal_run']);
    expect(GUARD_ANIM_SET.crouch).toEqual([{ clip: 'seal_crouch', chance: 1 }]);
    expect(SEAL_ANIM_SET.crouch.map((c) => c.clip)).toEqual(['seal_crouch', 'seal_crouch_alert01', 'seal_crouch_alert02']);
    expect(GUARD_ANIM_SET.dive).toBe('guard_dive2prone');
    expect(SEAL_ANIM_SET.dive).toBe('seal_dive2prone');
    expect(CIV_ANIM_SET.dive, 'the hostage never dives').toBeNull();
    const rest = ({ name: _n, crouch: _c, sets, dive: _d, ...more }: AnimSet) => ({ ...more, sets: { ...sets, forward: [] } });
    expect(rest(GUARD_ANIM_SET)).toEqual(rest(SEAL_ANIM_SET));
  });

  it("the page asks the pack for the Guard set's clips, and a Terrorist's sidearm walks and jogs on the Pistol rows", () => {
    expect(MOTION_CLIPS).toEqual(expect.arrayContaining(['seal_walk', 'seal_jog']));
    expect(TRAVERSAL_CLIPS).toContain('guard_dive2prone');
    // `Pistol walk` and `Pistol jog` are one row in both sets (animset.rdr): the action maps, not the clip (FUN_0058c9e0)
    expect(PISTOL_ANIMS.seal_walk).toBe(PISTOL_ANIMS.seal_walk_alert);
    expect(PISTOL_ANIMS.seal_jog).toBe(PISTOL_ANIMS.seal_jog_alert);
    expect([PISTOL_ANIMS.seal_walk, PISTOL_ANIMS.seal_jog]).toEqual(['seal_p_walk', 'seal_p_jog']);
  });

  it("the Guard dive is the move clips' last: every code the wire and a replay carry keeps its clip (`./net/body` travCode)", () => {
    expect(TRAVERSAL_CLIPS.slice(0, -1)).toEqual([
      'seal_stand2ladder', 'seal_climbladder', 'seal_climboffladder', 'seal_ladder2slide', 'seal_ladderslide', 'seal_ladderslide_land',
      'seal_step_up', 'seal_climbcrate', 'seal_climb_medium', 'seal_stand2hang', 'seal_hang', 'seal_hang2climbup', 'seal_hang_jumpdown',
      'seal_climb_over', 'seal_180', 'seal_dive2prone', 'seal_stand2llean', 'seal_stand2rlean', 'seal_crouch2llean', 'seal_crouch2rlean',
      'seal_prone2llean', 'seal_prone2rlean', 'seal_llean_rstep', 'seal_rlean_rstep',
    ]);
    expect(TRAVERSAL_CLIPS.at(-1)).toBe('guard_dive2prone');
  });

  it("the dive: a Terrorist's draws guard_dive2prone over its own 22 keys, a SEAL's seal_dive2prone; the carry and the end are the same", () => {
    const seal = dive(), guard = dive(GUARD_ANIM_SET);
    expect(seal.clips).toEqual(['seal_dive2prone']);
    expect(guard.clips).toEqual(['guard_dive2prone']);
    expect(Math.max(...guard.frames)).toBeLessThanOrEqual(21);
    // the dive's carry and end are the original's timers (the hold, the hidden root, the bleed), not the clip's
    expect(guard.ticks).toBe(seal.ticks);
    expect(guard.at[0]).toBeCloseTo(seal.at[0]!, 9);
    expect(guard.at[1]).toBeCloseTo(seal.at[1]!, 9);
    // the walker's own root tilt reads the dive's phase over the drawn clip's keys
    expect(guard.phases.length).toBeGreaterThan(0);
    for (const [frame, phase] of guard.phases) expect(phase).toBeCloseTo(frame / 22, 9);
    for (const [frame, phase] of seal.phases) expect(phase).toBeCloseTo(frame / 16, 9);
  });

  it("a body drawn off the wire tilts through either set's dive, over that clip's keys (`tiltTopOfSnapshot`)", () => {
    const top = (clip: string, frame: number) => tiltTopOfSnapshot({ stance: 'prone', action: null, traversal: { clip, frame } }, () => 1);
    const guard = top('guard_dive2prone', 11), seal = top('seal_dive2prone', 8);
    expect(guard.diving).toBe(true);
    expect(guard.phase).toBeCloseTo(11 / 22, 9);
    expect(seal.diving).toBe(true);
    expect(seal.phase).toBeCloseTo(8 / 16, 9);
  });

  it("the prone-pop out of the dive rises for either side (OT.R67's adaptation, `showsPronePop`): a Terrorist's as a SEAL's, here and through the wire", () => {
    const extras = { alive: true, weapon: 0 as const, aiming: false, trigger: false, boost: false };
    for (const set of [SEAL_ANIM_SET, GUARD_ANIM_SET]) {
      const r = flat();
      r.moves.setAnimSet(set);
      let seq = 0;
      const step = (forward: number): void => { r.sim.apply({ seq: ++seq, forward, right: 0, yaw: -90, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 }); };
      for (let i = 0; i < 60; i++) step(1);
      expect(r.moves.dive(r.walker), set.name).toBe(true);
      for (let i = 0; i < 10; i++) step(0);
      const before = r.sim.body();
      expect(before.traversal?.clip, set.name).toBe(set.dive);
      expect(popStance(r.walker, r.moves), set.name).toBe('dive');
      const after = r.sim.body();
      expect(showsPronePop(popSeen(before), after), `${set.name}: the page's own body`).toBe(true);
      expect(showsPronePop(popSeen(snapshotOf(bodyOf(1, before, extras))), snapshotOf(bodyOf(1, after, extras))), `${set.name}: through the wire`).toBe(true);
    }
  });

  it("the walk turns into the jog where the original's did: at a stick of 0.376 a Terrorist jogs and a SEAL walks; both walk at 0.264 and jog at 0.488 (L1024-PC2)", () => {
    const motion = (name: string) => { const e = entryOf(name, null); return e ? motionOf(travelling(name, 30, 30), e) : undefined; };
    const top = (set: AnimSet, stick: number): string =>
      standPlay(stick, 0, setsOf(set.sets, motion)).reduce((a, b) => (b.weight > a.weight ? b : a)).motion.name;
    expect([top(GUARD_ANIM_SET, 0.264), top(SEAL_ANIM_SET, 0.264)]).toEqual(['seal_walk', 'seal_walk_alert']);
    expect([top(GUARD_ANIM_SET, 0.376), top(SEAL_ANIM_SET, 0.376)]).toEqual(['seal_jog', 'seal_walk_alert']);
    expect([top(GUARD_ANIM_SET, 0.488), top(SEAL_ANIM_SET, 0.488)]).toEqual(['seal_jog', 'seal_jog_alert']);
  });
});

const READERC = fixture('RUN/READERC.ZAR');
const PACK = fixture('RUN/MOTION_P.ZAR');

/** A set's rows by action, each its default mode's clips, looked up through the set's `include` list as the game does. */
function animSets(bytes: Uint8Array): (set: string, action: string) => string[] | null {
  const zar = Zar.parse(bytes);
  const flat = (n: RdrNode): RdrNode[] => (Array.isArray(n) && n.length === 1 && Array.isArray(n[0]) ? flat(n[0]) : n as RdrNode[]);
  const sets = new Map<string, { include: string[]; rows: Map<string, string[]> }>();
  for (const set of flat(parseRdr(zar.data(zar.find('animset.rdr')!)))) {
    const anims = rdrGet(set, 'anim_set_anims');
    const rows = anims === undefined ? [] : Array.isArray(anims) && anims.every(Array.isArray) ? anims : [anims];
    const byAction = new Map<string, string[]>();
    for (const r of rows as RdrNode[]) {
      const modes = rdrGet(r, 'modes'), single = rdrGet(r, 'anim_name');
      const list = (v: RdrNode): RdrNode[] => (Array.isArray(v) && v.every(Array.isArray) ? v : [v]);
      const def = modes === undefined ? null : list(modes).find((m) => Array.isArray(m) && m[0] === 'default') as RdrNode[] | undefined;
      const clips = def ? def.slice(1).map((c) => String(Array.isArray(c) ? c[0] : c)) : single === undefined ? [] : [String(single)];
      byAction.set(String(rdrGet(r, 'type_name')), clips);
    }
    const include = rdrGet(set, 'include');
    sets.set(String(rdrGet(set, 'anim_set_name')), { include: include === undefined ? [] : typeof include === 'string' ? [include] : include.map(String), rows: byAction });
  }
  const row = (set: string, action: string, depth = 0): string[] | null => {
    const s = sets.get(set);
    if (!s || depth > 8) return null;
    return s.rows.get(action) ?? s.include.reduce<string[] | null>((found, inc) => found ?? row(inc, action, depth + 1), null);
  };
  return row;
}

describe.skipIf(!READERC || !PACK)(`GUARD-ANIM-SET against the disc${READERC && PACK ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it("animset.rdr: where the two sets' rows agree the port's Guard set is its Seal set; where they differ, the Guard set's own row", () => {
    const row = animSets(READERC!);
    const fields: Array<[keyof AnimSet, string]> = [['stand', 'Stand'], ['prone', 'Prone'], ['standToCrouch', 'Stand -> Crouch'], ['step', 'Step'],
      ['crouchStep', 'Crouch step'], ['proneTurn', 'Prone turn'], ['dive', 'dive_to_prone']];
    const setRows: Record<SetName, string[]> = {
      forward: ['Walk', 'Jog', 'Run'], back: ['Walk backwards', 'Jog backwards'], right: ['Strafe right', 'Strafe right fast', 'Run right'],
      left: ['Strafe left', 'Strafe left fast', 'Run left'], crouchForward: ['Crouch walk'], crouchBack: ['Crouch walk backwards'],
      crouchLeft: ['Crouch strafe left'], crouchRight: ['Crouch strafe right fast'],
    };
    const differing: string[] = [];
    for (const [field, action] of fields) {
      const g = row('Guard anim set', action), s = row('Seal anim set', action);
      expect(g, action).not.toBeNull();
      if (JSON.stringify(g) === JSON.stringify(s)) expect(GUARD_ANIM_SET[field], action).toEqual(SEAL_ANIM_SET[field]);
      else { differing.push(action); expect([GUARD_ANIM_SET[field]], action).toEqual(g); }
    }
    for (const [name, actions] of Object.entries(setRows) as Array<[SetName, string[]]>) {
      actions.forEach((action, i) => {
        const g = row('Guard anim set', action), s = row('Seal anim set', action);
        if (JSON.stringify(g) === JSON.stringify(s)) expect(GUARD_ANIM_SET.sets[name][i], action).toBe(SEAL_ANIM_SET.sets[name][i]);
        else { differing.push(action); expect([GUARD_ANIM_SET.sets[name][i]], action).toEqual(g); }
      });
    }
    expect(row('Guard anim set', 'Crouch')).toEqual(GUARD_ANIM_SET.crouch.map((c) => c.clip));
    expect(row('Seal anim set', 'Crouch')).toEqual(SEAL_ANIM_SET.crouch.map((c) => c.clip));
    expect(differing.sort()).toEqual(['Jog', 'Walk', 'dive_to_prone']);
    // the sidearm's rows the Guard walk and jog map to (one row in both sets)
    expect([row('Guard anim set', 'Pistol walk'), row('Guard anim set', 'Pistol jog')]).toEqual([[PISTOL_ANIMS.seal_walk], [PISTOL_ANIMS.seal_jog]]);
  });

  it("character.rdr: mp_terror's anim_set is the Guard set and mp_seal's the Seal set, and every mp Terrorist and SEAL type inherits its side's", () => {
    const zar = Zar.parse(READERC!);
    const table = parseCharacterTable(parseRdr(zar.data(zar.find('character.rdr')!)));
    expect(table.get('mp_terror', 'anim_set')).toBe(animSetOf('terrorist').name);
    expect(table.get('mp_seal', 'anim_set')).toBe(animSetOf('seal').name);
    let terrorists = 0, seals = 0;
    for (const [name] of table.characters) {
      if (/^mp\d*_terror/.test(name)) { terrorists++; expect(table.get(name, 'anim_set'), name).toBe(GUARD_ANIM_SET.name); }
      else if (/^mp\d*_seal/.test(name)) { seals++; expect(table.get(name, 'anim_set'), name).toBe(SEAL_ANIM_SET.name); }
    }
    expect(terrorists).toBeGreaterThan(80);
    expect(seals).toBeGreaterThan(80);
  });

  it("the Guard dive's clip and row: 22 keys, played over motion.rdr's 2.0 s, its callback at 0.45 as the SEAL's; the stand-in shape is the clip's", () => {
    const table = motionTableFromArchive(READERC!);
    const [clip] = clipsFromPack(PACK!, ['guard_dive2prone']);
    expect(clip?.frameCount).toBe(22);
    expect(table?.get('guard_dive2prone')?.playback).toBe(2);
    expect(table?.get('guard_dive2prone')?.callbacks).toEqual(table?.get('seal_dive2prone')?.callbacks);
    const stand = new TraversalShapes().get('guard_dive2prone');
    const read = new TraversalShapes();
    read.set([clip!], table);
    expect(read.has('guard_dive2prone'), "the clip's own shape taken (a move clip)").toBe(true);
    const real = read.get('guard_dive2prone');
    // the stand-in: 22 keys, a one-shot of motion.rdr's 2.0 s playing its keys in 2 x (21/22)^2 (`oneShotSeconds`)
    expect(stand.keys).toBe(22);
    expect(stand.seconds).toBeCloseTo(2 * (21 / 22) ** 2, 9);
    expect(stand.keys).toBe(real.keys);
    expect(stand.seconds).toBeCloseTo(real.seconds, 6);
    expect(stand.root[1]!).toBeCloseTo(real.root[1]!, 2);
    const [a, b] = [shapeTravel(stand), shapeTravel(real)];
    expect(a.rise).toBeCloseTo(b.rise, 2);
    expect(a.ahead).toBeCloseTo(b.ahead, 2);
  });
});
