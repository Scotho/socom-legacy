// @vitest-environment jsdom
// test/povFidelity.test.ts -- LATER 1709 SPECTATE-POV-FIDELITY (product track: the player's view is a browser adaptation
// with no original, research 402 s1; the two `shot` fields are our own wire, approved by the owner 2026-11-28 through the
// controller). The watcher's Player's View draws the other bodies DELAYED by the watched player's lead -- the room tick
// of the snapshot that carried his round less the tick the room judged it at (`shot.viewTick`) -- and sets his reticle's
// size from the round's `cone`; a shot with neither (an older room, an older .s2r) draws exactly as before. Unit and DOM
// tests; nothing here claims a value of the original.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera } from 'three';
import { HELD_RIFLE, HELD_SIDEARM, type WeaponStanceName } from '@s2u/scene';
import { decodeRecords, encodeRecord, type ReplayPlayer, type ReplayRecord } from '../../match/src/replay/format';
import { noInput, type Input } from '../src/gamepad';
import { Hud } from '../src/hud';
import { INTERP_DELAY_MS, NetClient, type NetWalk, type WebSocketLike } from '../src/net/client';
import { encodeSnapshot } from '../src/net/codec';
import { Button, REWIND_CEILING_MS_ADAPTATION, TICK_HZ, type BodyState, type Command, type ServerEvent } from '../src/net/protocol';
import { ShotCone, type AimMover } from '../src/net/shotCone';
import { NetPage, type NetPageDeps } from '../src/netPage';
import { POV_LEAD_CAP_TICKS, POV_LEAD_SLEW_ADAPTATION, PovLead, PovLens, povLeadAt } from '../src/povLens';
import type { BodyTicks, RemotePlayers } from '../src/remotePlayers';
import { asNetClient, ReplayClient, type LoadedSegment } from '../src/replay/replayClient';
import type { WalkMode } from '../src/walk';
import { body, header } from './replayFixture';

afterEach(() => { vi.restoreAllMocks(); });

const still = { yaw: 0, pitch: 0, velocity: [0, 0, 0] as [number, number, number], airborne: false, posture: 'stand' as WeaponStanceName, trigger: false, spawns: 0 };

/** A lens run `n` commands at view state `view` with the M4A1 SD, the trigger held from command 5 (a pull). */
function lens(view: number, n = 30): PovLens {
  const l = new PovLens();
  for (let c = 0; c < n; c++) l.tick({ ...still, trigger: c >= 5, view, record: HELD_RIFLE, coneRecord: HELD_RIFLE, mapNight: false, alive: true });
  return l;
}

describe('LATER 1709 (b2): the reticle takes the round\'s `cone` (PovLens.shot)', () => {
  it('first person (state 1): the size after the round is the cone the room sent, not the watcher\'s bloom', () => {
    const own = lens(1), sent = lens(1);
    own.shot();
    sent.shot(23);
    expect(sent.reticle().size).toBe(23);
    expect(own.reticle().size).not.toBe(23);
  });

  it('third person (state 0): the cone halved, as `Accuracy.reticle` halves the size there', () => {
    const l = lens(0);
    l.shot(23);
    expect(l.reticle().size).toBe(11.5);
  });

  it('then it runs on from there: the next command constricts from the sent size, as the lens\'s own does from its bloom', () => {
    const l = lens(1);
    l.shot(40);
    l.tick({ ...still, trigger: true, view: 1, record: HELD_RIFLE, coneRecord: HELD_RIFLE, mapNight: false, alive: true });
    const size = l.reticle().size!;
    expect(size).toBeLessThan(40);
    expect(size).toBeGreaterThan(30);
  });

  it('the fallback: a shot with no cone (an older room) is today\'s bloom, exactly', () => {
    const a = lens(1), b = lens(1);
    a.shot();
    b.shot(undefined);
    expect(b.reticle()).toEqual(a.reticle());
    for (const bad of [Number.NaN, -1, Number.POSITIVE_INFINITY]) {
      const c = lens(1);
      c.shot(bad);
      expect(c.reticle(), `cone ${bad}`).toEqual(a.reticle());
    }
  });

  it('scoped: no size whatever the event says (the room sends none there)', () => {
    const l = lens(5);
    l.shot(23);
    expect(l.reticle().size).toBeNull();
  });

  it('ShotCone.setSize: the cone\'s size set, the rest of its state kept', () => {
    const c = new ShotCone(HELD_RIFLE);
    const before = c.state();
    c.setSize(17);
    expect(c.state()).toEqual({ ...before, size: 17 });
  });

  it('the review\'s F4: the size set is kept on the newest command, so a later round re-run at an older one (the drop path\'s replay) puts it back', () => {
    const mover: AimMover = { feet: [0, 0, 0], velocity: [0, 0, 0], airborne: false, posture: 'stand', moveRoot: null, peek: 0, weapon: 0 };
    const cmd = (seq: number): Command => ({ seq, forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: Button.Trigger, stance: 0, weapon: 0 });
    /** Commands 1..8 the trigger held, a round on 8 (the room's size `set` after it, or none), then a round named at 6. */
    const run = (set: number | null): ShotCone => {
      const c = new ShotCone(HELD_RIFLE);
      for (let i = 1; i <= 8; i++) c.tick(cmd(i), mover, i);
      c.round(8);
      if (set !== null) c.setSize(set);
      c.round(6);                                              // a command run since its own: `round`'s re-run of 6..8
      return c;
    };
    const set = run(37), none = run(null);
    expect(none.state().size, 'the control: the re-run rebuilds the size').not.toBe(37);
    expect(set.state().size, 'the room\'s size put back on command 8, after its round').toBe(37);
    expect(set.state().burst, 'the rest of the kit\'s state the re-run\'s').toBe(none.state().burst);
  });
});

