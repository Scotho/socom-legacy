// test/remoteFlinchDrawnClock.test.ts -- LATER 1883 HIT-POSE-FLINCH folds 1 and 2 (the reviews' F1, Fable and Codex; a
// BROWSER ADAPTATION -- the page's interpolation delay has no original): another body's flinch is heard from the room's
// `flinch` event at the hit's tick, about one interpolation delay (`INTERP_DELAY_MS`, `NetClient.viewTick`) before the
// page draws that body at the hit's tick, and the room's poser is judged at the shooter's drawn tick (`room.ts`
// `drawnPastOf`). Fold 1 started the clip at the drawn tick past the mark it was heard under (`NetClient.heardTick`),
// seeded `(drawn - mark) / TICK_HZ`, then ran it on by the frame's `dt` -- so a snapshot gap (the drawn tick held) let it
// play on and finish while the body held, and a clamped, slewed or irregular frame put its phase off the drawn clock
// (Codex delta 1). Fold 2 (the design read `pilot/kill/DESIGN-1883-page-clock.md` section A): a marked flinch keeps its
// ORIGIN on the drawn-tick axis, `mark - FLINCH_DRAWN_ORIGIN_ADAPTATION` (0.5 tick: the hit tick is `mark + 1` or
// `mark + 2`, the room's staircase adds a mean tick), and its phase is DERIVED every frame, `(drawn - start) / TICK_HZ`;
// dt is not read for it. An event with no mark starts at once and integrates dt (the earlier behaviour).
//
// "The room's poser" here is the room's own flinch rule, run on its own slot: `HitPoser.startFlinch` (`{ clip, t: 0 }` at
// the room's hit tick H, inside the step's commands, before `remember`) and `HitPoser.step`'s first call,
// `../src/remotePoseRules` `stepFlinch` (the four-argument form), once a tick before the tick's pose is kept: the pose
// kept at tick k carries the flinch at t = (k - H + 1) / TICK_HZ. What the room JUDGES at the shooter's drawn tick d is
// that pose at N(d), the first snapshot tick at or past d (`drawnPastOf`: a moment on a snapshot tick is that snapshot,
// one between two the newer's) -- the STAIRCASE this file compares the page against. The marks are the real ones: the
// `flinch` event of tick H leaves before snapshot H, so it is heard under H - 2 (H even) or H - 1 (H odd), never H
// (Fable delta N2). The real `RemotePlayers` runs; the body's view and `Play` are stand-ins (as
// `./remoteReloadDrawnClock.test.ts`). Unit-test evidence only; nothing here is a capture or a rendered run.
import { describe, expect, it, vi } from 'vitest';
import { Group, PerspectiveCamera, Scene } from 'three';
import { RemotePlayers } from '../src/remotePlayers';
import { stepFlinch } from '../src/remotePoseRules';
import { snapshotOf } from '../src/net/body';
import type { PlayClips } from '../src/play';
import type { LoadedMap } from '../src/loadMap';
import { BodyFlag, SNAPSHOT_HZ, TICK_HZ, type BodyState } from '../src/net/protocol';
import { DEFAULT_LIGHTING } from '../src/lighting';

vi.mock('../src/bodyView', () => ({
  buildBody: () => ({ group: new Group(), dispose: () => {}, stats: { fittingNames: [] }, setGearVisible: () => false }),
}));
vi.mock('../src/play', async () => { const { Group: G } = await import('three'); return { Play: class {
  launcher = new G(); hand = new G();
  launcherNode() { return this.launcher; }
  heldNode() { return this.hand; }
  setRifleStowed() {} stopVictory() {}
  setBody() {} setShadeMap() {} setFlyToggle() {} setAnimSet() {} setClips() {} setWeaponInput() {} setItem() {} setMounts() {}
  setWeapon() {} setSidearm() {} addPoseLayer() {} motionSource() { return null; } onEvent() {}
  respawn() {} remoteReload() {} stopRemoteReload() {}
  frame() {}
  animStats() { return null; }
} }; });

const ID = 3;
const state = (alive = true): BodyState => ({
  id: ID, feet: [0, 0, 0], yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0,
  flags: alive ? BodyFlag.Alive : 0, stance: 0, landing: 0, jumps: 0,
  ground: 0, groundForward: 0, groundRight: 0, groundCls: -1, stickSnaps: 0,
  action: 0, actionSerial: 0, actionT: 0, actionSeconds: -1,
  overlay: 0, overlayT: 0, overlaySeconds: 0, turnRate: 0,
  trav: 0, travFrame: 0, travRootY: Number.NaN, travBlend: 0, travBlendWeight: 0, peek: 0, weapon: 255, slot: 0,
});

