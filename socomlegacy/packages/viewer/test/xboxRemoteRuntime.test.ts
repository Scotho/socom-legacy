import { expect, it, vi } from 'vitest';
import { Matrix4, PerspectiveCamera } from 'three';
import { ITEM, type Loadout, type MotionClip, type MotionPart } from '@s2u/scene';
import { BAKED_LOADOUT } from '../src/loadout';
import { CIV_ANIM_SET, entryOf, GUARD_ANIM_SET, motionOf, SEAL_ANIM_SET, setsOf, standPlay, type AnimSet } from '../src/locomotion';
import { BodyFlag, type BodyState, type ServerEvent, type Team } from '../src/net/protocol';
import { Play } from '../src/play';
import { prototypeRemotes } from '../src/xboxPrototype/remoteRuntime';
import type { BodyRig, WalkingMap } from '../src/xboxPrototype/runtimeAssets';

const clip = (name: string, y: number): MotionClip => ({ name, version: 5, duration: 1, frameCount: 30, rate: 30, unknown10: -1, unknown14: 1,
  parts: [{ index: 0, name: 'skel_root', flags: 0x3c, translations: Float32Array.of(0, y, 0), rotations: Float32Array.of(0, 0, 0, 1) }] });
const body: BodyRig = { model: 'test', at: null, height: 20,
  fittings: [{ name: 'Satchel', model: 'satchel', part: 0, offset: new Float32Array(new Matrix4().elements) }],
  parts: ['skel_root', 'head', 'neck', 'rhand'].map((name, i) => ({ name, parent: i ? 0 : -1,
    bindLocal: new Float32Array(new Matrix4().elements), bindWorld: new Float32Array(new Matrix4().elements), bbox: new Float32Array([-1, -1, -1, 1, 1, 1]) })) };
const state = (alive: boolean): BodyState => ({ id: 2, feet: [0, 0, -50], yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0,
  flags: alive ? BodyFlag.Alive | BodyFlag.Raised : 0, stance: 0, landing: 0, jumps: 0, ground: 0, groundForward: 0, groundRight: 0, groundCls: -1,
  stickSnaps: 0, action: 0, actionSerial: 0, actionT: 0, actionSeconds: -1, overlay: 0, overlayT: 0, overlaySeconds: 0, turnRate: 0,
  trav: 0, travFrame: 0, travRootY: Number.NaN, travBlend: 0, travBlendWeight: 0, peek: 0, weapon: BAKED_LOADOUT[0], slot: 0 });
