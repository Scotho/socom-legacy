import { describe, expect, it } from 'vitest';
import { arsenalOf, DEFAULT_RIFLE, HELD_SIDEARM, Skeleton, type Loadout, type MotionClip, type WeaponRecord } from '@s2u/scene';
import { Animator, type MoverSnapshot } from '../../viewer/src/animator';
import type { Firearm } from '../../viewer/src/kit';
import { snapshotOf } from '../../viewer/src/net/body';
import { decodeSnapshot, encodeSnapshot } from '../../viewer/src/net/codec';
import { PART } from '../../viewer/src/net/damage';
import { FLINCH_CLIPS, FLINCH_LISTS } from '../../viewer/src/net/deaths';
import { posedBoxes, type BoneBox } from '../../viewer/src/net/hitVolumes';
import { SNAPSHOT_HZ, TICK_HZ, type BodyState, type ServerEvent } from '../../viewer/src/net/protocol';
import { clipsFromPack, motionTableFromArchive, type MotionTable } from '../../viewer/src/motionTable';
import type { PlayClips } from '../../viewer/src/play';
import { reloadCut } from '../../viewer/src/play';
import { remoteKitOf } from '../../viewer/src/remotePlayers';
import { pushFlinch, stepFlinch } from '../../viewer/src/remotePoseRules';
import { ALL_RELOAD_CLIPS } from '../../viewer/src/reloadClip';
import { faceToward, type SimKits } from '../../viewer/src/sim';
import { simSkeletonsFromBytes, type SimSkeleton } from '../../viewer/src/simMap';
import { THROW_CLIPS, ThrowPose } from '../../viewer/src/throwPose';
import { FIRE_VERSIONS, WeaponPose } from '../../viewer/src/weaponPose';
import { RaiseFeed, WeaponRaise } from '../../viewer/src/weaponRaise';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { testApplications, testBoxes, testRecords, type V3 } from './helpers/boneRays';
import { hitPoseRoom, PAGE_CLIPS } from './helpers/hitPoseRoom';
import { PLANT_STATES, usePlantState } from './helpers/plantStates';

/**
 * LATER 1883 HIT-POSE-FLINCH (reading, pending review; the RED test, no fix): the room's hit pose lays no FLINCH, which
 * the shooter's page draws. The room's poser (`../../viewer/src/net/hitPose.ts` `HitPoser`, stepped by `../src/room.ts`
 * `hitPose`) is given no flinch: `HIT_POSE_CLIPS` holds no flinch row and `HIT_POSE_LAYERS_READING` lists the flinch as
 * not fed. The page draws another body's flinch whole-body from the room's `flinch` event (`remotePlayers.ts`
 * `RemotePlayers.flinch` -> `pushFlinch`; `RemotePlayers.frame` -> `remotePoseRules.ts` `stepFlinch` ->
 * `motionPose.ts` `flinchPose`, its key the snapshot's traversal: FLINCH_LAYER_PLACEHOLDER 'whole body, from the event').
 * So through a flinch the room's boxes stand off the drawn body, and a round that meets the drawn body can miss the room's.
 *
 * The original's (reading, pending review): the round is tested against the per-bone boxes of the posed skeleton (r0004
 * `FUN_00590f60` D4:L488224), posed once per body tick (`FUN_0057d280` D4:L478071-478125), and the flinch is pushed on
 * the body's action stack as its motion (`FUN_005a8200` D4:L501056 / D4:L501079 -> `FUN_0058e160`), replacing the whole
 * skeleton: every flinch row of `RUN/READERC.ZAR` `motion.rdr` has BlendOverlay clear (`FUN_0058e160`
 * D4:L486733-486736), so no flinch is an overlay. The round meets the bones in the flinch.
 *
 * The observation: a seat-ak rebuild of a replay put the room's hips ~2.9 u
 * and spinehi ~3.8 u off the drawn body through `seal_flinch_larm`, and two rounds that met the flinched drawn body
 * missed the room's. The replay's bytes are not in git; this file builds the case on the fixture disc instead.
 *
 * "The page" here is the remote copy as `play.ts` and `remotePlayers.ts` build and step it, headless
 * (`hitPoseReloadLayer.test.ts`' `PageCopy`: the Fire set, the reload layer, the hands, the raise), plus the flinch as
 * `RemotePlayers` lays it: the event's clip held as `{ clip, t: 0 }` and run each frame by the page's own `stepFlinch`
 * (which samples with `flinchPose`) into the snapshot's traversal before the animator steps. Its clock: the room's tick
 * -- the event is given to the copy after the room step that sent it and before the copy's step for that tick, so its
 * flinch runs from the hit's tick, the tick the room judges (RELOAD-HITPOSE ONE-CLOCK's drawn clock: no interpolation
 * delay, the copy fed the room's own `BodyState` of B through the codec at each tick, as `../../viewer/test/remoteReloadDrawnClock.test.ts`
 * aligns the reload). "Bare" is the same copy never told the flinch (the non-vacuity guard: the flinch moves the drawn
 * boxes). "The room's poser" is the room's own (`Player.poser`), made anew the tick the copy is made, so the
 * two clocks start together. The fixture disc's MP2: the SEAL. A's round: `boneBoxes.test.ts`' D = 40, P = 2 into a fresh
 * SEAL's trunk -- not a kill, a flinch. Unit-test evidence only; nothing here is a capture.
 */