describe('LATER 1709 (b1): the lead (PovLead)', () => {
  it('the cap is the room\'s rewind ceiling in ticks (24); the slew is named', () => {
    expect(POV_LEAD_CAP_TICKS).toBe(Math.ceil((REWIND_CEILING_MS_ADAPTATION / 1000) * TICK_HZ));
    expect(POV_LEAD_CAP_TICKS).toBe(24);
    expect(POV_LEAD_SLEW_ADAPTATION).toBeGreaterThan(0);
  });

  it('the first shot of a subject sets the lead at once: the carrying tick less the judged tick, capped', () => {
    const l = new PovLead();
    l.bind(3);
    expect(l.frame(0.1)).toBe(0);
    l.shot(3, 500, 486);
    expect(l.frame(0)).toBe(14);
    const c = new PovLead();
    c.bind(3);
    c.shot(3, 500, 400);
    expect(c.frame(0)).toBe(24);
    const n = new PovLead();
    n.bind(3);
    n.shot(3, 500, 510);                                      // a judged tick past the carrying one: no lead
    expect(n.frame(0)).toBe(0);
  });

  it('between shots the last lead holds; a later shot\'s lead is reached at the slew, never past it', () => {
    const l = new PovLead();
    l.bind(3);
    l.shot(3, 500, 486);                                      // 14
    for (let i = 0; i < 50; i++) expect(l.frame(0.1)).toBe(14);
    l.shot(3, 600, 580);                                      // 20
    const step = POV_LEAD_SLEW_ADAPTATION * 0.1;
    expect(l.frame(0.1)).toBeCloseTo(14 + step, 9);
    let v = 0;
    for (let i = 0; i < 100; i++) v = l.frame(0.1);
    expect(v).toBe(20);
  });

  it('another subject\'s shot is not his; a new subject starts at none; no viewTick (an older room) moves nothing', () => {
    const l = new PovLead();
    l.bind(3);
    l.shot(5, 500, 480);
    expect(l.frame(0)).toBe(0);
    l.shot(3, 500, 480);
    expect(l.frame(0)).toBe(20);
    l.bind(5);
    expect(l.frame(0)).toBe(0);
    l.shot(5, 600, undefined);
    l.shot(5, null, 590);
    l.shot(5, 600, Number.NaN);
    expect(l.frame(0)).toBe(0);
    l.bind(null);
    l.shot(5, 600, 590);
    expect(l.frame(0)).toBe(0);
  });
});

const IDLE: NetWalk = { setNetTap: () => undefined, respawn: () => true, nudge: () => undefined, setLocked: () => undefined, setDead: () => undefined };

/** `netClientShownTick.test.ts`'s client: an in-memory socket, `performance.now` stubbed to `clock.now`. */
function liveClient(): { c: NetClient; snap(tick: number, x: number): void; clock: { now: number } } {
  const clock = { now: 1_000_000 };
  vi.spyOn(performance, 'now').mockImplementation(() => clock.now);
  const socket: WebSocketLike = { binaryType: 'blob', readyState: 1, send: () => undefined, close: () => undefined, onopen: null, onclose: null, onmessage: null, onerror: null };
  const c = new NetClient({ url: 'mem', map: 'SYN', name: 'A', socket: () => socket, watch: true }, IDLE);
  socket.onopen?.({});
  socket.onmessage?.({ data: JSON.stringify({ type: 'welcome', id: 3, version: 11, map: 'SYN', tick: 0, role: 'spectator', team: null, queue: 0, name: 'Watcher', players: [{ id: 3, name: 'Alpha', team: 'seal' }, { id: 5, name: 'Bravo', team: 'terrorist' }], rules: 'classic', round: 1, rounds: 11, ghost: false, epoch: 0, env: { revision: 0, epoch: 0, states: [] } } as unknown as ServerEvent) });
  const b = (x: number): BodyState => ({ ...body(7, x), flags: 0 });
  return { c, clock, snap: (tick, x) => { socket.onmessage?.({ data: encodeSnapshot({ tick, own: null, bodies: [b(x)] }) }); } };
}

describe('LATER 1709 (b1): the history reaches the lead -- `bodies(now, lead)` on both clients', () => {
  it('NetClient: the bodies at the view tick less the lead; a lead of 0 is today\'s list; 32 snapshots (64 ticks) hold the cap', () => {
    const { c, snap, clock } = liveClient();
    for (let tick = 0; tick <= 120; tick += 2) { snap(tick, tick * 10); clock.now += 1000 / 30; }
    clock.now -= 1000 / 30;
    const view = c.viewTick();
    expect(c.bodies(undefined, 0)).toEqual(c.bodies());
    for (const lead of [6, 13.5, POV_LEAD_CAP_TICKS]) {
      expect(c.bodies(undefined, lead)[0]!.feet[0], `lead ${lead}`).toBeCloseTo((view - lead) * 10, 3);
    }
    expect(view - POV_LEAD_CAP_TICKS, 'inside the kept snapshots').toBeGreaterThan(120 - 64);
    expect((INTERP_DELAY_MS / 1000) * TICK_HZ + POV_LEAD_CAP_TICKS).toBeLessThan(64);
  });
});

const PLAYERS: ReplayPlayer[] = [
  { id: 3, name: 'Alpha', team: 'seal', role: 'player', char: 0 },
  { id: 5, name: 'Bravo', team: 'terrorist', role: 'player', char: 0 },
];
const SHOT_TICK = 150;

