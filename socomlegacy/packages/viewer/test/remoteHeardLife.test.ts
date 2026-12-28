// test/remoteHeardLife.test.ts -- LATER 1883 HIT-POSE-FLINCH fold 2 (the design read `pilot/kill/DESIGN-1883-page-clock.md`
// sections B and C; Codex delta 2 and Fable delta N1; a BROWSER ADAPTATION -- the page's interpolation delay has no
// original, and nothing here changes what the room does).
//
// B, the life boundary. An event on another body heard under a mark (`RemotePlayers.flinch`, `died`, `reload`,
// `pushMotion`) waits for the drawn tick past the mark (`NetClient.shownTick`). Fold 1 told a life apart by the mark
// alone at a drawn spawn (`dropHeard`: kept iff `mark >= drawn`), but a drawn body's spawn count comes from the NEWER
// snapshot (`NetClient.spawnsAt(id, newer.tick)`), so (1) an old-life flinch and the spawn heard under the same mark, a
// frame at drawn exactly that mark with the spawn counted, kept the flinch and released it onto the NEW body, and (2) a
// new-life flinch heard under a mark below the drawn tick of the spawn's first frame was discarded by its own spawn. The
// fix: each event's LIFE is the seat's `spawn` events heard before it in the reliable stream (`NetClient.spawnCount`,
// the counter that gives a drawn body its `spawns`); at the head of the queue an event of an older life is dropped, one
// of a newer life waits, one of the drawn life is released once the drawn tick passes its mark.
//
// C, the door push: queued under its mark and life in the same queue (fold 1 pushed it at its arrival while the flinch
// waited, so a flinch heard before the push overwrote it -- an order inversion, Fable delta N1), its phase derived from
// its own origin as the flinch's, the flinch it covers frozen at the push's origin.
//
// The real `RemotePlayers` runs (and, last, a real `NetClient` fed the room's order); the body's view and `Play` are
// stand-ins. Unit-test evidence only.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Group, PerspectiveCamera, Scene } from 'three';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { RemotePlayers } from '../src/remotePlayers';
import { pushOver, stepFlinch } from '../src/remotePoseRules';
import { snapshotOf } from '../src/net/body';
import { NetClient, type NetWalk, type WebSocketLike } from '../src/net/client';
import { encodeSnapshot } from '../src/net/codec';
import type { PlayClips } from '../src/play';
import type { LoadedMap } from '../src/loadMap';
import { BodyFlag, TICK_HZ, type BodyState, type ServerEvent } from '../src/net/protocol';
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

afterEach(() => { vi.restoreAllMocks(); });

const ID = 7;
const state = (alive = true, spawns?: number): BodyState & { spawns?: number } => ({
  id: ID, feet: [0, 0, 0], yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0,
  flags: alive ? BodyFlag.Alive : 0, stance: 0, landing: 0, jumps: 0,
  ground: 0, groundForward: 0, groundRight: 0, groundCls: -1, stickSnaps: 0,
  action: 0, actionSerial: 0, actionT: 0, actionSeconds: -1,
  overlay: 0, overlayT: 0, overlaySeconds: 0, turnRate: 0,
  trav: 0, travFrame: 0, travRootY: Number.NaN, travBlend: 0, travBlendWeight: 0, peek: 0, weapon: 255, slot: 0,
  ...(spawns !== undefined ? { spawns } : {}),
});

const CLIP = 'seal_flinch_larm', DOOR = 'seal_open_door';
const row = (playback: number) => ({ looped: false, playback, maxVelocity: -1, blendTime: null, transitionA: null, transitionB: null, noInterrupt: null, callbacks: [] });
const CLIPS: PlayClips = {
  clips: [
    { name: CLIP, version: 5, duration: 25 / 30, frameCount: 25, rate: 30, unknown10: -1, unknown14: 1, parts: [] },
    { name: DOOR, version: 5, duration: 15 / 30, frameCount: 15, rate: 30, unknown10: -1, unknown14: 1, parts: [] },
  ],
  table: [[CLIP, row(0.8)], [DOOR, row(0.5)]],
} as unknown as PlayClips;
/** `FLINCH_DRAWN_ORIGIN_ADAPTATION`, in ticks. */
const ORIGIN = 0.5;