const MP2 = fixture('RUN/MP2.ZDB'), PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const DT = 1 / 60;
/** RELOAD-HITPOSE's standing tolerance (`hitPoseReloadLayer.test.ts` LOOK_SLACK): the head look at `aimWeight` 0 against 1. */
const LOOK_SLACK = 1e-4;
/** Case 2's bones: the damage bones a round is judged on (`FUN_005abbc0`'s, `helpers/boneRays` DAMAGE), trunk and arms and head. */
const LINE_BONES = ['spinehi', 'spinelo', 'hips', 'head', 'lbicep', 'lforearm', 'rbicep', 'rforearm'] as const;

/** `boneBoxes.test.ts`' round: D = 40, P = 2 (research 398 s7) -- a trunk hit leaves a fresh SEAL alive. */
const D40: WeaponRecord = { ...DEFAULT_RIFLE, impactDamage: 2.86, damageModifier: 0, piercing: 2 };
const KIT = [D40.id, HELD_SIDEARM.id, 255, 255, 255] as unknown as Loadout;
const KITS: SimKits = {
  table: { arsenal: arsenalOf(['ZAMMO', [], 'ZWEAPON', []] as never), records: new Map([[D40.id, D40], [HELD_SIDEARM.id, HELD_SIDEARM]]), rounds: new Map(), throwables: new Map() },
  map: {
    valves: new Map(), selectable: { seal: [], terrorist: [] },
    kits: { seal: [{ type: 'S', character: 's', loadout: KIT }], terrorist: [{ type: 'T', character: 't', loadout: KIT }] },
  },
} as unknown as SimKits;

type Wide = MoverSnapshot & ReturnType<typeof snapshotOf>;

/** The remote copy's play, headless (`hitPoseReloadLayer.test.ts` `PageCopy`), with `RemotePlayers`' flinch slot. */
class PageCopy {
  readonly skeleton: Skeleton;
  readonly anim: Animator;
  readonly pose: WeaponPose;
  readonly hands: ThrowPose;
  /** `RemotePlayers`' per-body flinch fields (`flinch`, `under`, `coverLand`), as `stepFlinch` reads them. */
  readonly r: { flinch: { clip: string; t: number; pushed?: true } | null; under: { clip: string; t: number } | null; coverLand: number | null } = { flinch: null, under: null, coverLand: null };
  private readonly raise = new WeaponRaise();
  private readonly feed = new RaiseFeed();
  private item: Firearm = 'rifle';
  constructor(sk: SimSkeleton, clips: readonly MotionClip[], table: MotionTable | null, private readonly playClips: PlayClips, readonly told: boolean) {
    this.skeleton = new Skeleton(sk.skeleton.model, sk.skeleton.modelMatrix, sk.skeleton.parts);
    this.anim = new Animator(this.skeleton, clips, table, { random: () => 0 });
    const byName = new Map(clips.map((c) => [c.name, c]));
    this.pose = new WeaponPose(byName, table);
    this.anim.setWeapon('rifle');
    this.pose.item = 'rifle';
    this.anim.addPoseLayer(this.pose.fireLayer);
    this.anim.addPoseLayer(this.pose.reloadLayer);
    this.hands = new ThrowPose(() => ({ clips: byName, table }));
    this.anim.addPoseLayer(this.hands.layer);
  }
  /** `remotePlayers.ts` `RemotePlayers.flinch` on a living, drawn body (no mark: at once). */
  flinch(clip: string): void {
    if (!this.told) return;
    pushFlinch(this.r, clip);                                    // the page's own (HS-111: a second flinch is a push of its own, `FUN_0028dc90` D:L135215-135220)
  }
  step(snap: Wide): void {
    const kit = remoteKitOf(snap);
    if (kit.item !== this.item) { this.feed.firearmChanged(); this.item = kit.item; this.anim.setWeapon(kit.item); this.pose.item = kit.item; }
    if (snap.alive) this.hands.follow(snap.hold ?? null, kit.item === 'pistol', snap.holdSerial);
    else { this.hands.follow(null, false); this.hands.stop(); }
    this.hands.step(DT);
    // `RemotePlayers.frame`: the flinch over the body's own play (the page's `stepFlinch`, its key the snapshot's traversal)
    stepFlinch(this.r, snap, DT, this.playClips);
    const w = this.raise.frame(DT, this.feed.input(snap, this.item === 'pistol', { trigger: snap.trigger, aiming: snap.aiming, raised: snap.raised }, null), DT);
    this.pose.fireWeight = w;
    this.pose.step(DT, reloadCut(snap), snap.airborne);
    this.anim.step(DT, { ...snap, aimWeight: w });
  }
}