/** Alpha (3) walking along x, half a unit a tick; Bravo (5) running along x, 1 unit a tick; a snapshot every 2 ticks to 400; Alpha's round at 150. */
/** A further round in the fixture (the fold's tests): `id`'s round at `tick`, judged at `viewTick` (none: an older room's). */
type ExtraRound = { tick: number; id: number; viewTick?: number };
function segment(shot: Partial<Extract<ServerEvent, { type: 'shot' }>>, more: readonly Partial<Extract<ServerEvent, { type: 'shot' }>>[] = [], extra: readonly ExtraRound[] = []): LoadedSegment {
  const h = header({ protocol: 16 });
  const records: ReplayRecord[] = [{ kind: 'header', header: h }];
  for (let tick = 0; tick <= 400; tick++) {
    if (tick === 0) records.push({ kind: 'players', tick, players: PLAYERS });
    if (tick === SHOT_TICK) {
      // `more`: later rays of the same pull (the same item and muzzle, at the same tick), each over the first's fields.
      for (const ray of [{}, ...more]) {
        records.push({ kind: 'event', tick, event: { type: 'shot', id: 3, weapon: HELD_RIFLE.id, from: [30, 15, -50], to: [tick, 12, -50], normal: [1, 0, 0], material: 13, body: 5, ...shot, ...ray } });
      }
    }
    for (const x of extra.filter((e) => e.tick === tick)) {
      records.push({ kind: 'event', tick, event: { type: 'shot', id: x.id, weapon: HELD_RIFLE.id, from: [30, 15, -50], to: [tick, 12, -50], normal: [1, 0, 0], material: 13, body: x.id === 3 ? 5 : 3, ...(x.viewTick !== undefined ? { viewTick: x.viewTick } : {}) } });
    }
    if (tick % 2 === 0) records.push({ kind: 'snap', tick, bodies: [{ ...body(3, 30), feet: [30 + tick / 2, 0, -50] }, { ...body(5, tick), feet: [tick, 0, -50] }] });
  }
  records.push({ kind: 'end', tick: 400, reason: 'closed' });
  return { header: h, records, truncated: false };
}

/** `netPagePov.test.ts`'s watcher page on a ReplayClient, the bodies `remote.frame` is handed and the round's wire kept. */
async function watch(
  shot: Partial<Extract<ServerEvent, { type: 'shot' }>>, pov: boolean,
  o: { more?: readonly Partial<Extract<ServerEvent, { type: 'shot' }>>[]; deps?: Partial<NetPageDeps>; extra?: readonly ExtraRound[] } = {},
) {
  let now = 0;
  const replay = new ReplayClient(Promise.resolve(segment(shot, o.more, o.extra)), { name: 'Watcher', map: 'MP2', now: () => now });
  const drawn: { bodies: BodyState[]; at: number; tick: number | null | undefined; subject?: { id: number; drawnTick: number | null | undefined } }[] = [];
  const shade: { ticks: BodyTicks | null } = { ticks: null };
  const effects: unknown[][] = [];
  const hud = new Hud();
  hud.postMessage = (() => undefined) as typeof hud.postMessage;
  const walk = {
    setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined, setTrigger: () => undefined,
    setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true, mode: () => 'fly', setFlinchPose: () => undefined,
  } as unknown as WalkMode;
  const remote = {
    setTeam: () => undefined, setType: () => undefined, setKit: () => undefined, forget: () => undefined, died: () => undefined,
    clear: () => undefined, bodies: () => [], flinch: () => undefined, setEscortee: () => undefined, setOpacity: () => undefined,
    setBodyTicks: (t: BodyTicks | null) => { shade.ticks = t; },
    frame: (_dt: number, bodies: readonly BodyState[], _c: unknown, _r: unknown, tick?: number | null, subject?: { id: number; drawnTick: number | null | undefined }) => {
      drawn.push({ bodies: bodies.map((b) => ({ ...b })), at: now, tick, ...(subject ? { subject } : {}) });
    },
  } as unknown as RemotePlayers;
  const deps: NetPageDeps = {
    walk, remote, hud, clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined,
    respawned: () => undefined, newRound: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM],
    roundEffects: (...a: unknown[]) => { effects.push(a); },
    client: () => asNetClient(replay),
    ...(pov ? { spectatePov: () => true, spectatePovWarm: () => undefined } : {}),
    ...o.deps,
  } as NetPageDeps;
  const net = new NetPage(deps, 'replay:', 'MP2', 'Watcher', undefined, true, 'classic');
  await replay.ready;
  const camera = new PerspectiveCamera();
  camera.far = 1000;
  camera.updateMatrixWorld();
  const frame = (dt: number): void => { now += dt * 1000; replay.advance(); net.frame(dt, camera, false); };
  const pad = (held: Partial<Input> = {}): void => { net.spectatorPad({ ...noInput(), ...held }); };
  const step = (held: Partial<Input> = {}, dt = 0.1): void => { frame(dt); pad(held); };
  pad();
  step();
  pad({ leanRight: true }); pad();                              // Right: follow 3
  step();
  expect([net.spectator.mode, net.spectator.target]).toEqual(['follow', 3]);
  if (pov) {
    net.spectator.setPov(true);
    step({}, 0.05);
    expect(net.spectator.povShown).toBe(true);
  }
  return { replay, net, drawn, effects, step, shade, now: () => now };
}

/** Bravo's x in each frame drawn from `from` on, against the replay tick then. */
const bravo = (d: { bodies: BodyState[] }): number => d.bodies.find((b) => b.id === 5)!.feet[0];

