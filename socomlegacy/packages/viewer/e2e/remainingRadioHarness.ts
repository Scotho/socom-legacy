import { createInterface } from 'node:readline';
import { FsAssetSource } from '@s2u/archive/node';
import { probeGround, segmentHits, surfaceWord, SURFACE_SKIP } from '@s2u/scene';
import { MatchServer } from '../../match/src/server';
import { type MapAction } from '../src/sim';
import { headEye } from '../src/cameraRig';
import { actionLine } from '../src/equipment';
import { headPoint } from '../src/net/shotCone';

/**
 * MRP rendered-radio instrument (product track, never shipped). The real MatchServer owns admission, script clocks,
 * collision, damage and presentation. The only writes exposed are a test seat placement and a round reset through
 * Room.startRound. There is deliberately no executeAction or synthetic action/event operation: the browser must
 * reach a radio and choose its original command-menu row. Read operations retain the room's own state unchanged.
 */
const disc = process.env.SOCOM_DISC, map = process.env.MAP, port = Number(process.env.PORT);
if (!disc || !map || !(port > 0)) throw new Error('SOCOM_DISC, MAP and PORT are required');
const server = new MatchServer({ source: new FsAssetSource(disc), host: '127.0.0.1', port, maps: [map],
  room: { launchCountdownS: 0, roundSeconds: 900, random: () => 0.5 },
  log: (entry) => console.log(JSON.stringify({ wallTimeMs: Date.now(), ...entry })) });
const rates = setInterval(() => server.resetRates(), 1000);
rates.unref();
await server.start();
console.log(JSON.stringify({ msg: 'harness ready', map, port }));

type V3 = [number, number, number];
type Event = { type: string; tick: number; to: number | 'all'; [key: string]: unknown };
const events: Event[] = [], watched = new WeakSet<object>(), placements = new Map<number, V3>();
const kept = new Set(['welcome', 'action', 'sceneRound', 'sceneProjectile', 'sceneDeath', 'roundStart', 'roundOver']);
// MRP-15 product instrument: delay one real room-load promise, just as a still-loading room delays admission.
// MatchServer retains its normal joining session, hello, welcome and timeout behavior. No packet is manufactured.
// The running room and all game clocks continue normally while the spectator prepares its actual map assets.
// `manual` (SANDSTORM-NEXT): the same gate let go by `releaseJoin`, for a reconnect held across a round's start.
type JoinGate = { manual?: true; phase: 'armed' | 'pending' | 'released' | 'cancelled'; timer: ReturnType<typeof setTimeout>;
  requestedTick?: number; requestedAtMs?: number; releasedTick?: number; releasedAtMs?: number;
  pastBlastIds?: number[]; projectiles?: unknown[];
  resolve?: () => void; reject?: (error: Error) => void };