/** The room's hit tick (the step that judged the round and sent `flinch`), even. */
const H = 100;
/** The snapshot stride (`TICK_HZ / SNAPSHOT_HZ`). */
const STRIDE = TICK_HZ / SNAPSHOT_HZ;
/** The mark a `flinch` judged at `hit` is heard under: the newest snapshot tick before it (`flinch` leaves before snapshot `hit`). */
const markOf = (hit: number): number => (hit % STRIDE === 0 ? hit - STRIDE : hit - (hit % STRIDE));
/** The page draws the others about six ticks behind what it has heard (`INTERP_DELAY_MS` at `TICK_HZ`). */
const BEHIND = 6;
/** A flinch clip of `flinch.test.ts`' shape: 25 keys, 0.8 s of playback (`oneShotSeconds`: 0.73728 s, about 44 ticks). */
const CLIP = 'seal_flinch_larm';
const CLIPS: PlayClips = {
  clips: [{ name: CLIP, version: 5, duration: 25 / 30, frameCount: 25, rate: 30, unknown10: -1, unknown14: 1, parts: [] }],
  table: [[CLIP, { looped: false, playback: 0.8, maxVelocity: -1, blendTime: null, transitionA: null, transitionB: null, noInterrupt: null, callbacks: [] }]],
} as unknown as PlayClips;
/** The design read's band (section A), page minus room against the room's staircase: within +/-1.5 ticks, at any frame rate. */
const BAND = 1.5;
/** The origin's offset before the mark (`FLINCH_DRAWN_ORIGIN_ADAPTATION`), in ticks. */
const ORIGIN = 0.5;

type Slot = { flinch: { clip: string; t: number; pushed?: true; start?: number } | null; under: { clip: string; t: number } | null; coverLand: number | null };
type Marked = {
  flinch(id: number, clip: string, mark?: number | null, life?: number): void;
  died(id: number, clip: string | null, mark?: number | null, life?: number): void;
  frame(dt: number, bodies: readonly BodyState[], camera: PerspectiveCamera, real?: number, drawnTick?: number | null): void;
};

/** The room's poser's flinch at each tick (`HitPoser.startFlinch` at each of `hits`, then `stepFlinch` before each keep), by tick: its t, or null. */
function roomFlinch(hits: readonly number[], until: number, clip = CLIP): Map<number, number | null> {
  const slot: Slot = { flinch: null, under: null, coverLand: null }, out = new Map<number, number | null>();
  for (let k = hits[0]! - 20; k <= until; k++) {
    if (hits.includes(k)) slot.flinch = { clip, t: 0 }, slot.under = null;
    stepFlinch(slot, { ...snapshotOf(state()) }, 1 / TICK_HZ, CLIPS);
    out.set(k, slot.flinch?.t ?? null);
  }
  return out;
}
/** What the room judges at drawn tick `d` (`drawnPastOf`): the pose kept at N(d), the first snapshot tick at or past d. */
const judged = (room: Map<number, number | null>, d: number): number | null => room.get(Math.ceil(d / STRIDE - 1e-9) * STRIDE) ?? null;

function rig(built = true) {
  const remote = new RemotePlayers(new Scene()), camera = new PerspectiveCamera();
  remote.setMap({ body: {} } as LoadedMap, DEFAULT_LIGHTING, null);
  remote.setClips(CLIPS);
  const marked = remote as unknown as Marked;
  const slot = (): Slot['flinch'] => (remote as unknown as { remotes: Map<number, Slot> }).remotes.get(ID)?.flinch ?? null;
  /** One frame at drawn tick `at` with `dt` (one tick by default); the copy's flinch's t after it, or null. */
  const frame = (at: number | null, alive = true, dt = 1 / TICK_HZ): number | null => {
    marked.frame(dt, [state(alive)], camera, dt, at);
    return slot()?.t ?? null;
  };
  if (built) frame(H - BEHIND - 2);
  return { marked, frame, slot };
}