describe('LATER 1709 (b1): the Player\'s View draws the others at the watched player\'s lead', () => {
  it('keeps a recorded camera adjustment at Out out of the final picture until Resume', async () => {
    const r = await watch({ viewTick: SHOT_TICK - 10 }, true);
    try {
      r.replay.beginPlayback({ start: SHOT_TICK - 5, end: SHOT_TICK, once: true });
      r.step({}, 0.25);
      expect(r.replay.serverTick()).toBe(SHOT_TICK);
      expect(r.net.spectator.povShown).toBe(true);
      expect(bravo(r.drawn.at(-1)!)).toBe(SHOT_TICK - 2); // final included snapshot
      r.replay.play();
      r.step({}, 0.05);
      expect(bravo(r.drawn.at(-1)!)).toBeCloseTo(r.replay.serverTick() - 10, 6);
    } finally { r.net.close(); }
  });

  it('after his round judged 10 ticks back, every frame in the view draws Bravo 10 ticks behind the replay\'s tick', async () => {
    const r = await watch({ viewTick: SHOT_TICK - 10, cone: 20 }, true);
    while (r.replay.serverTick() < SHOT_TICK + 1) r.step({}, 0.05);
    r.drawn.length = 0;
    for (let i = 0; i < 10; i++) r.step({}, 0.05);
    for (const d of r.drawn) expect(bravo(d)).toBeCloseTo(r.replay.serverTick(d.at) - 10, 6);
    r.net.close();
  });

  it('BODY-SHADE: the tick each body is shaded at is the one it is drawn at -- a replay\'s own, Bravo\'s 10 behind, Alpha\'s not', async () => {
    const r = await watch({ viewTick: SHOT_TICK - 10, cone: 20 }, true);
    while (r.replay.serverTick() < SHOT_TICK + 1) r.step({}, 0.05);
    for (let i = 0; i < 5; i++) {
      r.step({}, 0.05);
      const d = r.drawn.at(-1)!, at = r.replay.serverTick(d.at), ticks = r.shade.ticks!;
      expect(d.tick ?? null, 'the events\' clock stays inert in a replay').toBeNull();
      expect(ticks.tickOf(3)).toBeCloseTo(at, 6);
      expect(ticks.tickOf(5)).toBeCloseTo(at - 10, 6);
      expect(ticks.placeAt(5, ticks.tickOf(5)!)![0]).toBeCloseTo(bravo(d), 6);
      expect(ticks.placeAt(5, 100)![0]).toBeCloseTo(100, 6);
    }
    r.net.close();
  });

  it('Alpha himself, the watched body, is not delayed (his own clock draws him)', async () => {
    const r = await watch({ viewTick: SHOT_TICK - 10 }, true);
    while (r.replay.serverTick() < SHOT_TICK + 1) r.step({}, 0.05);
    r.drawn.length = 0;
    r.step({}, 0.05);
    const d = r.drawn[0]!;
    expect(d.bodies.find((b) => b.id === 3)).toEqual(r.replay.bodies(d.at).find((b) => b.id === 3));
    expect(bravo(d)).toBeCloseTo(r.replay.serverTick(d.at) - 10, 6);
    r.net.close();
  });

  it('not in the view (the follow camera): today\'s bodies, the lead kept for when it is entered', async () => {
    const r = await watch({ viewTick: SHOT_TICK - 10 }, false);
    while (r.replay.serverTick() < SHOT_TICK + 1) r.step({}, 0.05);
    r.drawn.length = 0;
    for (let i = 0; i < 5; i++) r.step({}, 0.05);
    for (const d of r.drawn) expect(d.bodies).toEqual(r.replay.bodies(d.at));
    r.net.close();
  });

  it('the controller\'s case 1 -- an older room\'s shot (no viewTick, no cone): the view draws exactly as today, the round handed on as before', async () => {
    const r = await watch({}, true);
    while (r.replay.serverTick() < SHOT_TICK + 1) r.step({}, 0.05);
    r.drawn.length = 0;
    for (let i = 0; i < 5; i++) r.step({}, 0.05);
    for (const d of r.drawn) expect(d.bodies).toEqual(r.replay.bodies(d.at));
    expect(r.effects).toHaveLength(1);
    expect(r.effects[0]).toHaveLength(2);                       // (round, id): no wire argument
    r.net.close();
  });

  it('a shot with the fields hands the round\'s cone on with its effects', async () => {
    const r = await watch({ viewTick: SHOT_TICK - 10, cone: 20 }, true);
    while (r.replay.serverTick() < SHOT_TICK + 1) r.step({}, 0.05);
    expect(r.effects).toHaveLength(1);
    expect(r.effects[0]![1]).toBe(3);
    expect(r.effects[0]![2]).toEqual({ cone: 20 });
    r.net.close();
  });

  it('the review\'s F2: a shotgun pull of three rays hands its LAST ray\'s cone, with the first ray\'s effects alone', async () => {
    const SHOTGUN = { ...HELD_RIFLE, pellets: 3 };
    const impacts: unknown[] = [];
    const r = await watch({ viewTick: SHOT_TICK - 10, cone: 20 }, true, {
      more: [{ cone: 24 }, { cone: 28 }],
      deps: { recordOf: (id: number) => (id === HELD_RIFLE.id ? SHOTGUN : null), roundImpact: (e: unknown) => { impacts.push(e); } },
    });
    while (r.replay.serverTick() < SHOT_TICK + 1) r.step({}, 0.05);
    expect(r.effects, 'one whole round a pull').toHaveLength(1);
    expect(r.effects[0]![2]).toEqual({ cone: 28 });
    expect(impacts, 'the later rays: their impacts alone').toHaveLength(2);
    r.net.close();
  });

  it('the review\'s F1 on a replay: in the view the frame names the subject (Alpha); the replay names no drawn tick, so both stay none', async () => {
    const r = await watch({ viewTick: SHOT_TICK - 10 }, true);
    while (r.replay.serverTick() < SHOT_TICK + 1) r.step({}, 0.05);
    r.drawn.length = 0;
    for (let i = 0; i < 5; i++) r.step({}, 0.05);
    expect(r.drawn.length).toBeGreaterThan(0);
    for (const d of r.drawn) {
      expect(d.subject?.id).toBe(3);
      expect(d.subject!.drawnTick, 'null stays null (`povDrawnTick`)').toBe(d.tick);
    }
    const out = await watch({ viewTick: SHOT_TICK - 10 }, false);  // the follow camera: no lead, no subject
    while (out.replay.serverTick() < SHOT_TICK + 1) out.step({}, 0.05);
    out.drawn.length = 0;
    out.step({}, 0.05);
    expect(out.drawn[0]!).not.toHaveProperty('subject');
    r.net.close(); out.net.close();
  });
});