type Slot = { flinch: { clip: string; t: number; pushed?: true; start?: number } | null; under: { clip: string; t: number } | null };
type Marked = {
  flinch(id: number, clip: string, mark?: number | null, life?: number): void;
  died(id: number, clip: string | null, mark?: number | null, life?: number): void;
  pushMotion(id: number, clip: string, mark?: number | null, life?: number): void;
  frame(dt: number, bodies: readonly BodyState[], camera: PerspectiveCamera, real?: number, drawnTick?: number | null): void;
};

/** A `RemotePlayers` with seat `ID`'s copy drawn (first at drawn 93, spawns 0) unless `built` is false. */
function rig(built = true) {
  const remote = new RemotePlayers(new Scene()), camera = new PerspectiveCamera();
  remote.setMap({ body: {} } as LoadedMap, DEFAULT_LIGHTING, null);
  remote.setClips(CLIPS);
  const marked = remote as unknown as Marked;
  const r = (): Slot | undefined => (remote as unknown as { remotes: Map<number, Slot> }).remotes.get(ID);
  /** One frame at drawn tick `at`, the body drawn with `spawns`; the copy's flinch slot after it. */
  const frame = (at: number, spawns: number, alive = true): Slot['flinch'] => {
    marked.frame(1 / TICK_HZ, [state(alive, spawns)], camera, 1 / TICK_HZ, at);
    return r()?.flinch ?? null;
  };
  if (built) frame(93, 0);
  return { remote, marked, frame, r };
}

describe('LATER 1883 fold 2 (B): the life of a heard event is the spawns heard before it, not its mark', () => {
  it('D4 direction 1: an old-life flinch and the spawn heard under one mark -- at drawn exactly the mark with the spawn counted, and every frame after, no flinch on the new body', () => {
    const { marked, frame } = rig();
    marked.flinch(ID, CLIP, 100, 0);                               // life 0
    // the spawn heard next (the seat's spawns now 1); a frame at drawn exactly 100 bracketed by 100 and 102 counts it
    expect(frame(99.5, 0), 'the old body, the mark not passed').toBeNull();
    for (const at of [100, 100.5, 101, 102, 104, 110]) expect(frame(at, 1), `drawn ${at}: the new body`).toBeNull();
  });

  it('D4 direction 1, the spawn first drawn at 100.3: the old-life flinch dropped', () => {
    const { marked, frame } = rig();
    marked.flinch(ID, CLIP, 100, 0);
    for (const at of [100.3, 101, 103]) expect(frame(at, 1), `drawn ${at}`).toBeNull();
  });

  it('D5 direction 2: the spawn heard, then a new-life flinch under mark 100 -- nothing on the old body at 99.5; at 100.3 the spawn drawn AND the flinch released, 0.8 tick in', () => {
    const { marked, frame } = rig();
    marked.flinch(ID, CLIP, 100, 1);                               // life 1: heard after the seat's first spawn
    expect(frame(99.5, 0), 'the old body: its life is not the event\'s').toBeNull();
    const f = frame(100.3, 1);
    expect(f, 'the new body flinches').not.toBeNull();
    expect(f!.t * TICK_HZ).toBeCloseTo(100.3 - 100 + ORIGIN, 9);
  });

  it('D5 direction 2, the hitch variant: the spawn first drawn at 104, the new-life flinch marked 100 released there, 4.5 ticks in', () => {
    const { marked, frame } = rig();
    marked.flinch(ID, CLIP, 100, 1);
    expect(frame(99.5, 0)).toBeNull();
    expect(frame(104, 1)!.t * TICK_HZ).toBeCloseTo(4 + ORIGIN, 9);
  });

  it('D5: an event of a newer life never plays on the old body, however far the drawn tick runs past its mark', () => {
    const { marked, frame } = rig();
    marked.flinch(ID, CLIP, 100, 1);
    for (const at of [100.5, 101, 105]) expect(frame(at, 0), `drawn ${at}, the old body`).toBeNull();
    expect(frame(106, 1), 'its body drawn: released').not.toBeNull();
  });

  it('D6 kill then respawn: flinch and death (life 0), the spawn, a flinch (life 1) -- each on its own body', () => {
    const { marked, frame } = rig();
    marked.flinch(ID, CLIP, 100, 0);
    marked.died(ID, 'death_stand_chest01', 104, 0);
    marked.flinch(ID, CLIP, 120, 1);                               // heard after the respawn's spawn
    expect(frame(101, 0)!.clip, 'the first life flinches').toBe(CLIP);
    expect(frame(104, 0), 'still flinching up to the drawn death').not.toBeNull();
    expect(frame(105, 0, false), 'the drawn death').toBeNull();
    expect(frame(118, 0, false)).toBeNull();
    expect(frame(119, 1), 'the new body, its flinch not yet').toBeNull();
    expect(frame(121, 1)!.t * TICK_HZ, 'the second life\'s flinch on the new body').toBeCloseTo(121 - 120 + ORIGIN, 9);
  });

  it('D6: a copy first seen with stale events queued drops them (the body drawn past their life)', () => {
    const { marked, frame } = rig(false);
    marked.flinch(ID, CLIP, 100, 0);
    marked.died(ID, 'death_stand_chest01', 104, 0);
    for (const at of [101, 102, 106]) expect(frame(at, 1), `drawn ${at}: first seen alive, its seat spawned since`).toBeNull();
  });
});