/** A box's point at the fractions `f` of its extent, body frame (`hitPoseReloadLayer.test.ts`). */
const at = (b: BoneBox, f: readonly number[]): number[] => {
  const p = [0, 1, 2].map((k) => b.box[k]! + (b.box[3 + k]! - b.box[k]!) * f[k]!), w = b.w;
  return [0, 1, 2].map((r) => p[0]! * w[r]! + p[1]! * w[4 + r]! + p[2]! * w[8 + r]! + w[12 + r]!);
};
const CORNERS = [0, 1].flatMap((x) => [0, 1].flatMap((y) => [0, 1].map((z) => [x, y, z])));
/** The worst corner's per-axis distance between two sets of the same bones' boxes, and the bone (its skeleton index) it is on. */
const gap = (a: readonly BoneBox[], b: readonly BoneBox[]): { worst: number; bone: number } => {
  expect(a.length).toBe(b.length);
  let worst = 0, bone = -1;
  a.forEach((c, i) => {
    expect(c.bone).toBe(b[i]!.bone);
    for (const f of CORNERS) {
      const p = at(c, f), q = at(b[i]!, f);
      for (let k = 0; k < 3; k++) { const d = Math.abs(p[k]! - q[k]!); if (d > worst) { worst = d; bone = c.bone; } }
    }
  });
  return { worst, bone };
};
/** One bone's box middle, body frame (`bone`: its skeleton index). */
const mid = (boxes: readonly BoneBox[], bone: number): number[] => at(boxes.find((b) => b.bone === bone)!, [0.5, 0.5, 0.5]);

const partName = (p: number | null | undefined): string => (p === null || p === undefined ? 'miss' : p < 0 ? 'none' : Object.keys(PART).find((k) => PART[k as keyof typeof PART] === p) ?? String(p));

/** The poser's flinch slot (`HitPoser`'s private `flinch`, `remotePlayers.ts`' per-body fields), read by a cast. */
type PoserInside = { boxes(): BoneBox[]; flinch: { flinch: { clip: string; t: number } | null } };
type Inside = { poser: { pose: PoserInside } | null; alive: boolean; mounted: number | null; history: { tick: number }[]; sim: { seq: number; walker: { rootTilt: { q: MoverSnapshot['rootTilt'] }; state: { x: number; y: number; z: number; yaw: number } } } };
type RoomInside = { body(p: unknown): BodyState; feetOrigin: [number, number, number]; flinch(victim: unknown, part: number, was: number): void; hitPose(p: unknown): number };
/** The snapshot stride (`TICK_HZ / SNAPSHOT_HZ`): the room's rewind gives a past snapshot tick's entry whole (`room.ts` `drawnPastOf`). */
const STRIDE = TICK_HZ / SNAPSHOT_HZ;
/** Ticks the retained-history query waits after the flinched tick it judges (`room.ts` `REWIND_HISTORY_TICKS` holds them). */
const RETAINED_AFTER = 8;
/** Ticks the end edge is followed past the clip's end. */
const SETTLE_TICKS = 30;