describe('LATER 1709 (c): the .s2r carries the fields forward; an older one replays as before', () => {
  const bytes = (rs: readonly ReplayRecord[]): Uint8Array => {
    const parts = rs.map((x) => encodeRecord(x));
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  };
  it('a recorded shot\'s `viewTick` and `cone` round-trip in the event record (the event is the wire\'s JSON, whole)', () => {
    const shot: ReplayRecord = { kind: 'event', tick: 812, event: { type: 'shot', id: 1, weapon: 54, from: [0, 1, 2], to: [3, 4, 5], normal: null, material: null, viewTick: 800, cone: 27 } };
    const out = decodeRecords(bytes([{ kind: 'header', header: header() }, shot]));
    expect(out.records[1]).toEqual(shot);
  });

  it('the controller\'s case 2 -- an older recording\'s shot (neither field) decodes as it was and the view draws as today', async () => {
    const old: ReplayRecord = { kind: 'event', tick: 812, event: { type: 'shot', id: 1, weapon: 54, from: [0, 1, 2], to: [3, 4, 5], normal: null, material: null } };
    const out = decodeRecords(bytes([{ kind: 'header', header: header() }, old]));
    expect(out.records[1]).toEqual(old);
    expect((out.records[1] as Extract<ReplayRecord, { kind: 'event' }>).event).not.toHaveProperty('viewTick');
    const r = await watch({}, true);
    for (let i = 0; i < 80; i++) r.step({}, 0.05);
    expect(r.replay.serverTick()).toBeGreaterThan(SHOT_TICK + 20);
    for (const d of r.drawn) expect(d.bodies).toEqual(r.replay.bodies(d.at));
    r.net.close();
  });
});

/**
 * The review's F5: a watcher's NetPage on a LIVE NetClient (`liveClient`'s in-memory socket, `performance.now` stubbed):
 * Alpha (3) still, Bravo (5) at x = 10 x tick, a snapshot every 2 ticks; Alpha's round judged `back` ticks before the
 * newest snapshot in hand when it came (`heardTick`). The bodies and the two drawn ticks `remote.frame` is handed are kept.
 */
async function livePage(back: number) {
  const clock = { now: 1_000_000 };
  vi.spyOn(performance, 'now').mockImplementation(() => clock.now);
  const socket: WebSocketLike = { binaryType: 'blob', readyState: 1, send: () => undefined, close: () => undefined, onopen: null, onclose: null, onmessage: null, onerror: null };
  let client: NetClient | null = null;
  const drawn: { bodies: BodyState[]; tick: number | null | undefined; subject?: { id: number; drawnTick: number | null | undefined }; shown: number | null }[] = [];
  const hud = new Hud();
  hud.postMessage = (() => undefined) as typeof hud.postMessage;
  const walk = {
    setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined, setTrigger: () => undefined, setDead: () => undefined,
    setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true, mode: () => 'fly', setFlinchPose: () => undefined,
  } as unknown as WalkMode;
  const remote = {
    setTeam: () => undefined, setType: () => undefined, setKit: () => undefined, forget: () => undefined, died: () => undefined,
    clear: () => undefined, bodies: () => [], flinch: () => undefined, setEscortee: () => undefined, setOpacity: () => undefined,
    frame: (_dt: number, bodies: readonly BodyState[], _c: unknown, _r: unknown, tick?: number | null, subject?: { id: number; drawnTick: number | null | undefined }) => {
      drawn.push({ bodies: bodies.map((b) => ({ ...b })), tick, ...(subject ? { subject } : {}), shown: client!.shownTick() });
    },
  } as unknown as RemotePlayers;
  const deps: NetPageDeps = {
    walk, remote, hud, clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined,
    respawned: () => undefined, newRound: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM], roundEffects: () => undefined,
    client: (opts, w) => (client = new NetClient({ ...opts, socket: () => socket }, w)),
    spectatePov: () => true, spectatePovWarm: () => undefined,
  } as NetPageDeps;
  const net = new NetPage(deps, 'mem', 'SYN', 'Watcher', undefined, true, 'classic');
  socket.onopen?.({});
  socket.onmessage?.({ data: JSON.stringify({ type: 'welcome', id: 9, version: 11, map: 'SYN', tick: 0, role: 'spectator', team: null, queue: 0, name: 'Watcher', players: [{ id: 3, name: 'Alpha', team: 'seal' }, { id: 5, name: 'Bravo', team: 'terrorist' }], rules: 'classic', round: 1, rounds: 11, ghost: false, epoch: 0, env: { revision: 0, epoch: 0, states: [] } } as unknown as ServerEvent) });
  const camera = new PerspectiveCamera();
  camera.far = 1000;
  camera.updateMatrixWorld();
  let tick = 0;
  const bodies = (t: number): BodyState[] => [{ ...body(3, 0), feet: [0, 0, -50] }, { ...body(5, t * 10), feet: [t * 10, 0, -50] }];
  /** One room tick: a snapshot on the even ones, the clock on a tick, one page frame, one pad sample. */
  const step = (held: Partial<Input> = {}): void => {
    if (tick % 2 === 0) socket.onmessage?.({ data: encodeSnapshot({ tick, own: null, bodies: bodies(tick) }) });
    tick++;
    clock.now += 1000 / TICK_HZ;
    net.frame(1 / TICK_HZ, camera, false);
    net.spectatorPad({ ...noInput(), ...held });
  };
  for (let i = 0; i < 20; i++) step();
  step({ leanRight: true }); step();                            // Right: follow the first body (Alpha)
  expect([net.spectator.mode, net.spectator.target]).toEqual(['follow', 3]);
  net.spectator.setPov(true);
  step();
  expect(net.spectator.povShown).toBe(true);
  for (let i = 0; i < 20; i++) step();
  const heard = client!.heardTick()!;
  socket.onmessage?.({ data: JSON.stringify({ type: 'shot', id: 3, weapon: HELD_RIFLE.id, from: [0, 15, -50], to: [heard * 10, 12, -50], normal: [1, 0, 0], material: 13, body: 5, viewTick: heard - back, cone: 20 } as ServerEvent) });
  return { net, drawn, step, heard, socket, client: () => client! };
}