let joinGate: JoinGate | null = null;
const pastBlastIds = new Set<number>();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const host = server as any, loadRoom = host.room.bind(host);
host.room = (...args: unknown[]) => {
  const loaded = loadRoom(...args), gate = joinGate;
  if (!gate || gate.phase !== 'armed') return loaded;
  gate.phase = 'pending';
  return loaded.then((r: unknown) => new Promise((resolve, reject) => {
    if (joinGate !== gate || gate.phase === 'cancelled') { reject(new Error('test admission gate cancelled')); return; }
    gate.requestedTick = room()?.tick; gate.requestedAtMs = Date.now(); gate.resolve = () => resolve(r); gate.reject = reject;
    events.push({ type: 'joinGatePending', tick: gate.requestedTick ?? -1, wallTimeMs: gate.requestedAtMs, to: 'all' });
  }));
};
function cancelJoinGate(reason: string): void {
  const gate = joinGate;
  if (!gate || gate.phase === 'released' || gate.phase === 'cancelled') return;
  gate.phase = 'cancelled'; clearTimeout(gate.timer);
  gate.reject?.(new Error(reason)); gate.resolve = undefined; gate.reject = undefined;
}
function gateState(): object | null {
  if (!joinGate) return null;
  const { phase, requestedTick, requestedAtMs, releasedTick, releasedAtMs, pastBlastIds, projectiles } = joinGate;
  return { phase, requestedTick, requestedAtMs, releasedTick, releasedAtMs, pastBlastIds, projectiles };
}
// Like sceneRoundHarness, this test-only view reads Room's private player/state fields. No production API is added.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function room(): any {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r: any = server.loadedRoom(`${map}/classic`);
  if (r && !watched.has(r)) {
    watched.add(r);
    const send = r.send.bind(r), broadcast = r.broadcast.bind(r), step = r.step.bind(r);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    r.send = (id: number, event: any) => { if (kept.has(event.type)) events.push({ to: id, tick: r.tick, wallTimeMs: Date.now(), ...event }); return send(id, event); };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    r.broadcast = (event: any, except?: number) => {
      if (kept.has(event.type)) events.push({ to: 'all', tick: r.tick, wallTimeMs: Date.now(), ...event });
      if (event.type === 'sceneProjectile' && event.projectile.state === 'detonated') pastBlastIds.add(event.projectile.pid);
      return broadcast(event, except);
    };
    r.step = (...args: unknown[]) => {
      const result = step(...args), gate = joinGate;
      // Five actual broadcasts select the end of this MP73 fixture's first volley, as retained in its browser
      // record. This is a test admission condition, not a strike count, timing or state written into the game.
      if (gate?.phase === 'pending' && !gate.manual && gate.resolve && pastBlastIds.size >= 5) {
        const projectiles = r.joinWire().sceneProjectiles ?? [];
        const flights = projectiles.filter((p: { state: string }) => p.state === 'flight');
        // A first completed flight frame with no older live rocket leaves time to observe the real subsecond
        // flight before a future blast. For the tested MP73 patterns that is the start of the second volley.
        // This selects when a test client joins; it never alters projectile state, speed, fuse or the room clock.
        if (flights.length && flights.every((p: { frame: number; age: number }) => p.frame === 1 && p.age > 0)) {
          gate.phase = 'released'; clearTimeout(gate.timer); gate.releasedTick = r.tick; gate.releasedAtMs = Date.now();
          gate.pastBlastIds = [...pastBlastIds]; gate.projectiles = projectiles;
          events.push({ type: 'joinGateReleased', tick: r.tick, wallTimeMs: gate.releasedAtMs, to: 'all', gate: gateState() });
          gate.resolve(); gate.resolve = undefined; gate.reject = undefined;
        }
      }
      return result;
    };
    const useAction = r.useAction.bind(r);
    // Read-only admission diagnosis: preserve the real request and server head/occluders, then always call the original.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    r.useAction = (id: number, request: any) => {
      try {
        const player = r.players.get(id);
        if (player) {
          const body = r.startBody(player), head = headEye(r.map.grid, body.feet, headPoint(body), () => true);
          events.push({ type: 'actionAttempt', tick: r.tick, to: id, request, body, head,
            setupPlacement: placements.get(id), airborne: player.sim.walker.airborne,
            floorNormal: [...player.sim.walker.floorNormal],
            floors: probeGround(r.map.grid, body.feet[0], body.feet[2]).map((floor) => ({ y: floor.y, normal: floor.normal })),
            headOnlyLine: actionLine(r.map.grid, head, request.surface, r.map.defaultMaterial ?? ''),
            headHits: segmentHits(r.map.grid, head, request.surface.point, (poly) => (surfaceWord(poly) & SURFACE_SKIP) === 0)
              .slice(0, 16).map((hit) => ({ path: hit.owner.path, point: hit.point, t: hit.t, material: hit.poly.material })) });
        }
      } catch (error) { events.push({ type: 'actionDiagnosticError', tick: r.tick, to: id, error: String(error) }); }
      return useAction(id, request);
    };
  }
  return r;
}

/** Where the caller is set down before he WALKS to the radio (test setup): open floor on his way, the storey of `y`. */
const WALK_FROM = { x: 905, y: 105.3, z: 1135 };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function walkFrom(r: any): V3 {
  const floors = probeGround(r.map.grid, WALK_FROM.x, WALK_FROM.z).filter((f) => f.normal[1] >= 0.8 && Math.abs(f.y - WALK_FROM.y) < 10);
  floors.sort((a, b) => Math.abs(a.y - WALK_FROM.y) - Math.abs(b.y - WALK_FROM.y));
  if (!floors[0]) throw new Error(`${map}: no floor at ${WALK_FROM.x}, ${WALK_FROM.z}`);
  return [WALK_FROM.x, floors[0].y, WALK_FROM.z];
}