for (const { plant, suffix } of PLANT_STATES) describe.skipIf(!MP2 || !PACK || !READERC)(`LATER 1883 HIT-POSE-FLINCH: the room's hit pose lays the flinch the page draws${MP2 && PACK && READERC ? '' : ` (${FIXTURES_ABSENT})`}${suffix}`, () => {
  usePlantState(plant);
  const skeletons = MP2 && PACK && READERC ? simSkeletonsFromBytes(MP2, READERC, PACK) : { seal: [], terrorist: [], escortees: [] };
  const names = [...new Set([...PAGE_CLIPS, ...Object.values(FIRE_VERSIONS), ...THROW_CLIPS, ...ALL_RELOAD_CLIPS, ...FLINCH_CLIPS])];
  const clips = PACK ? clipsFromPack(PACK, names) : [];
  const table = READERC ? motionTableFromArchive(READERC) : null;
  /** The page's `PlayClips` (`RemotePlayers.setClips`): the clips and `motion.rdr`'s rows as pairs. */
  const playClips: PlayClips = { clips, table: table ? [...table.entries()] : null };
  const seal = (): SimSkeleton => skeletons.seal[0]!;
  /** A skeleton index's bone name. */
  const boneName = (i: number): string => (i < 0 ? '-' : seal().skeleton.parts[i]!.name);

  /** A case-2 line: through the page's drawn `bone`'s middle from B's front or side, the part the drawn body and the room's rewind give it. */
  type Line = { bone: string; from: 'front' | 'side'; point: V3; drift: number; pagePart: number | null; roomPart: number | null };
  type Key = { k: number; tick: number; clip: string | null; t: number; roomT: number | null; room: BoneBox[]; page: BoneBox[]; bare: BoneBox[]; lines: Line[] };
  /** The tick after the page's flinch ended: the room's poser's flinch slot, and the room's, the page's and the bare copy's boxes. */
  type End = { k: number; roomFlinch: unknown; ab: { worst: number; bone: number }; roomBare: number; pageBare: number; after: { ab: number; roomBare: number; pageBare: number }[] };
  /** The retained-history query: the lines of a flinched snapshot tick put again to the room's rewind `RETAINED_AFTER` ticks later. */
  type Retained = { k: number; tick: number; lines: (Line & { later?: number | null })[] };   // `later` absent until the query runs (Fable delta N6)
  type Run = { clip: string; clips: string[]; keys: Key[]; before: { worst: number; bone: number }; end: End | null; retained: Retained | null; again: number | null };
  /** One case: A's round at B's drawn `aim` bone; B crouched first when asked; a second round at `again` ticks into the flinch when asked. */
  type Case = { aim: string; crouch?: boolean; again?: number };

  const memo = new Map<string, Run>();
  /**
   * B standing (or crouched) still in the room (`helpers/hitPoseRoom`, the D = 40 kit); the room's poser made anew with
   * the page's copies (`told`, and `bare`: never told the flinch); A shoots B's drawn `aim` bone; every tick after, the
   * events seat 1's page was sent are given to the copies, the room steps, and the copies step on the room's `BodyState`
   * of B. Keys every tick while the told copy's flinch plays; at each, 10-20 ticks in, the case-2 rays through the page's
   * drawn damage bones are put to the room; the first snapshot tick among them is put again `RETAINED_AFTER` ticks later
   * (the room's retained history); the tick the page's flinch ends is the end edge.
   */
  const flinchRun = (c: Case): Run => {
    const key = JSON.stringify(c), had = memo.get(key);
    if (had) return had;
    const sk = seal();
    // A's look at B's drawn bone: read off a first room run the same way (the helper holds A at yaw 270, pitch 0 --
    // over the trunk), then held from A's first command in the case's room, A's turn snapped as `roomDamage.test.ts` stages it
    const probe = hitPoseRoom(sk, clips, table, { kits: KITS });
    if (c.crouch) probe.press('crouch');
    probe.run(c.crouch ? 40 : 20);
    const a = probe.room.player(1)!.sim.walker;
    const look = faceToward({ feet: [a.state.x, a.state.y, a.state.z], posture: a.posture }, probe.drawn(c.aim));
    const t = hitPoseRoom(sk, clips, table, { kits: KITS, held: { 1: look } });
    const R = t.room as unknown as RoomInside;
    t.room.player(1)!.sim.allowSnap();
    if (c.crouch) t.press('crouch');
    t.run(c.crouch ? 40 : 20);
    const p = t.room.player(2)! as unknown as Inside;
    p.poser = null;                                                // the room's poser made anew, as at a spawn, the tick the copies are made
    const page = new PageCopy(sk, clips, table, playClips, true), bare = new PageCopy(sk, clips, table, playClips, false);
    let seen = t.events(1).length;
    const told: string[] = [];
    const deliver = (): void => {
      const evs = t.events(1).slice(seen) as (ServerEvent & { id?: number; clip?: string })[];
      seen = t.events(1).length;
      for (const e of evs) if (e.type === 'flinch' && e.id === 2 && typeof e.clip === 'string') { told.push(e.clip); page.flinch(e.clip); bare.flinch(e.clip); }
    };
    const stepCopies = (): void => {
      const body = R.body(p);
      const snap = { ...snapshotOf(decodeSnapshot(encodeSnapshot({ tick: t.room.tick, own: null, bodies: [body] }, R.feetOrigin)).bodies[0]!), rootTilt: p.sim.walker.rootTilt.q } as Wide;
      const plain = { ...snap };                                   // the bare copy's own: `stepFlinch` writes the told copy's traversal
      page.step(snap);
      bare.step(plain);
    };
    const tick = (): void => { deliver(); t.run(1); deliver(); stepCopies(); };
    /** B's bone in the world as the told copy draws it now (`helpers/boneRays` `testBoxes`' centre). */
    const drawnNow = (bone: string): V3 => {
      const s = p.sim.walker.state;
      return testBoxes(page.skeleton, [s.x, s.y, s.z], s.yaw).find((b) => b.bone === bone)!.centre;
    };
    /** A's round at B's drawn `bone`: the room takes and judges it this step, sends `flinch`, the copies take it. */
    const shootAt = (bone: string): void => { deliver(); t.shoot(drawnNow(bone)); deliver(); stepCopies(); };
    for (let i = 0; i < 10; i++) tick();                           // the copies and the new poser under way, still
    const before = gap(p.poser!.pose.boxes(), posedBoxes(page.skeleton));
    shootAt(c.aim);
    expect(p.alive, `A's D = 40 round at ${c.aim} leaves B alive`).toBe(true);
    expect(told.length, "the room flinched B and told seat 1's page (`flinch`)").toBeGreaterThan(0);
    console.log(`HIT-POSE-FLINCH ${key}: the round's flinches told: ${told.join(', ')}`);
    const keys: Key[] = [];
    let end: End | null = null, retained: Retained | null = null, again: number | null = null;
    for (let k = 0; k < 600; k++) {
      if (k > 0) {
        if (k === c.again) { shootAt(c.aim); again = t.room.tick; expect(p.alive, 'the second round leaves B alive').toBe(true); }
        else tick();
      }
      const room = p.poser!.pose.boxes(), drawn = posedBoxes(page.skeleton);
      if (!page.r.flinch) {
        end = { k, roomFlinch: p.poser!.pose.flinch.flinch, ab: gap(room, drawn), roomBare: gap(room, posedBoxes(bare.skeleton)).worst, pageBare: gap(drawn, posedBoxes(bare.skeleton)).worst, after: [] };
        // on past the end: the room's and the page's bodies against each other and against the bare copy's, tick by tick
        for (let j = 1; j <= SETTLE_TICKS; j++) {
          tick();
          const r2 = p.poser!.pose.boxes(), d2 = posedBoxes(page.skeleton), b2 = posedBoxes(bare.skeleton);
          end.after.push({ ab: gap(r2, d2).worst, roomBare: gap(r2, b2).worst, pageBare: gap(d2, b2).worst });
        }
        break;
      }
      // Case 2's lines, 10-20 ticks in: through each drawn damage bone's middle, from B's front and his side (`helpers/hitPoseRoom`
      // `part`'s lines: 30 u before the point, 60 u of reach), put to the page's drawn boxes (`helpers/boneRays`, the
      // test's own slab rule and research 398's damage rule) and to the room's rewind at this tick (`part`)
      const lines: Line[] = [];
      if (k >= 10 && k <= 20) {
        const s = p.sim.walker.state, feet: V3 = [s.x, s.y, s.z], y = (s.yaw * Math.PI) / 180;
        const pageBoxes = testBoxes(page.skeleton, feet, s.yaw);
        for (const bone of LINE_BONES) {
          const i = seal().skeleton.indexOf(bone), a = mid(drawn, i), cc = mid(room, i);
          const drift = Math.hypot(a[0]! - cc[0]!, a[1]! - cc[1]!, a[2]! - cc[2]!);
          const point = pageBoxes.find((b) => b.bone === bone)!.centre;
          for (const from of ['front', 'side'] as const) {
            const d: V3 = from === 'front' ? [Math.sin(y), 0, Math.cos(y)] : [Math.cos(y), 0, -Math.sin(y)];
            const o: V3 = [point[0] - d[0] * 30, point[1] - d[1] * 30, point[2] - d[2] * 30];
            const pagePart = testApplications(testRecords(o, d, 60, pageBoxes))[0] ?? null;
            lines.push({ bone, from, point, drift, pagePart, roomPart: t.part(point, from, t.room.tick) });
          }
        }
        if (!retained && t.room.tick % STRIDE === 0) retained = { k, tick: t.room.tick, lines: lines.map((l) => ({ ...l })) };
      }
      // the retained-history query: the flinched snapshot tick judged again from the room's history, `RETAINED_AFTER` ticks on
      if (retained && k === retained.k + RETAINED_AFTER) for (const l of retained.lines) l.later = t.part(l.point, l.from, retained.tick);
      keys.push({ k, tick: t.room.tick, clip: page.r.flinch.clip, t: page.r.flinch.t, roomT: p.poser!.pose.flinch.flinch?.t ?? null, room, page: drawn, bare: posedBoxes(bare.skeleton), lines });
    }
    const run: Run = { clip: told[0]!, clips: told, keys, before, end, retained, again };
    memo.set(key, run);
    return run;
  };

  /** A = B per tick: the room's poser's boxes against the told copy's, and the told copy's against the bare one's. */
  const agree = (run: Run, label: string): void => {
    console.log(`HIT-POSE-FLINCH ${label} before the round: room vs drawn ${run.before.worst.toExponential(2)} u (${boneName(run.before.bone)})`);
    expect(run.before.worst, 'before the flinch: A = B (the copy and the poser agree)').toBeLessThanOrEqual(LOOK_SLACK);
    expect(run.keys.length, `the page drew the flinch ${run.clip}`).toBeGreaterThan(8);
    const rows = run.keys.map((k) => ({ k, ab: gap(k.room, k.page), moved: gap(k.page, k.bare).worst }));
    const lines = rows.map(({ k, ab, moved }) => `  tick +${k.k} (t ${k.t.toFixed(3)} s, room ${k.roomT?.toFixed(3) ?? '-'}): room vs drawn ${ab.worst.toFixed(3)} u (${boneName(ab.bone)}); drawn vs bare ${moved.toFixed(3)} u`);
    const report = `HIT-POSE-FLINCH ${label} ${run.clips.join(' then ')}, per tick, the worst bone's corner gap:\n${lines.join('\n')}`;
    console.log(report);
    // the drawn flinch moves the body (the case is not vacuous), and the room's poser's flinch is the page's, tick for tick
    expect(Math.max(...rows.map((r) => r.moved)), `${run.clip}: the flinch moves the drawn boxes`).toBeGreaterThan(1);
    for (const k of run.keys) expect(k.roomT, `tick +${k.k}: the poser's flinch at the page's t`).toBeCloseTo(k.t, 9);
    const worst = Math.max(...rows.map((r) => r.ab.worst));
    expect(worst, report).toBeLessThanOrEqual(LOOK_SLACK);
  };

  /** Case 2 over the run's 10-20 ticks: every tick swept (each with its 16 lines), and the room's rewind judging each line as the drawn body. */
  const judged = (run: Run, label: string): void => {
    const swept = run.keys.filter((k) => k.k >= 10 && k.k <= 20);
    expect(swept.map((k) => k.k), `${label} ${run.clip}: the sweep covered every tick +10..+20`).toEqual(Array.from({ length: 11 }, (_, i) => 10 + i));
    for (const k of swept) expect(k.lines.length, `tick +${k.k}: every damage bone from the front and the side`).toBe(LINE_BONES.length * 2);
    const lines = swept.flatMap((k) => k.lines.map((l) => ({ k: k.k, ...l })));
    const met = lines.filter((l) => l.pagePart !== null);
    expect(met.length, "the lines meet the page's drawn body").toBeGreaterThan(0);
    const off = met.filter((l) => l.roomPart !== l.pagePart);
    const missed = off.filter((l) => l.roomPart === null);
    const show = (l: (typeof lines)[number]): string => `  tick +${l.k}: ${l.from} through ${l.bone} (drawn ${l.drift.toFixed(3)} u off the room's): the drawn body gives ${partName(l.pagePart)}, the room's rewind ${partName(l.roomPart)}`;
    const report = `HIT-POSE-FLINCH ${label} ${run.clip}: ${off.length} of ${met.length} lines through the drawn body judged otherwise by the room (${missed.length} missed B):\n${off.map(show).join('\n')}`;
    console.log(report);
    expect(off.length, report).toBe(0);
  };

  it("A = B through a flinch: every tick of the page's drawn flinch, the room's poser's boxes are the drawn body's (within LOOK_SLACK)", () => {
    agree(flinchRun({ aim: 'spinehi' }), 'trunk');
  }, 120_000);

  it("a round through the flinched body: every line through a drawn damage bone, 10-20 ticks into the flinch, meets B in the room's rewind at the part the drawn body gives it", () => {
    judged(flinchRun({ aim: 'spinehi' }), 'trunk');
  }, 120_000);

  it("the replay's clip, seal_flinch_larm (a left-arm round standing): A = B, and the room's rewind judges the drawn arm-flinched body", () => {
    const run = flinchRun({ aim: 'lbicep' });
    expect(run.clip, 'a standing left-arm hit flinches in seal_flinch_larm (`FLINCH_LISTS` LARM, its long hit skipped)').toBe('seal_flinch_larm');
    agree(run, 'left arm');
    judged(run, 'left arm');
  }, 180_000);

  it('crouched: the room flinches a crouched body in the crouch list, and its poser lays it as the page draws it', () => {
    const run = flinchRun({ aim: 'spinehi', crouch: true });
    expect(FLINCH_LISTS[PART.BODY]!.crouch, `the crouched trunk's flinch: ${run.clip}`).toContain(run.clip);
    agree(run, 'crouched');
  }, 180_000);

  it('a second flinch during the first: the room restarts its poser\'s flinch as the page restarts its copy\'s, A = B through both', () => {
    const run = flinchRun({ aim: 'spinehi', again: 15 });
    expect(run.clips.length, 'the room flinched B again (the second round, its pierce may flinch twice in its tick)').toBeGreaterThan(1);
    const k = run.keys.find((x) => x.k === 15)!;
    expect(k.t, "the page's flinch restarted at the second round's tick").toBeCloseTo(1 / TICK_HZ, 9);
    expect(run.keys.find((x) => x.k === 14)!.t, 'the first ran to then').toBeCloseTo(15 / TICK_HZ, 9);
    agree(run, 'twice');
  }, 180_000);

  it("the end edge: the tick the page's flinch has played out, the room's poser's has too, and the two bodies agree through the blend-out", () => {
    const run = flinchRun({ aim: 'spinehi' });
    const e = run.end!;
    expect(e, 'the flinch played out within the run').not.toBeNull();
    console.log(`HIT-POSE-FLINCH end edge at tick +${e.k}: room vs drawn ${e.ab.worst.toExponential(2)} u; room vs bare ${e.roomBare.toFixed(3)} u, drawn vs bare ${e.pageBare.toFixed(3)} u\n${e.after.map((a, j) => `  +${j + 1} past: room vs drawn ${a.ab.toExponential(2)}, room vs bare ${a.roomBare.toFixed(3)}, drawn vs bare ${a.pageBare.toFixed(3)}`).join('\n')}`);
    expect(e.roomFlinch, "the room's poser's flinch ended on the page's tick").toBeNull();
    expect(run.keys.at(-1)!.roomT, "the room's poser's flinch ran to the page's last tick").not.toBeNull();
    expect(e.ab.worst, 'A = B the tick after the clip').toBeLessThanOrEqual(LOOK_SLACK);
    // Not bare at once on either side: the animator blends out of the clip's last key (the traversal seam) over about 27
    // ticks, the room's poser and the page's copy alike -- A = B on every tick past the end, each the same distance off
    // the bare copy, that distance falling to the idle's own small offset (0.14 u on this disc, the same on both sides).
    for (const [j, a] of e.after.entries()) {
      expect(a.ab, `+${j + 1} past the end: A = B`).toBeLessThanOrEqual(LOOK_SLACK);
      expect(Math.abs(a.roomBare - a.pageBare), `+${j + 1} past the end: the room and the page equally off the bare copy`).toBeLessThanOrEqual(LOOK_SLACK);
    }
    expect(e.after.at(-1)!.roomBare, 'the blend-out ran down').toBeLessThan(e.roomBare / 10);
  }, 120_000);

  it("the room's retained history: a flinched snapshot tick judged again RETAINED_AFTER ticks later, through the rewind, gives the flinched verdict", () => {
    const run = flinchRun({ aim: 'spinehi' });
    const r = run.retained!;
    expect(r, 'a snapshot tick 10-20 ticks into the flinch').not.toBeNull();
    expect(r.lines.every((l) => l.later !== undefined), 'the past tick put again').toBe(true);
    const met = r.lines.filter((l) => l.pagePart !== null);
    expect(met.length).toBeGreaterThan(0);
    const show = r.lines.map((l) => `  ${l.from} through ${l.bone}: drawn ${partName(l.pagePart)}, the room then ${partName(l.roomPart)}, ${RETAINED_AFTER} ticks later ${partName(l.later)}`).join('\n');
    console.log(`HIT-POSE-FLINCH retained history, tick +${r.k} (room tick ${r.tick}):\n${show}`);
    expect(r.lines.map((l) => l.later), show).toEqual(r.lines.map((l) => l.pagePart));
    // the verdict is the flinched body's: some line through the drawn flinched body gives another part than the bare body would
    const k = run.keys.find((x) => x.k === r.k)!;
    expect(gap(k.page, k.bare).worst, 'the flinch moved the body at that tick').toBeGreaterThan(1);
  }, 120_000);

  it("a flinch started after the tick's pose is kept (a surviving direct projectile hit: `flyGrenades` runs after `remember`) runs on the bullet's timeline from the next keep", () => {
    const t = hitPoseRoom(seal(), clips, table, { kits: KITS });
    t.run(10);
    const R = t.room as unknown as RoomInside, p = t.room.player(2)! as unknown as Inside;
    expect(p.history.at(-1)!.tick, "the tick's pose kept").toBe(t.room.tick);
    R.flinch(p, PART.BODY, Number.POSITIVE_INFINITY);               // the room's flinch, as `directHit` calls it after the keep
    expect(p.poser!.pose.flinch.flinch, 'the poser\'s flinch started').not.toBeNull();
    t.run(1);
    // a bullet's (before the keep): t 1 / TICK_HZ at the hit tick's keep, 2 / TICK_HZ at the next
    expect(p.poser!.pose.flinch.flinch!.t, "the next keep at the bullet's phase").toBeCloseTo(2 / TICK_HZ, 9);
  }, 120_000);

  it("a mounted body's flinch is cleared in the poser, as the page clears its copy's on the turret's pose (`RemotePlayers.frame`'s `if (mount)`)", () => {
    const t = hitPoseRoom(seal(), clips, table, { kits: KITS });
    t.run(10);
    const R = t.room as unknown as RoomInside, p = t.room.player(2)! as unknown as Inside;
    R.flinch(p, PART.BODY, Number.POSITIVE_INFINITY);
    t.run(1);
    expect(p.poser!.pose.flinch.flinch, 'flinching').not.toBeNull();
    p.mounted = 0;                                                  // on a turret (the room's `mounted`), one hit-pose step
    try { R.hitPose(p); } finally { p.mounted = null; }
    expect(p.poser!.pose.flinch.flinch, "the mount's take clears the poser's flinch").toBeNull();
  }, 120_000);
});

describe.skipIf(!READERC)(`LATER 1883 fold 1 (Fable F5): no flinch row of motion.rdr is BlendOverlay${READERC ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it('every FLINCH_CLIPS row read off the fixture READERC.ZAR (`readMotionTable`) has blendOverlay false: the flinch replaces the whole skeleton (`FUN_0058e160` D4:L486733-486736)', () => {
    const rows = motionTableFromArchive(READERC!)!;
    for (const name of FLINCH_CLIPS) {
      expect(rows.get(name), `${name}: a motion.rdr row`).toBeDefined();
      expect(rows.get(name)!.blendOverlay, `${name}: BlendOverlay`).toBe(false);
    }
    // the reader sees the flag where a row has it (the pin is not vacuous)
    expect([...rows.values()].some((e) => e.blendOverlay === true), 'some motion.rdr row is BlendOverlay').toBe(true);
  });
});