describe('LATER 1709 (the review\'s F5): the live page -- the lead from `heardTick`, the others\' drawn tick late by it, the subject\'s today\'s', () => {
  it('a round judged 10 ticks before the newest snapshot heard: every later frame draws Bravo and his drawn tick 10 late, Alpha\'s tick today\'s', async () => {
    const r = await livePage(10);
    expect(r.heard, 'snapshots heard').toBeGreaterThan(30);
    r.drawn.length = 0;
    for (let i = 0; i < 10; i++) r.step();
    expect(r.drawn.length).toBe(10);
    for (const d of r.drawn) {
      expect(typeof d.shown, 'the live client names a drawn tick').toBe('number');
      expect(d.subject, 'the subject on today\'s drawn tick').toEqual({ id: 3, drawnTick: d.shown });
      expect(d.tick, 'the others\' drawn tick, the lead late').toBeCloseTo(d.shown! - 10, 6);
      expect(d.bodies.find((b) => b.id === 5)!.feet[0], 'Bravo drawn at the late tick').toBeCloseTo((d.shown! - 10) * 10, 3);
      expect(d.bodies.find((b) => b.id === 3)!.feet[0], 'Alpha today\'s entry').toBe(0);
    }
    r.net.close();
  });

  it('LATER 1709 FOLD: live is unchanged -- a welcome (a rejoin) drops the lead; the subject\'s next round sets it at once', async () => {
    const r = await livePage(10);
    r.step();
    expect(r.drawn[r.drawn.length - 1]!.tick).toBeCloseTo(r.drawn[r.drawn.length - 1]!.shown! - 10, 6);
    r.socket.onmessage?.({ data: JSON.stringify({ type: 'welcome', id: 9, version: 11, map: 'SYN', tick: 0, role: 'spectator', team: null, queue: 0, name: 'Watcher', players: [{ id: 3, name: 'Alpha', team: 'seal' }, { id: 5, name: 'Bravo', team: 'terrorist' }], rules: 'classic', round: 1, rounds: 11, ghost: false, epoch: 0, env: { revision: 0, epoch: 0, states: [] } } as unknown as ServerEvent) });
    r.drawn.length = 0;
    for (let i = 0; i < 4; i++) r.step();
    for (const d of r.drawn) expect(d.tick, 'no lead after the welcome').toBe(d.shown);
    if (r.net.spectator.target !== 3 || !r.net.spectator.povShown) {
      r.step({ leanRight: true }); r.step();
      r.net.spectator.setPov(true);
      r.step();
    }
    expect([r.net.spectator.target, r.net.spectator.povShown]).toEqual([3, true]);
    const heard = r.client().heardTick()!;
    r.socket.onmessage?.({ data: JSON.stringify({ type: 'shot', id: 3, weapon: HELD_RIFLE.id, from: [0, 15, -50], to: [heard * 10, 12, -50], normal: [1, 0, 0], material: 13, body: 5, viewTick: heard - 4, cone: 20 } as ServerEvent) });
    r.drawn.length = 0;
    r.step();
    expect(r.drawn[0]!.tick, 'the next round\'s lead at once').toBeCloseTo(r.drawn[0]!.shown! - 4, 6);
    r.net.close();
  });
});