function answer(line: string): object {
  const q = JSON.parse(line) as { op: string; id?: number; at?: V3; paths?: string[] }, r = room();
  if (!r) return { re: q.op, error: 'room not loaded' };
  switch (q.op) {
    case 'state': return { re: q.op, tick: r.tick, phase: r.state?.phase ?? null, epoch: r.joinWire().epoch,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      players: [...r.players.values()].map((p: any) => ({ id: p.id, team: p.team, alive: p.alive,
        feet: [p.sim.walker.state.x, p.sim.walker.state.y, p.sim.walker.state.z] })),
      states: r.world.states(), presentation: r.world.presentationState(), projectiles: r.joinWire().sceneProjectiles ?? [],
      chopper: r.world.nodePose('worldmodel/chopper1'), drops: r.drops instanceof Map ? Object.fromEntries(r.drops) : {} };
    case 'radios': {
      const radios = (r.world.meta.actions as MapAction[]).filter((a) => a.tcm);
      return { re: q.op, radios: radios.map((a) => ({ index: r.world.meta.actions.indexOf(a), node: a.node,
        path: a.path, valve: a.valve, label: a.descriptor, at: a.at })), walkFrom: walkFrom(r) };
    }
    case 'put': {
      const p = r.players.get(q.id);
      if (!p || !q.at) return { re: q.op, error: 'seat or point absent' };
      placements.set(q.id!, [...q.at]);
      p.sim.walker.place(...q.at);
      return { re: q.op, ok: true };
    }
    case 'active': return { re: q.op, active: (q.paths ?? []).map((p) => r.world.isActive(p)) };
    case 'paths': return { re: q.op, paths: r.world.meta.instances.map((i: { path: string }) => i.path) };
    case 'events': return { re: q.op, events: events.splice(0) };
    case 'holdProjectileJoin': {
      if (joinGate && joinGate.phase !== 'released') return { re: q.op, error: 'an admission gate is already held' };
      if (map !== 'MP73') return { re: q.op, error: 'phase-join instrument is scoped to MP73' };
      joinGate = { phase: 'armed', timer: setTimeout(() => cancelJoinGate('test admission gate timed out'), 90_000) };
      return { re: q.op, gate: gateState() };
    }
    // SANDSTORM-NEXT (F2): a seat's socket cut at the server, as a lost line cuts it, and its page's own reconnect held at
    // the room's load until `releaseJoin` -- so a round can start in between. The page retries by itself; no message is made.
    case 'cut': {
      const session = [...host.sessions].find((s) => s.room === r && s.id === q.id);
      if (!session) return { re: q.op, error: 'no such seat' };
      joinGate = { manual: true, phase: 'armed', timer: setTimeout(() => cancelJoinGate('test reconnect gate timed out'), 30_000) };
      session.socket.terminate();
      return { re: q.op, ok: true };
    }
    case 'releaseJoin': {
      if (!joinGate?.manual || joinGate.phase !== 'pending') return { re: q.op, error: 'no reconnect is held' };
      joinGate.phase = 'released'; clearTimeout(joinGate.timer); joinGate.releasedAtMs = Date.now(); joinGate.resolve?.();
      return { re: q.op, ok: true };
    }
    case 'joinGate': return { re: q.op, gate: gateState() };
    case 'cancelJoinGate': cancelJoinGate('test cleanup'); return { re: q.op, gate: gateState() };
    case 'reset': r.startRound(false); return { re: q.op, ok: true };
    default: return { re: q.op, error: 'unknown operation' };
  }
}
const input = createInterface({ input: process.stdin });
input.on('line', (line) => {
  try { console.log(JSON.stringify(answer(line))); }
  catch (error) { console.log(JSON.stringify({ re: 'error', error: String(error) })); }
});
input.on('close', () => { cancelJoinGate('test harness stopped'); clearInterval(rates); void server.stop().then(() => process.exit(0)); });