describe('LATER 1883 fold 2 (C, Fable delta N1): the door push queued under its mark and life, in order with the flinch', () => {
  it('D8: flinch (mark 100) then push (mark 102), both heard before drawn 100 -- the push covers it, the flinch under it at 2 ticks, handed back and run on', () => {
    const { marked, frame, r } = rig();
    marked.flinch(ID, CLIP, 100, 0);
    marked.pushMotion(ID, DOOR, 102, 0);
    expect(frame(100, 0), 'neither yet').toBeNull();
    expect(frame(101, 0)).toMatchObject({ clip: CLIP });
    const push = frame(103, 0)!;
    expect(push).toMatchObject({ clip: DOOR, pushed: true });
    expect(push.t * TICK_HZ, "the push's phase derived from its own origin").toBeCloseTo(103 - 102 + ORIGIN, 9);
    expect(r()!.under!.clip).toBe(CLIP);
    expect(r()!.under!.t * TICK_HZ, 'frozen at the push\'s origin: (101.5 - 99.5) ticks').toBeCloseTo(2, 9);
    let at = 103, back: Slot['flinch'] = push;
    while (back?.pushed && at < 200) back = frame(++at, 0);
    expect(back, 'handed back').toMatchObject({ clip: CLIP });
    expect(back!.pushed).toBeUndefined();
    expect(back!.t * TICK_HZ, 'handed back at its frozen time').toBeCloseTo(2, 9);
    expect(frame(at + 1, 0)!.t * TICK_HZ, 'run on by the drawn clock').toBeCloseTo(3, 9);
    expect(frame(at + 1, 0)!.t * TICK_HZ, 'and held with it').toBeCloseTo(3, 9);
  });

  it('D8: push (mark 100) then flinch (mark 102) -- the flinch replaces the push and drops nothing under it', () => {
    const { marked, frame, r } = rig();
    marked.pushMotion(ID, DOOR, 100, 0);
    marked.flinch(ID, CLIP, 102, 0);
    expect(frame(100, 0)).toBeNull();
    expect(frame(101, 0)).toMatchObject({ clip: DOOR, pushed: true });
    const f = frame(103, 0)!;
    expect(f.clip).toBe(CLIP);
    expect(f.pushed).toBeUndefined();
    expect(r()!.under ?? null).toBeNull();
  });

  it('D8: a push with no mark starts at once, as before', () => {
    const { marked, r } = rig();
    marked.pushMotion(ID, DOOR);
    expect(r()!.flinch).toMatchObject({ clip: DOOR, t: 0, pushed: true });
  });

  it('a push of an older life is dropped at the drawn spawn', () => {
    const { marked, frame } = rig();
    marked.pushMotion(ID, DOOR, 100, 0);
    for (const at of [100, 101, 103]) expect(frame(at, 1), `drawn ${at}`).toBeNull();
  });
});