describe('LATER 1709 fix forward (R190; the cx-1709 review\'s blocking finding): a seek or a welcome starts the lead afresh', () => {
  it('PovLead.reset: the lead and its target dropped, the subject kept -- his next round sets the lead at once again', () => {
    const l = new PovLead();
    l.bind(3);
    l.shot(3, 500, 490);
    expect(l.frame(0)).toBe(10);
    l.reset();
    expect(l.frame(1)).toBe(0);
    l.bind(3);                                                 // the same subject: no rebind, still none
    expect(l.frame(1)).toBe(0);
    l.shot(3, 600, 596);                                       // his next round: at once (nothing to ease from)
    expect(l.frame(0)).toBe(4);
  });

  /** The offset of Bravo's drawn x behind the replay's tick at each frame drawn (0 = no lead, 10 = a 10-tick lead). */
  const lag = (r: { replay: ReplayClient; drawn: { bodies: BodyState[]; at: number }[] }): number[] =>
    r.drawn.map((d) => r.replay.serverTick(d.at) - bravo(d));

  it('a backward seek to before his round, the same subject watched: no lead -- the moment drawn as forward play draws it', async () => {
    const r = await watch({ viewTick: SHOT_TICK - 10, cone: 20 }, true);
    while (r.replay.serverTick() < SHOT_TICK + 1) r.step({}, 0.05);
    r.drawn.length = 0;
    r.step({}, 0.05);
    expect(lag(r)[0], 'the round\'s lead held before the seek').toBeCloseTo(10, 6);
    r.replay.seek(100);
    r.drawn.length = 0;
    for (let i = 0; i < 5; i++) r.step({}, 0.05);
    expect([r.net.spectator.mode, r.net.spectator.target, r.net.spectator.povShown], 'the same subject, in the view').toEqual(['follow', 3, true]);
    expect(r.replay.serverTick(), 'still before his round').toBeLessThan(SHOT_TICK);
    for (const x of lag(r)) expect(x, 'no future round\'s lead after the seek back').toBeCloseTo(0, 6);
    // The same moments played forward from the start: the same drawing.
    const f = await watch({ viewTick: SHOT_TICK - 10, cone: 20 }, true);
    while (f.replay.serverTick() < 100) f.step({}, 0.05);
    f.drawn.length = 0;
    for (let i = 0; i < 5; i++) f.step({}, 0.05);
    const ahead = lag(f), back = lag(r);
    expect(ahead).toHaveLength(back.length);
    ahead.forEach((x, i) => { expect(x, 'forward play and the seek back agree').toBeCloseTo(back[i]!, 6); });
    r.net.close(); f.net.close();
  });

  it('then playing on across his round: its lead taken at once, as forward play takes it', async () => {
    const r = await watch({ viewTick: SHOT_TICK - 10, cone: 20 }, true);
    while (r.replay.serverTick() < SHOT_TICK + 1) r.step({}, 0.05);
    r.replay.seek(100);
    while (r.replay.serverTick() < SHOT_TICK + 1) r.step({}, 0.05);
    r.drawn.length = 0;
    for (let i = 0; i < 3; i++) r.step({}, 0.05);
    for (const x of lag(r)) expect(x).toBeCloseTo(10, 6);
    r.net.close();
  });

  // FLIPPED by the fold (DESIGN-1709-lead-seek; the cx-1709-fix review's blocking finding): this test expected 0 after the
  // seek -- the reset the review named as the defect. His round at 150 lies behind 300, so the replay's lead there is that
  // round's (10), as forward play to 300 draws it.
  it('a forward seek past his round: the lead his round left (10), as forward play to the same tick draws it', async () => {
    const r = await watch({ viewTick: SHOT_TICK - 10, cone: 20 }, true);
    while (r.replay.serverTick() < SHOT_TICK + 1) r.step({}, 0.05);
    r.replay.seek(300);
    r.drawn.length = 0;
    for (let i = 0; i < 5; i++) r.step({}, 0.05);
    expect([r.net.spectator.target, r.net.spectator.povShown]).toEqual([3, true]);
    for (const x of lag(r)) expect(x).toBeCloseTo(10, 6);
    r.net.close();
  });

  // FLIPPED by the fold (DESIGN-1709-lead-seek): a replay's lead is read from the recording at the playhead, never from
  // the welcomes told, so a recorded or a seek's welcome cannot make forward play and a seek disagree.
  it('a welcome alone (the replay\'s, which keeps the watcher\'s camera): the lead KEPT, the subject kept', async () => {
    const r = await watch({ viewTick: SHOT_TICK - 10, cone: 20 }, true);
    while (r.replay.serverTick() < SHOT_TICK + 1) r.step({}, 0.05);
    // The replay's own welcome at the playhead, told with no seek (test access to `ReplayClient`'s private `welcome`/`emit`).
    const rc = r.replay as unknown as { welcome(tick: number, env: null): ServerEvent; emit(ev: ServerEvent): void };
    rc.emit(rc.welcome(r.replay.serverTick(), null));
    r.drawn.length = 0;
    for (let i = 0; i < 5; i++) r.step({}, 0.05);
    expect([r.net.spectator.target, r.net.spectator.povShown]).toEqual([3, true]);
    for (const x of lag(r)) expect(x, 'the replay\'s lead kept across the welcome').toBeCloseTo(10, 6);
    r.net.close();
  });
});

/**
 * LATER 1709 FOLD (DESIGN-1709-lead-seek; product track, a browser adaptation): a replay's lead is a pure function of the
 * recording, the watched subject and the playhead tick (`povLeadAt` over `ReplayClient.viewRounds`), so forward play and
 * every seek draw the same lead at the same tick. The worked fixture: Alpha (3) at 150 judged 140 (lead 10) and at 210
 * judged 206 (lead 4); Bravo (5) at 180 judged 162 (lead 18). At 60 ticks a second and 6 ticks of lead a second the
 * ease is 0.1 a tick, so Alpha's lead is 0 before 150, 10 to 210, 10 - (T - 210) / 10 to 270 (7 at 240), then 4.
 */