/** The drawn flinch (page) against the judged one (room's staircase), sample by sample: start and end edges and the phase, in ticks. */
function compare(page: Map<number, number | null>, room: Map<number, number | null>) {
  const ds = [...page.keys()].sort((a, b) => a - b);
  const p = ds.filter((d) => page.get(d) != null), r = ds.filter((d) => judged(room, d) != null);
  const phase = ds.filter((d) => page.get(d) != null && judged(room, d) != null).map((d) => (page.get(d)! - judged(room, d)!) * TICK_HZ);
  return {
    start: [p[0] ?? null, r[0] ?? null] as const,
    endLead: p.length && r.length ? r.at(-1)! - p.at(-1)! : null,
    phase,
    report: ds.filter((d) => page.get(d) != null || judged(room, d) != null).map((d) => `${d}: page ${page.get(d) == null ? '-' : (page.get(d)! * TICK_HZ).toFixed(3)} room ${judged(room, d) == null ? '-' : (judged(room, d)! * TICK_HZ).toFixed(3)}`).join('\n'),
  };
}
const inBand = (c: ReturnType<typeof compare>, msg: string): void => {
  expect(c.start[0], `the start edge is the room's, exactly: ${msg}`).toBe(c.start[1]);
  expect(c.start[0], msg).not.toBeNull();
  expect(Math.abs(c.endLead!), `the end edge within ${BAND} ticks: ${msg}`).toBeLessThanOrEqual(BAND + 1e-9);
  for (const d of c.phase) expect(Math.abs(d), `the phase within ${BAND} ticks: ${msg}`).toBeLessThanOrEqual(BAND + 1e-9);
};