function rig(death = clip('death_stand_head01', 2)) {
  let kit: Loadout = [...BAKED_LOADOUT];
  const remotes = prototypeRemotes({ map: {} as WalkingMap, models: [body],
    clips: { clips: [clip('seal_stand', 11), clip('seal_fp_stand', 11), death], table: null },
    ownId: () => 1, team: () => 'terrorist', kit: () => kit, setKit(_id, next) { kit = next; }, grid: () => null, step() {} });
  const camera = new PerspectiveCamera();
  return { remotes, kit: () => kit,
    deadFrame: (dt: number, real: number) => remotes.frame(dt, [state(false)], camera, [0, 0, 0], real)[0]!,
    frame: (alive: boolean, spawns?: number, weapon = BAKED_LOADOUT[0]) => remotes.frame(0.1, [{ ...state(alive), spawns, weapon }], camera, [0, 0, 0]) };
}
it('draws shared Play death poses and rebuilds a survivor on a counted spawn', () => {
  const { remotes, frame } = rig();
  frame(true, 1); expect(remotes.targets.alive(2)).toBe(true);
  remotes.event({ type: 'kill', victim: 2, killer: 1, weapon: null, how: 'rifle', clip: 'death_stand_head01' } as unknown as ServerEvent);
  // As the existing remoteSpawnPose regression, let the ordinary death play's
  // blend and one-shot reach its final key before checking the lying pose.
  let dead = frame(false, 1)[0]!;
  for (let i = 0; i < 20; i++) dead = frame(false, 1)[0]!;
  expect(dead.visible).toBe(true); expect(dead.held).toEqual([]); expect(remotes.targets.alive(2)).toBe(false);
  expect(dead.world[0]![13]).toBeCloseTo(2);
  const spawned = frame(true, 2)[0]!;
  expect(spawned.world[0]![13]).toBeCloseTo(11); expect(remotes.targets.alive(2)).toBe(true);
  remotes.dispose(); expect(remotes.targets.node(2, 'head')).toBeNull();
});
it("LATER 810: another body's bolt or pump starts its clip and answers its feet; a dead or unknown one does neither", () => {
  const { remotes, frame } = rig();
  const start = vi.spyOn(Play.prototype, 'remoteAfterShot');
  frame(true, 1);
  expect(remotes.afterShot(2, 'pump', 1.2, 0.5)).toEqual([0, 0, -50]);
  expect(start).toHaveBeenCalledWith('pump', 1.2, 0.5);
  frame(false, 1);
  expect(remotes.afterShot(2, 'pump', 1.2, 0.5)).toBeNull();
  expect(remotes.afterShot(9, 'pump', 1.2, 0.5)).toBeNull();
  expect(start).toHaveBeenCalledTimes(1);
  start.mockRestore(); remotes.dispose();
});
it('hides never-spawned ghosts and excludes hostage ids instead of drawing them as players', () => {
  const { remotes, frame } = rig();
  expect(frame(false)[0]!.visible).toBe(false);
  remotes.event({ type: 'welcome', hostages: [{ id: 2 }], turrets: [] } as unknown as ServerEvent);
  expect(frame(true)).toEqual([]); expect(remotes.report().unsupportedHostages).toEqual([2]);
  remotes.dispose();
});
it('draws a hostage as its own escortee body with nothing in its hands, hides it at opacity 0 and runs the rescued fade down', () => {
  let kit: Loadout = [...BAKED_LOADOUT];
  const remotes = prototypeRemotes({ map: { typeModels: { seal: [0], terrorist: [0], escortees: [{ character: 'mp_fem1', model: 1 }] } } as unknown as WalkingMap,
    models: [body, body], clips: { clips: [clip('seal_stand', 11), clip('seal_fp_stand', 11)], table: null },
    ownId: () => 1, team: () => null, kit: () => kit, setKit(_id, next) { kit = next; }, grid: () => null, step() {} });
  const camera = new PerspectiveCamera(), frame = (real = 0.1) => remotes.frame(0.1, [state(true)], camera, [0, 0, 0], real);
  const state9 = { type: 'hostageState', id: 2, alive: true, ai: 9, leader: 1, rescuer: null, opacity: 1, unit: 33 };
  remotes.event({ type: 'welcome', hostages: [{ id: 2, character: 'mp_fem1', alive: true, ai: 0x17, opacity: 1 }], turrets: [] } as unknown as ServerEvent);
  const drawn = frame()[0]!;
  expect(drawn.modelIndex).toBe(1); expect(drawn.visible).toBe(true); expect(drawn.held).toEqual([]);
  expect(remotes.report().unsupportedHostages).toEqual([]); expect(kit).toEqual([...BAKED_LOADOUT]);   // no kit reconciled from its snapshot
  remotes.event({ ...state9, opacity: 0 } as unknown as ServerEvent); expect(frame()[0]!.visible).toBe(false);
  remotes.event(state9 as unknown as ServerEvent); expect(frame()[0]!.visible).toBe(true);
  remotes.event({ ...state9, ai: 0x11, rescuer: 1 } as unknown as ServerEvent);                         // rescued: 0.75 a second
  expect(frame(1)[0]!.visible).toBe(true); expect(frame(0.5)[0]!.visible).toBe(false);
  remotes.dispose();
});
it('reconciles a snapshot firearm pickup without writing a raised launcher into the firearm slot', () => {
  const { remotes, frame, kit } = rig();
  frame(true, 1, ITEM.M16_203); expect(kit()[0]).toBe(ITEM.M16_203);
  frame(true, 1, ITEM.LAW); expect(kit()[0]).toBe(ITEM.M16_203);
  remotes.dispose();
});
it('keeps a remote corpse through a real-time hitch while its death play advances only by simulation dt', () => {
  const death = clip('death_stand_head01', 2);
  death.parts[0]!.flags = 0x1c;
  death.parts[0]!.translations = Float32Array.from(Array.from({ length: 31 }, (_, frame) => [0, frame, 0]).flat());
  const normal = rig(death), hitch = rig(death);
  for (const test of [normal, hitch]) {
    test.frame(true, 1);
    test.remotes.event({ type: 'kill', victim: 2, killer: 1, weapon: null, how: 'rifle', clip: death.name } as unknown as ServerEvent);
    for (let i = 0; i < 6; i++) test.deadFrame(0.1, 0.1);
  }
  const before = hitch.remotes.root(2)!;
  const expected = normal.deadFrame(0.01, 0.01), actual = hitch.deadFrame(0.01, 20);
  // corpseShownS(..., 'other') is Infinity even in respawn: only the own corpse expires.
  expect(actual.visible).toBe(true);
  expect(actual.palette).toEqual(expected.palette);
  expect(hitch.remotes.root(2)).toBeGreaterThan(before);
  expect(hitch.remotes.root(2)).toBeLessThan(29);
  normal.remotes.dispose(); hitch.remotes.dispose();
});
it('keeps carrier gear arriving before a peer pose and across body rebuilds, then clears it when the seat leaves', () => {
  const { remotes, frame } = rig();
  remotes.setGearVisible(2, 'Satchel', true);
  expect(frame(true, 1)[0]!.gear?.get('Satchel')).toBe(true);
  remotes.frame(0.1, [], new PerspectiveCamera(), null);
  expect(frame(true, 2)[0]!.gear?.get('Satchel')).toBe(true);
  remotes.setGearVisible(2, 'Satchel', false);
  expect(frame(true, 2)[0]!.gear?.get('Satchel')).toBe(false);
  remotes.setGearVisible(2, 'Satchel', true);
  remotes.event({ type: 'left', id: 2 });
  expect(frame(true, 3)[0]!.gear?.get('Satchel')).toBe(false);
  remotes.dispose();
});