describe('LATER 1709 FOLD: the replay\'s lead is the recording\'s at the playhead -- forward play and a seek agree', () => {
  const EXTRA: readonly ExtraRound[] = [{ tick: 210, id: 3, viewTick: 206 }, { tick: 180, id: 5, viewTick: 162 }];
  const SHOT = { viewTick: SHOT_TICK - 10, cone: 20 };
  const alphaLead = (t: number): number => (t < 150 ? 0 : t < 210 ? 10 : t < 270 ? 10 - (t - 210) / 10 : 4);
  const bravoLead = (t: number): number => (t < 180 ? 0 : 18);
  type Drawn = { replay: ReplayClient; drawn: { bodies: BodyState[]; at: number }[] };
  /** Bravo's drawn x behind the replay's tick in the last frame drawn (Alpha watched). */
  const lagNow = (r: Drawn): number => {
    const d = r.drawn[r.drawn.length - 1]!;
    return r.replay.serverTick(d.at) - bravo(d);
  };
  /** Alpha's drawn x behind the replay's tick (Bravo watched): Alpha walks half a unit a tick from x 30. */
  const alphaLag = (r: Drawn): number => {
    const d = r.drawn[r.drawn.length - 1]!;
    return 2 * (30 + r.replay.serverTick(d.at) / 2 - d.bodies.find((b) => b.id === 3)!.feet[0]);
  };

  it('povLeadAt: the worked table, the cap, an ease up, one tick twice, none', () => {
    const hz = TICK_HZ;
    const rounds = [{ tick: 150, viewTick: 140 }, { tick: 210, viewTick: 206 }];
    for (const t of [0, 149, 150, 209, 210, 240, 269, 270, 400]) expect(povLeadAt(rounds, t, hz), `T ${t}`).toBeCloseTo(alphaLead(t), 9);
    expect(povLeadAt([{ tick: 100, viewTick: 60 }], 100, hz), 'the cap').toBe(POV_LEAD_CAP_TICKS);
    const up = [{ tick: 100, viewTick: 96 }, { tick: 200, viewTick: 190 }];
    expect(povLeadAt(up, 230, hz), 'an ease up from 4 toward 10').toBeCloseTo(4 + (POV_LEAD_SLEW_ADAPTATION * 30) / hz, 9);
    expect(povLeadAt(up, 400, hz)).toBe(10);
    expect(povLeadAt([{ tick: 100, viewTick: 90 }, { tick: 100, viewTick: 90 }], 100, hz), 'two rays at one tick').toBe(10);
    expect(povLeadAt([], 300, hz)).toBe(0);
  });

  it('ReplayClient.viewRounds: each shooter\'s rounds with a finite viewTick, in file order; an older round is not in it', async () => {
    const replay = new ReplayClient(Promise.resolve(segment(SHOT, [], [...EXTRA, { tick: 260, id: 3 }])), { name: 'W', map: 'MP2', now: () => 0 });
    await replay.ready;
    expect(replay.viewRounds(3)).toEqual({ tickHz: TICK_HZ, rounds: [{ tick: 150, viewTick: 140 }, { tick: 210, viewTick: 206 }] });
    expect(replay.viewRounds(5).rounds).toEqual([{ tick: 180, viewTick: 162 }]);
    expect(replay.viewRounds(9).rounds).toEqual([]);
    expect(replay.viewRounds(3).rounds, 'a stable array per id').toBe(replay.viewRounds(3).rounds);
  });

  for (const want of [100, 180, 240, 300]) {
    it(`forward play to ~${want}, paused, equals a seek straight there, paused: the table's lead`, async () => {
      const f = await watch(SHOT, true, { extra: EXTRA });
      while (f.replay.serverTick() < want) f.step({}, 0.05);
      f.replay.pause();
      f.step({}, 0.05);
      const at = f.replay.serverTick();
      const s = await watch(SHOT, true, { extra: EXTRA });
      s.replay.pause();
      expect(s.replay.seek(at)).toBeCloseTo(at, 9);
      s.step({}, 0.05);
      expect(s.replay.serverTick()).toBeCloseTo(at, 9);
      expect(lagNow(f), `forward at ${at}`).toBeCloseTo(alphaLead(at), 6);
      expect(lagNow(s), `seek at ${at}`).toBeCloseTo(lagNow(f), 6);
      f.net.close(); s.net.close();
    });
  }

  it('a chain of seeks back and forward on one page: each landing draws the table\'s lead there', async () => {
    const r = await watch(SHOT, true, { extra: EXTRA });
    while (r.replay.serverTick() < 320) r.step({}, 0.05);
    r.replay.pause();
    for (const t of [240, 100, 300, 180, 240, 350, 300]) {
      r.replay.seek(t);
      r.step({}, 0.05);
      expect([r.net.spectator.target, r.net.spectator.povShown]).toEqual([3, true]);
      expect(lagNow(r), `landed at ${t}`).toBeCloseTo(alphaLead(t), 6);
    }
    r.net.close();
  });

  it('playing on after a seek: every frame\'s lead is the table\'s at its tick', async () => {
    const r = await watch(SHOT, true, { extra: EXTRA });
    r.replay.seek(100);
    r.drawn.length = 0;
    while (r.replay.serverTick() < 300) r.step({}, 0.05);
    expect(r.drawn.length).toBeGreaterThan(50);
    for (const d of r.drawn) {
      const t = r.replay.serverTick(d.at);
      expect(t - bravo(d), `T ${t}`).toBeCloseTo(alphaLead(t), 6);
    }
    r.net.close();
  });

  it('a subject change: Bravo watched at 300 draws his lead (18) at once, as a page seeking there with Bravo watched does; back to Alpha, 4', async () => {
    const r = await watch(SHOT, true, { extra: EXTRA });
    while (r.replay.serverTick() < 300) r.step({}, 0.05);
    r.replay.pause();
    r.step({}, 0.05);
    const at = r.replay.serverTick();
    expect(lagNow(r)).toBeCloseTo(alphaLead(at), 6);
    r.step({ leanRight: true }); r.step();                      // Right: the next body, Bravo
    r.step({}, 0.05);
    expect([r.net.spectator.target, r.net.spectator.povShown]).toEqual([5, true]);
    expect(alphaLag(r), 'Bravo\'s lead at once').toBeCloseTo(bravoLead(at), 6);
    const s = await watch(SHOT, true, { extra: EXTRA });
    s.replay.pause();
    s.step({ leanRight: true }); s.step();
    s.replay.seek(at);
    s.step({}, 0.05);
    expect([s.net.spectator.target, s.net.spectator.povShown]).toEqual([5, true]);
    expect(alphaLag(s), 'the seek with Bravo watched draws the same').toBeCloseTo(alphaLag(r), 6);
    r.step({ leanLeft: true }); r.step();                       // Left: back to Alpha
    r.step({}, 0.05);
    expect(r.net.spectator.target).toBe(3);
    expect(lagNow(r), 'Alpha\'s again').toBeCloseTo(alphaLead(at), 6);
    r.net.close(); s.net.close();
  });
});