describe("LATER 1883 fold 2 (ONE-CLOCK, derived): another body's flinch phase is the drawn clock's, from the mark it was heard under", () => {
  for (const hit of [H, H + 1]) {
    it(`hit at ${hit} (${hit % 2 ? 'odd' : 'even'}), heard under ${markOf(hit)}: against the room's staircase, the start edge exact, phase and end within +/-${BAND} ticks (D3)`, () => {
      const { marked, frame } = rig();
      const mark = markOf(hit), room = roomFlinch([hit], hit + 70), page = new Map<number, number | null>();
      marked.flinch(ID, CLIP, mark, 0);                             // heard while the page draws hit - 8
      for (let d = H - BEHIND; d <= hit + 60; d += 0.25) page.set(d, frame(d, true, 0.25 / TICK_HZ));
      const c = compare(page, room);
      inBand(c, `hit ${hit} mark ${mark}:\n${c.report}`);
      // the derived phase itself: (d - mark + 0.5) / TICK_HZ at every drawn sample it plays
      for (const [d, t] of page) if (t !== null) expect(t * TICK_HZ, `drawn ${d}`).toBeCloseTo(d - mark + ORIGIN, 9);
    });
  }

  it('D1: the same marked flinch under 60, 30 and 144 fps, a clamped 250 ms hitch, and dt passed as 0 and as 1 s gives the same t at every common drawn tick: (d - mark + 0.5) / TICK_HZ', () => {
    const mark = markOf(H);
    /** A schedule: [drawn tick, dt] per frame, from drawn 90. */
    const ticks = (step: number, until: number, dt: number): [number, number][] => Array.from({ length: Math.floor((until - 90) / step) + 1 }, (_, i) => [90 + i * step, dt]);
    const schedules: Record<string, [number, number][]> = {
      '60 fps': ticks(1, 130, 1 / 60),
      '30 fps': ticks(2, 130, 1 / 30),
      '144 fps': Array.from({ length: 97 }, (_, i): [number, number] => [90 + (i * 5) / 12, 1 / 144]),
      // a 250 ms hitch at drawn 104: the drawn clock jumps 15 ticks, the frame's dt clamped (`frameTime`) to 0.1 s
      'hitch': [...ticks(1, 104, 1 / 60), ...ticks(1, 130, 1 / 60).filter(([d]) => d >= 119).map(([d], i): [number, number] => [d, i === 0 ? 0.1 : 1 / 60])],
      'dt 0': ticks(1, 130, 0),
      'dt 1 s': ticks(1, 130, 1),
    };
    const seen = new Map<string, Map<number, number | null>>();
    for (const [name, frames] of Object.entries(schedules)) {
      const { marked, frame } = rig();
      marked.flinch(ID, CLIP, mark, 0);
      const ts = new Map<number, number | null>();
      for (const [d, dt] of frames) {
        const t = frame(d, true, dt);
        ts.set(Math.round(d * 1e6) / 1e6, t);
        if (d <= mark) expect(t, `${name}, drawn ${d}: not yet`).toBeNull();
        else if (d - mark + ORIGIN < 44) expect(t! * TICK_HZ, `${name}, drawn ${d}`).toBeCloseTo(d - mark + ORIGIN, 9);
      }
      seen.set(name, ts);
    }
    const common = [...seen.get('60 fps')!.keys()].filter((d) => [...seen.values()].every((m) => m.has(d)) && d > mark);
    expect(common.length, 'common drawn ticks past the mark').toBeGreaterThanOrEqual(2);
    for (const d of common) {
      const values = [...seen.entries()].map(([n, m]) => `${n} ${m.get(d)}`);
      expect(new Set([...seen.values()].map((m) => m.get(d))).size, `drawn ${d}: ${values.join(', ')}`).toBe(1);
    }
  });

  it('D2: snapshot starvation -- the drawn tick held on a snapshot tick for 120 frames of dt 1/60: t constant, the flinch not ended; then the clock resumes and the end edge is in band', () => {
    const { marked, frame } = rig();
    const mark = markOf(H), hold = H + 4, room = roomFlinch([H], H + 70), page = new Map<number, number | null>();
    marked.flinch(ID, CLIP, mark, 0);
    for (let d = H - BEHIND; d < hold; d++) page.set(d, frame(d));
    const held = frame(hold);
    expect(held! * TICK_HZ).toBeCloseTo(hold - mark + ORIGIN, 9);
    for (let i = 0; i < 120; i++) expect(frame(hold), `frame ${i} of the gap`).toBe(held);
    page.set(hold, held);
    for (let d = hold + 1; d <= H + 60; d++) page.set(d, frame(d));
    const c = compare(page, room);
    inBand(c, c.report);
  });

  it('nothing drawn before the drawn tick passes the mark; then the phase derived from it, the release frame adding nothing', () => {
    const { marked, frame } = rig();
    const mark = markOf(H);
    marked.flinch(ID, CLIP, mark, 0);
    for (let at = H - BEHIND; at <= mark; at++) expect(frame(at), `drawn ${at}`).toBeNull();
    const t = frame(mark + 0.5);
    expect(t).not.toBeNull();
    expect(t!).toBeCloseTo((0.5 + ORIGIN) / TICK_HZ, 9);          // (drawn - (mark - 0.5)) / TICK_HZ; was: + this frame's dt
  });

  it("N2: a second flinch judged during the first, heard under its own real mark, replaces it there -- every drawn sample compared with the room's staircase, the second's tick included", () => {
    const { marked, frame } = rig();
    const second = H + 10, room = roomFlinch([H, second], H + 80), page = new Map<number, number | null>();
    marked.flinch(ID, CLIP, markOf(H), 0);
    marked.flinch(ID, CLIP, markOf(second), 0);                     // both heard before either is drawn
    for (let d = H - BEHIND; d <= H + 70; d += 0.25) page.set(d, frame(d, true, 0.25 / TICK_HZ));
    expect(page.get(markOf(second))! * TICK_HZ, "the first still drawn at the second's mark").toBeCloseTo(markOf(second) - markOf(H) + ORIGIN, 9);
    expect(page.get(markOf(second) + 0.25)! * TICK_HZ, "restarted past the second's mark").toBeCloseTo(0.25 + ORIGIN, 9);
    expect(judged(room, second), "the room's poser restarted at the second's tick").toBeCloseTo(1 / TICK_HZ, 9);
    const c = compare(page, room);
    inBand(c, c.report);
  });

  it('a death marked after the flinch: the flinch drawn until the drawn death (not cut when the kill arrives), as the room\'s poser plays it until the kill', () => {
    const { marked, frame } = rig();
    const mark = markOf(H), kill = H + 3;                           // a kill judged at H + 4 or H + 5
    marked.flinch(ID, CLIP, mark, 0);
    marked.died(ID, 'death_stand_chest01', kill, 0);                // the kill heard while the page still draws H - 8
    for (let at = H - BEHIND; at <= mark; at++) expect(frame(at), `drawn ${at}`).toBeNull();
    for (let at = mark + 1; at <= kill; at++) expect(frame(at), `drawn ${at}: alive, flinching`).not.toBeNull();
    expect(frame(kill + 1, false), 'the drawn death').toBeNull();
  });

  it('a body not drawn yet when the flinch is heard: drawn first inside the clip, it plays it at the derived phase', () => {
    const { marked, frame } = rig(false);
    marked.flinch(ID, CLIP, markOf(H), 0);
    expect(frame(H + 5)! * TICK_HZ).toBeCloseTo(H + 5 - markOf(H) + ORIGIN, 9);
  });

  it('a flinch heard with no mark starts at once and integrates dt, as before (every caller that names none: the replay, a stand-in)', () => {
    const { marked, frame, slot } = rig();
    marked.flinch(ID, CLIP);
    expect(slot()).toMatchObject({ clip: CLIP, t: 0 });
    expect(slot()!.start).toBeUndefined();
    expect(frame(H - BEHIND)).toBeCloseTo(1 / TICK_HZ, 9);
    expect(frame(H - BEHIND, true, 0.05)).toBeCloseTo(1 / TICK_HZ + 0.05, 9);
  });
});