/*
 * GUARD-ANIM-SET (LATER 1024; simulation track, reading, pending review): the lightweight match page's remotes play
 * their side's anim set, as the full page's (`../src/remotePlayers.ts` `add`: `play.setAnimSet(animSetOf(team))`, a seat
 * of no side yet the SEAL's) -- a Terrorist's walk, jog, crouch idle and dive on the disc's Guard set. Before this,
 * `make` set only a hostage's set and every player stayed on Play's default, the Seal set, while the room poses a
 * Terrorist's hits on the Guard set. The observable is the set the drawn body's `Play` holds (its last `setAnimSet`),
 * and through it the clip `./guardAnimSet.test.ts` reads at a stick of 0.376 (a Terrorist jogs where a SEAL walks,
 * L1024-PC2). No game data.
 */

/** The anim set the drawn body's `Play` holds: the last `setAnimSet` on the Play last given a body; null, Play's default (the Seal set). */
function heldSets() {
  const bodies = vi.spyOn(Play.prototype, 'setBody'), sets = vi.spyOn(Play.prototype, 'setAnimSet');
  const bodied = () => bodies.mock.contexts.filter((_, i) => bodies.mock.calls[i]![0] !== null);
  return {
    held(): AnimSet | null {
      const play = bodied().at(-1);
      let held: AnimSet | null = null;
      for (let i = 0; i < sets.mock.calls.length; i++) if (sets.mock.contexts[i] === play) held = sets.mock.calls[i]![0];
      return held;
    },
    /** How many Plays were given a body: a remote made (or re-made) counts one. */
    made: () => bodied().length,
    restore() { bodies.mockRestore(); sets.mockRestore(); },
  };
}
/** A remote seat (id 2) whose side the test sets, on `models` (one rig: both sides draw the same model). */
function sided(team: Team | null, models: BodyRig[] = [body], map = {} as WalkingMap) {
  let side = team, kit: Loadout = [...BAKED_LOADOUT];
  const remotes = prototypeRemotes({ map, models, clips: { clips: [clip('seal_stand', 11), clip('seal_fp_stand', 11)], table: null },
    ownId: () => 1, team: () => side, kit: () => kit, setKit(_id, next) { kit = next; }, grid: () => null, step() {} });
  const camera = new PerspectiveCamera();
  return { remotes, side(next: Team | null) { side = next; }, frame: () => remotes.frame(0.1, [state(true)], camera, [0, 0, 0]) };
}
/** `./guardAnimSet.test.ts`'s walk/jog split: the heaviest forward clip a set plays at `stick`. */
function topAt(set: AnimSet, stick: number): string {
  const travelling = (name: string): MotionClip => {
    const t: number[] = [];
    for (let i = 0; i <= 30; i++) { const k = i === 30 ? 0 : i; t.push(0, 10, -k); }
    const root: MotionPart = { index: 0, name: 'skel_root', flags: 0x1c, translations: Float32Array.from(t), rotations: Float32Array.of(0, 0, 0, 1) };
    return { name, version: 5, duration: 1, frameCount: 30, rate: 30, unknown10: -1, unknown14: 1, parts: [root] };
  };
  const motion = (name: string) => { const e = entryOf(name, null); return e ? motionOf(travelling(name), e) : undefined; };
  return standPlay(stick, 0, setsOf(set.sets, motion)).reduce((a, b) => (b.weight > a.weight ? b : a)).motion.name;
}
it('GUARD-ANIM-SET: a lightweight Terrorist remote plays the Guard set (jogs at a stick of 0.376), a SEAL remote and a seat of no side the Seal set', () => {
  const sets = heldSets();
  try {
    const guard = sided('terrorist'); guard.frame();
    expect(sets.held(), 'a Terrorist: the Guard set').toBe(GUARD_ANIM_SET);
    expect(topAt(sets.held() ?? SEAL_ANIM_SET, 0.376), 'a Terrorist jogs at 0.376').toBe('seal_jog');
    guard.remotes.dispose();
    for (const team of ['seal', null] as const) {
      const seal = sided(team); seal.frame();
      expect(sets.held() ?? SEAL_ANIM_SET, `${team}: the Seal set`).toBe(SEAL_ANIM_SET);
      expect(topAt(sets.held() ?? SEAL_ANIM_SET, 0.376), `${team} walks at 0.376`).toBe('seal_walk_alert');
      seal.remotes.dispose();
    }
    const typed = sided('terrorist', [body, body]);   // the Terrorist's own rig (model 1), as a map with both sides' bodies
    expect(typed.frame()[0]!.modelIndex).toBe(1);
    expect(sets.held(), "a Terrorist on its side's rig: the Guard set").toBe(GUARD_ANIM_SET);
    typed.remotes.dispose();
  } finally { sets.restore(); }
});
it("GUARD-ANIM-SET: a side change that keeps the remote's model (one rig for both sides) keeps the remote, and the set follows the side", () => {
  const sets = heldSets();
  try {
    const seat = sided(null); seat.frame();
    const made = sets.made();
    expect(sets.held() ?? SEAL_ANIM_SET, 'no side yet: the Seal set').toBe(SEAL_ANIM_SET);
    seat.side('terrorist'); seat.frame();
    expect(sets.made(), 'the same remote (its model unchanged)').toBe(made);
    expect(sets.held(), 'the side known, a Terrorist: the Guard set').toBe(GUARD_ANIM_SET);
    seat.side('seal'); seat.frame();
    expect(sets.made()).toBe(made);
    expect(sets.held() ?? SEAL_ANIM_SET, 'switched to SEAL: the Seal set').toBe(SEAL_ANIM_SET);
    seat.side('terrorist'); seat.frame();
    expect(sets.held(), 'switched back: the Guard set').toBe(GUARD_ANIM_SET);
    seat.remotes.dispose();
  } finally { sets.restore(); }
});
it('GUARD-ANIM-SET: a hostage still plays the civilian (No_weapon) set, whatever side its id reads', () => {
  const sets = heldSets();
  try {
    let kit: Loadout = [...BAKED_LOADOUT];
    const remotes = prototypeRemotes({ map: { typeModels: { seal: [0], terrorist: [0], escortees: [{ character: 'mp_fem1', model: 1 }] } } as unknown as WalkingMap,
      models: [body, body], clips: { clips: [clip('seal_stand', 11), clip('seal_fp_stand', 11)], table: null },
      ownId: () => 1, team: () => 'terrorist', kit: () => kit, setKit(_id, next) { kit = next; }, grid: () => null, step() {} });
    remotes.event({ type: 'welcome', hostages: [{ id: 2, character: 'mp_fem1', alive: true, ai: 0x17, opacity: 1 }], turrets: [] } as unknown as ServerEvent);
    const camera = new PerspectiveCamera();
    for (let i = 0; i < 3; i++) expect(remotes.frame(0.1, [state(true)], camera, [0, 0, 0])[0]!.modelIndex).toBe(1);
    expect(sets.held()).toBe(CIV_ANIM_SET);
    remotes.dispose();
  } finally { sets.restore(); }
});