describe("LATER 1883 fold 2, the design note's review (pilot/kill/review-1883-design-note.md): B3, B1, C, A5; F1", () => {
  it('B3: a dead-to-alive body with no spawn counted (the `spawned` branch on `REMOTE_RESPAWN_REBUILD_READING`) drops what was marked under the drawn tick, as fold 1 did -- the life rule cannot tell that life apart', () => {
    const { marked, frame } = rig();
    marked.flinch(ID, CLIP, 100, 0);                               // heard for the life drawn dead next
    expect(frame(99, 0, false), 'drawn dead').toBeNull();
    for (const at of [100.5, 101, 104]) expect(frame(at, 0), `drawn ${at}: alive again, spawns unchanged`).toBeNull();
  });

  it('B3: and keeps what was marked at or past the drawn tick (heard for the life drawn alive)', () => {
    const { marked, frame } = rig();
    marked.flinch(ID, CLIP, 102, 0);
    expect(frame(99, 0, false)).toBeNull();
    expect(frame(100.5, 0), 'alive again, the mark not passed').toBeNull();
    expect(frame(103, 0)!.t * TICK_HZ).toBeCloseTo(103 - 102 + ORIGIN, 9);
  });

  it("B1: a client swap (`netPage.ts` `reopen`: `remote.clear()` before the new client opens) leaves no queued event, so no stale-high life blocks the new client's queue", () => {
    const { remote, marked, frame } = rig();
    marked.flinch(ID, CLIP, 100, 3);                               // the old client's count: three spawns heard
    remote.clear();
    expect((remote as unknown as { heardQueue: Map<number, unknown> }).heardQueue.size, 'nothing queued').toBe(0);
    frame(93, 0);                                                  // the new client: the seat's spawns counted from 0
    marked.flinch(ID, CLIP, 100, 0);
    expect(frame(101, 0)!.t * TICK_HZ, "the new client's flinch released").toBeCloseTo(1 + ORIGIN, 9);
    const page = readFileSync(resolve(import.meta.dirname, '../src/netPage.ts'), 'utf8');
    expect(page, '`reopen` clears the copies before the new client').toMatch(/private reopen\(\): void \{[\s\S]{0,400}?this\.deps\.remote\.clear\(\);[\s\S]{0,200}?this\.client = this\.open\(\);/);
  });

  it('C: a push across a spawn -- push (life 0) then flinch (life 1): the push dropped by the prefix rule at the drawn spawn, the flinch released on the new body', () => {
    const { marked, frame, r } = rig();
    marked.pushMotion(ID, DOOR, 100, 0);
    marked.flinch(ID, CLIP, 101, 1);
    expect(frame(100.5, 1), 'the spawn drawn: the old life push gone, the flinch not yet').toBeNull();
    const f = frame(102, 1)!;
    expect(f.clip).toBe(CLIP);
    expect(f.pushed).toBeUndefined();
    expect(r()!.under ?? null).toBeNull();
  });

  it('A5: a flinch handed back from under a door push while the drawn clock is null stays derived, so it does not run on by dt, and re-anchors when the clock returns', () => {
    const slot: Parameters<typeof stepFlinch>[0] = { flinch: { clip: CLIP, t: 0, start: 80 }, under: null, coverLand: null };
    pushOver(slot, DOOR, null, 84);                                // the push 4 ticks after the flinch's origin
    expect(slot.under).toMatchObject({ clip: CLIP });
    expect(slot.under!.t * TICK_HZ).toBeCloseTo(4, 9);
    slot.flinch!.t = 0.2;                                          // the push well past its cut window
    const cut = { ...snapshotOf(state()), cutStick: { forward: 1, right: 0 }, turnRate: 0 };
    stepFlinch(slot, cut as Parameters<typeof stepFlinch>[1], 1 / TICK_HZ, CLIPS, null);
    expect(slot.flinch, 'the push cut, the flinch handed back').toMatchObject({ clip: CLIP });
    const still = { ...snapshotOf(state()), cutStick: { forward: 0, right: 0 }, turnRate: 0 };
    stepFlinch(slot, still as Parameters<typeof stepFlinch>[1], 0.1, CLIPS, null);
    expect(slot.flinch!.t * TICK_HZ, 'held while the clock is null, not run on by dt').toBeCloseTo(4, 9);
    // LATER 1883 finishing fold, F1 (Fable delta and Codex cx-1883-hitflinch3 1): the numeric clock's return re-anchors
    // it (`start = clock - t * TICK_HZ`), so it resumes from its frozen time (LATER 512), not from its pre-cover origin
    stepFlinch(slot, still as Parameters<typeof stepFlinch>[1], 1 / TICK_HZ, CLIPS, 96);
    expect(slot.flinch!.t * TICK_HZ, 'the clock back at 96: on from the frozen 4 ticks, not 96 - 80').toBeCloseTo(4, 9);
    stepFlinch(slot, still as Parameters<typeof stepFlinch>[1], 1 / TICK_HZ, CLIPS, 99);
    expect(slot.flinch!.t * TICK_HZ, 'three drawn ticks on').toBeCloseTo(7, 9);
  });

  it('F1: a flinch handed back from under an UNMARKED push (no origin: run on by dt) resumes from its frozen time on the drawn clock, not from its pre-cover origin', () => {
    const slot: Parameters<typeof stepFlinch>[0] = { flinch: { clip: CLIP, t: 0, start: 80 }, under: null, coverLand: null };
    const still = { ...snapshotOf(state()), cutStick: { forward: 0, right: 0 }, turnRate: 0 };
    stepFlinch(slot, still as Parameters<typeof stepFlinch>[1], 1 / TICK_HZ, CLIPS, 84);
    expect(slot.flinch!.t * TICK_HZ).toBeCloseTo(4, 9);
    pushOver(slot, DOOR, null);                                    // no mark: the push has no origin
    expect(slot.under!.t * TICK_HZ, 'frozen at 4 ticks').toBeCloseTo(4, 9);
    slot.flinch!.t = 0.2;                                          // the push well past its cut window
    const cut = { ...snapshotOf(state()), cutStick: { forward: 1, right: 0 }, turnRate: 0 };
    stepFlinch(slot, cut as Parameters<typeof stepFlinch>[1], 1 / TICK_HZ, CLIPS, 90);
    expect(slot.flinch, 'the push cut, the flinch handed back').toMatchObject({ clip: CLIP });
    expect(slot.flinch!.pushed).toBeUndefined();
    expect(slot.flinch!.t * TICK_HZ, 'handed back at its frozen time').toBeCloseTo(4, 9);
    stepFlinch(slot, still as Parameters<typeof stepFlinch>[1], 1 / TICK_HZ, CLIPS, 91);
    expect(slot.flinch!.t * TICK_HZ, 'one drawn tick on, not 91 - 80').toBeCloseTo(5, 9);
  });
});

// ---- D9: one test joining a real NetClient to RemotePlayers (Fable delta N6) ----

const IDLE: NetWalk = { setNetTap: () => undefined, respawn: () => true, nudge: () => undefined, setLocked: () => undefined, setDead: () => undefined };
const SNAP_MS = 1000 / 30;

/** A client on a socket the test drives (`netClientShownTick.test.ts`' rig), its clock stubbed; seat `ID` alive in each snapshot. */
function client() {
  const clock = { now: 1_000_000 };
  vi.spyOn(performance, 'now').mockImplementation(() => clock.now);
  const socket: WebSocketLike = {
    binaryType: 'blob', readyState: 1, send: () => undefined, close: () => undefined,
    onopen: null, onclose: null, onmessage: null, onerror: null,
  };
  const c = new NetClient({ url: 'mem', map: 'SYN', name: 'A', socket: () => socket, watch: true }, IDLE);
  socket.onopen?.({});
  socket.onmessage?.({ data: JSON.stringify({ type: 'welcome', id: 3, version: 11, map: 'SYN', tick: 0, role: 'spectator', team: null, queue: 0, epoch: 0, env: { revision: 0, epoch: 0, states: [] } } as unknown as ServerEvent) });
  return {
    c, clock,
    snap: (tick: number): void => { socket.onmessage?.({ data: encodeSnapshot({ tick, own: null, bodies: [state()] }) }); },
    spawn: (): void => { socket.onmessage?.({ data: JSON.stringify({ type: 'spawn', id: ID, at: [0, 0, 0], yaw: 0 }) }); },
  };
}

describe("LATER 1883 fold 2 (D9): a real NetClient's mark, life and drawn spawns are one counter", () => {
  /**
   * The room's order (`room.ts`: a tick's events before its snapshot): snapshots every 2 ticks from 90; `events(tick)`
   * runs after snapshot `tick` arrives. Frames every 1/60 s, 5 ms off the arrivals, each drawing `c.bodies()` at
   * `c.shownTick()` -- `netPage.ts`' `frame` -- and the page's `flinch` call as `netPage.ts` makes it (`heardMark`: the
   * newest snapshot tick in hand and the seat's spawns heard). Returns each frame's drawn tick, the body's spawns and its flinch.
   */
  function run(events: (tick: number, j: ReturnType<typeof client>, remote: Marked) => void) {
    const j = client(), { c, clock } = j;
    const rp = new RemotePlayers(new Scene()), camera = new PerspectiveCamera();
    rp.setMap({ body: {} } as LoadedMap, DEFAULT_LIGHTING, null);
    rp.setClips(CLIPS);
    const marked = rp as unknown as Marked;
    const slot = (): Slot['flinch'] => (rp as unknown as { remotes: Map<number, Slot> }).remotes.get(ID)?.flinch ?? null;
    const frames: { drawn: number; spawns: number | undefined; flinch: Slot['flinch'] }[] = [];
    const t0 = clock.now;
    let next = 90;
    for (let ms = 0; ms <= 900; ms += 1000 / 60) {
      while (next <= 120 && t0 + ((next - 90) / 2) * SNAP_MS <= t0 + ms + 5) {
        clock.now = t0 + ((next - 90) / 2) * SNAP_MS;
        j.snap(next);
        events(next, j, marked);
        next += 2;
      }
      clock.now = t0 + ms + 5;
      const drawn = c.shownTick();
      const bodies = c.bodies();
      marked.frame(1 / 60, bodies, camera, 1 / 60, drawn);
      const f = slot();
      frames.push({ drawn: drawn ?? Number.NaN, spawns: (bodies.find((b) => b.id === ID) as { spawns?: number } | undefined)?.spawns, flinch: f ? { ...f } : null });
    }
    return { frames, c };
  }
  /** `netPage.ts` `heardMark(id)`'s arguments, read off the client as the page reads them. */
  const heard = (c: NetClient): [number, number] => [c.heardTick()!, (c as unknown as { spawnCount(id: number): number }).spawnCount(ID)];

  it('direction 2: the spawn (judged at 101) and a new-life flinch (judged at 101) heard under 100 -- the frame that first draws the new body, past 100, draws the flinch', () => {
    const { frames } = run((tick, j, remote) => {
      if (tick === 100) { j.spawn(); remote.flinch(ID, CLIP, ...heard(j.c)); }
    });
    const report = frames.map((f) => `${f.drawn.toFixed(3)} s${f.spawns} ${f.flinch ? (f.flinch.t * TICK_HZ).toFixed(3) : '-'}`).join('\n');
    expect(frames.some((f) => f.spawns === 0), report).toBe(true);
    for (const f of frames) if (f.spawns === 0) expect(f.flinch, `the old body never flinches: ${report}`).toBeNull();
    const first = frames.find((f) => f.spawns === 1 && f.drawn > 100);
    expect(first, report).toBeDefined();
    expect(first!.flinch, `the new body's first frame past the mark flinches: ${report}`).not.toBeNull();
    expect(first!.flinch!.t * TICK_HZ, report).toBeCloseTo(first!.drawn - 100 + ORIGIN, 9);
  });

  it('direction 1: an old-life flinch (judged at 101) and the spawn (judged at 101) heard under 100 -- never drawn on either body past the mark', () => {
    const { frames, c } = run((tick, j, remote) => {
      if (tick === 100) { remote.flinch(ID, CLIP, ...heard(j.c)); j.spawn(); }
    });
    const report = frames.map((f) => `${f.drawn.toFixed(3)} s${f.spawns} ${f.flinch ? (f.flinch.t * TICK_HZ).toFixed(3) : '-'}`).join('\n');
    expect(frames.some((f) => f.spawns === 1), report).toBe(true);
    expect((c as unknown as { spawnCount(id: number): number }).spawnCount(ID), 'one spawn heard').toBe(1);
    for (const f of frames) expect(f.flinch, report).toBeNull();
  });
});