/**
 * Codex cx-1883-hitflinch5 (LATER 1709 with fold 2; a browser adaptation, the player's view only): in the view the others
 * are drawn the watched player's lead late (`./netPage` `povBodies`, the frame's drawn tick `shown - lead`) while his own
 * body is today's entry, so `RemotePlayers.frame` selects each body's tick (`subject`) once, and the same tick releases
 * its heard flinch AND derives the flinch's phase (`stepFlinch(..., tick)`): the subject's from today's drawn tick, the
 * other's from the late one -- as `./remoteReloadDrawnClock.test.ts`' LATER 1709 F1 case does for the reload's release.
 */
describe("LATER 1883 x LATER 1709: each body's flinch phase derived from its own selected tick (the watched subject's today, the other's late)", () => {
  type Subject = { id: number; drawnTick: number | null | undefined };
  type Viewed = Omit<Marked, 'frame'> & {
    frame(dt: number, bodies: readonly BodyState[], camera: PerspectiveCamera, real?: number, drawnTick?: number | null, subject?: Subject): void;
  };
  const LEAD = 10, OTHER = ID + 1;

  it('one flinch marked for each, lead 10: the subject at (shown - mark + 0.5) / TICK_HZ, the other at (shown - 10 - mark + 0.5) / TICK_HZ, each null until its own tick passes the mark', () => {
    const remote = new RemotePlayers(new Scene()), camera = new PerspectiveCamera();
    remote.setMap({ body: {} } as LoadedMap, DEFAULT_LIGHTING, null);
    remote.setClips(CLIPS);
    const marked = remote as unknown as Viewed;
    const remotes = (remote as unknown as { remotes: Map<number, Slot> }).remotes;
    /** One frame at today's drawn tick `shown`: the others drawn at `shown - LEAD`, the subject (ID) at `shown`; each body's t after it. */
    const frame = (shown: number): [number | null, number | null] => {
      marked.frame(1 / TICK_HZ, [state(), { ...state(), id: OTHER }], camera, 1 / TICK_HZ, shown - LEAD, { id: ID, drawnTick: shown });
      return [remotes.get(ID)?.flinch?.t ?? null, remotes.get(OTHER)?.flinch?.t ?? null];
    };
    frame(H - BEHIND - 2);                                          // both bodies built
    const mark = markOf(H);
    marked.flinch(ID, CLIP, mark, 0);
    marked.flinch(OTHER, CLIP, mark, 0);
    let subjectSeen = 0, otherSeen = 0;
    for (let shown = H - BEHIND; shown <= mark + LEAD + 20; shown++) {
      const [s, o] = frame(shown);
      if (shown <= mark) expect(s, `subject, shown ${shown}: not yet`).toBeNull();
      else { expect(s! * TICK_HZ, `subject, shown ${shown}: today's tick`).toBeCloseTo(shown - mark + ORIGIN, 9); subjectSeen++; }
      if (shown - LEAD <= mark) expect(o, `other, shown ${shown} (drawn ${shown - LEAD}): not yet`).toBeNull();
      else { expect(o! * TICK_HZ, `other, shown ${shown}: the late tick`).toBeCloseTo(shown - LEAD - mark + ORIGIN, 9); otherSeen++; }
      if (s !== null && o !== null) expect((s - o) * TICK_HZ, `shown ${shown}: apart by the lead`).toBeCloseTo(LEAD, 9);
    }
    expect(subjectSeen, 'the subject drawn flinching').toBeGreaterThan(LEAD);
    expect(otherSeen, 'the other drawn flinching').toBeGreaterThan(0);
  });
});
