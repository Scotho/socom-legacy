import { createInterface } from 'node:readline';
import { FsAssetSource } from '@s2u/archive/node';
import { footprintDistance, planeHeightAt, segmentHits, zoneCentre, zoneContains, zonesOfKind } from '@s2u/scene';
import { MatchServer, roomRoundOverrides } from '../../match/src/server';
import { HostagePathPlanner } from '../../match/src/hostagePath';
import type { GateSpec } from '../src/gates';
import { cameraLook } from '../src/net/shotCone';
import { roundAdmits } from '../src/round';
import { byCell, cellBox, doorChord, refineWalkway, walkedHeights, WALK_LIMITS, WALKWAY, type DoorChord } from './bodyWalkway';
import { hullDetour } from './hullDetour';

/**
 * V0415-E2E (product track: a test instrument, never shipped; nothing of the game's rules changes): the match server
 * the v0.4.15 validation's two-client repros play on -- `./escortHarness`'s rig (a real `MatchServer` on one map, its own
 * process, a line protocol on stdin) with the reads and the few seat moves research 386's three repros need
 * (`blizzardOuthouse.spec.ts` MP1, `crossroadsBaseRound.spec.ts` and `oneFacedWallBlast.spec.ts` MP72). The room decides
 * every outcome; the harness only places seats, starts a blast at a point through the room's own `blast` path (a
 * projectile's, as a thrown or set charge going off there), or deals a destructible a hit through the room's own world
 * (as `match/test/*.devdisc.test.ts` do), and records what the room tells the pages.
 *
 *   SOCOM_DISC   the directory holding RUN/   required
 *   PORT         the port to bind on 127.0.0.1 required (the spec's own: never the developer's)
 *   MAP          the map's stem                required
 *   RANDOM       a fixed value for the room's random draws (the dev-disc pins' instrument: `() => 0.01`); unset, Math.random
 *
 *   {"op":"room"}                              -> { re, tick, phase, players: [{ id, team, alive, hp, feet }] }
 *   {"op":"bomb"}                              -> { re, wire, site }       (as `./escortHarness`)
 *   {"op":"put","id":N,"at":[x,y,z]}           -> { re, ok }               (as `./escortHarness`)
 *   {"op":"place","id":N}                      -> { re, ok }               (as `./escortHarness`)
 *   {"op":"origin","suffix":S}                 -> { re, path, at }         (the first `MapMeta.fireNodes` entry ending in S)
 *   {"op":"nodes","match":S}                   -> { re, paths }            (the map's instance paths holding S, `MapMeta`)
 *   {"op":"centre","suffix":P}                 -> { re, at }               (the box centre of the polygons at or under node P)
 *   {"op":"active","paths":[...]}              -> { re, active: [...] }    (`WorldState.isActive` each)
 *   {"op":"states"}                            -> { re, states }           (`WorldState.states`: the nodes off their opening flag)
 *   {"op":"destructible","anim":S}             -> { re, targetPath, root } (the scene's destructible by its animation)
 *   {"op":"hit","anim":S,"rating":N}           -> { re, applied, died }    (an explosion hit on its target, `health.hitAt`)
 *   {"op":"blast","id":N,"kind":K,"at":[x,y,z]} -> { re, ok }              (`Room.blast` of item K at the point, N its owner)
 *   {"op":"door","id":N,"node":S}              -> { re, door, accepted }   (seat N stood at the door's leaf, its `useDoor`)
 *   {"op":"ground","x":X,"z":Z}                -> { re, ys }               (the hull's surface heights over (x, z))
 *   {"op":"line","from":[...],"to":[...]}      -> { re, oneSided, twoSided } (the blast line's hits, front faces only and both)
 *   {"op":"events"}                            -> { re, events }           (what the room sent since the last call: sceneRound,
 *                                                                           doorUse, blast, hurt, kill, hostageState, roundTime,
 *                                                                           eliminated, roundOver -- each with `to`: a seat or
 *                                                                           'all' -- and the hostages' reads below)
 *
 * DF-12 (product track, the same instrument): the hostage ops of the Extraction round specs (`desertGloryRound.spec.ts`
 * MP6, `fishHookRound.spec.ts` MP71). Reads of the room's `ExtractionAuthority`, the room's own order test, and the map's
 * own AI grid; `putHostage` is the one move of a hostage, a bounded test instrument (an adaptation: never the room's rule,
 * as DF-10's `carryTo` in `roomExtraction.test.ts`):
 *
 *   {"op":"hostages"}                          -> { re, hostages: [{ index, id, name, at, alive, ai, leader, lastLeader,
 *                                                 rescued, zone }] }      (`rescued`: 0x11 on its stack; `zone`: the kind-1
 *                                                                           zones holding its cell, as `zone` below)
 *   {"op":"order","id":N,"index":I,"cmd":4|5}  -> { re, refusal }          (seat N's order on hostage I through the room's own
 *                                                                           test, `ExtractionAuthority.order`: aimed from the
 *                                                                           seat's camera eye at the body, as a page whose
 *                                                                           reticle is on it sends it; null when taken)
 *   {"op":"putHostage","index":I,"at":[x,y,z]} -> { re, ok }               (the hostage's feet and its follower's body there)
 *   {"op":"zones"}                             -> { re, zones: [{ name, centre }] } (the kind-1 zones, `zonesOfKind`)
 *   {"op":"zone","at":[x,y,z]}                 -> { re, zones: [names] }   (the kind-1 zones holding the point's cell, located as
 *                                                                           the rescue test locates a hostage: the planner's
 *                                                                           `locate`, `zoneContains`)
 *   {"op":"cell","cell":{map,x,z}}             -> { re, at }               (a stored AI cell's point, null when not stored)
 *   {"op":"route","from":[...],"to":[...]}     -> { re, points, links, located } (the hostages' planner's route on the AI grid
 *                                                                           between the two points' cells, each point's centre;
 *                                                                           null when none -- the walk's waypoints, not a rule;
 *                                                                           `located` { from, to }: whether each end stood on a
 *                                                                           cell, DT-T2's read of a null route)
 *
 * DF-13 (product track, the same instrument): the reads the round specs' walks and breaches need (`./bodyWalkway`):
 *
 *   {"op":"walkway","points":[[x,y,z],...]}    -> { re, points, cells, walk } (`refineWalkway` on the room's hull and the doors'
 *                                                                           rest chords, read when the harness first sees the
 *                                                                           room: the route a SEAL's body walks; `walk` the
 *                                                                           `walkRoute` options, `WALKWAY`'s step and within;
 *                                                                           `cells` each point's AI cell box when it is on a
 *                                                                           prop's top or raised over the floor walked,
 *                                                                           `byCell`, else null; `heights` the
 *                                                                           floor walked's largest rise and drop,
 *                                                                           `walkedHeights`, against `limits`, `WALK_LIMITS`)
 *   {"op":"action","node":S}                   -> { re, at }              (an action's node, `MapMeta.actions` -- the
 *                                                                           map's actions.rdr; null when none)
 *
 * The room's extraction events are kept beside what it sends: `rescue` and `hostageKilled` (its `rescued` and `killed`,
 * each with the hostage's id and the actor's), `extractionEnd` (an `eliminated` whose reason is `rescue` or
 * `hostageKills`).
 *
 * DT-T2 (product track, the same instrument; nothing the room does changes): the reads MP11 Death Trap's round spec
 * (`deathTrapRound.spec.ts`) needs. The room's taken lever pulls (`action`) and its scene deaths (`sceneDeath`, a breached
 * access's) are kept with the events above, and the lever gates are read off the room's own set (`Room.gates`, a
 * `../src/gates` `GateSet`):
 *
 *   {"op":"gates"}                             -> { re, gates: [{ index, node, path, open, seconds, sweep, restBox, worldOpen,
 *                                                 offset, worldOffset, busy, levers: [{ action, node, path, valve }] }],
 *                                                 busyDrops }       (`offset` the leaf's parent-space offset now,
 *                                                                    `GateSet.offset`; `busy` any of its levers' programs
 *                                                                    running, `GateSet.busy`; `worldOpen` / `worldOffset`
 *                                                                    the parent-space deltas as world displacements;
 *                                                                    `restBox` the ground-plane box of the leaf's
 *                                                                    polygons as the load placed them, `GateSpec.rest`;
 *                                                                    `busyDrops` how many presses the room has dropped
 *                                                                    as 'action: busy', its own refusal tally)
 *
 *   {"op":"detour","from":[...],"goals":[[...],...]} -> { re, path, reached } (DT-T2: the walked way round a point a
 *                                                 player's body cannot stand on -- the DT-T1 route walk's scripted
 *                                                 leader's search, `match/test/helpers/hostageRouteWalk.ts` `detour`,
 *                                                 on the room's hull as it stands now (its gates where they are):
 *                                                 disposable probe `Walker`s in 5 u steps within 200 u of `from`, a
 *                                                 goal reached within 4 u on its own storey (the planner's sub-map);
 *                                                 `path` the probes' points, `reached` the goal's index; null when none)
 *
 *   ROUND_SECONDS, MAX_ROUNDS   the operator's clock and count overrides (`roomRoundOverrides`, as `central/src/main.ts`
 *                               reads them); unset, the room's own defaults
 */
const disc = process.env['SOCOM_DISC'], port = Number(process.env['PORT']), map = (process.env['MAP'] || '').toUpperCase();
if (!disc || !(port > 0) || !map) {
  console.error(JSON.stringify({ level: 'fatal', msg: 'SOCOM_DISC, PORT and MAP are required' }));
  process.exit(2);
}
const fixed = process.env['RANDOM'] ? Number(process.env['RANDOM']) : null;
const log = (entry: Record<string, unknown>): void => console.log(JSON.stringify({ t: new Date().toISOString(), ...entry }));
const server = new MatchServer({
  source: new FsAssetSource(disc), port, host: '127.0.0.1', maps: [map], log,
  room: {
    launchCountdownS: 0, ...(fixed !== null ? { random: () => fixed } : {}),
    ...roomRoundOverrides({ ROUND_SECONDS: process.env['ROUND_SECONDS'], MAX_ROUNDS: process.env['MAX_ROUNDS'] }),
  },
});
setInterval(() => server.resetRates(), 1000).unref();
await server.start();
log({ level: 'info', msg: 'harness ready', port, map, harness: 'sceneRound' });

const KEPT = new Set(['sceneRound', 'doorUse', 'blast', 'hurt', 'kill', 'hostageState', 'roundTime', 'eliminated', 'roundOver', 'action', 'sceneDeath']);
/** DT-T2: a parent-space delta as a world displacement (row-major, row vectors; `../src/gates` `worldShift`'s rule). */
const worldShiftOf = (m: readonly number[], d: readonly number[]): V3 => [
  d[0]! * m[0]! + d[1]! * m[4]! + d[2]! * m[8]!,
  d[0]! * m[1]! + d[1]! * m[5]! + d[2]! * m[9]!,
  d[0]! * m[2]! + d[1]! * m[6]! + d[2]! * m[10]!,
];
/** DT-T2: the ground-plane box of a gate's leaf as the load placed it (`GateSpec.rest`, each polygon's points flat x, y, z). */
const restBoxOf = (g: GateSpec): { minX: number; maxX: number; minZ: number; maxZ: number } | null => {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const o of g.rest ?? []) {
    for (const pts of o.points) {
      for (let k = 0; k + 2 < pts.length; k += 3) {
        minX = Math.min(minX, pts[k]!); maxX = Math.max(maxX, pts[k]!);
        minZ = Math.min(minZ, pts[k + 2]!); maxZ = Math.max(maxZ, pts[k + 2]!);
      }
    }
  }
  return Number.isFinite(minX) ? { minX, maxX, minZ, maxZ } : null;
};
const END_REASONS = new Set(['rescue', 'hostageKills']);
const events: Record<string, unknown>[] = [];
const watched = new WeakSet<object>();
/** DF-13: each door's rest chord (`DoorSet.leaf` before any swing), read when the harness first sees the room. */
let restChords: DoorChord[] = [];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const room = (): any => {
  const r = server.loadedRoom(`${map}/classic`);
  if (r && !watched.has(r)) {
    watched.add(r);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const doors = (r as any).doors as { specs: { node: string }[]; leaf(i: number): Float32Array[] };
    restChords = doors.specs.flatMap((d, i) => doorChord(d.node, doors.leaf(i)) ?? []);
    // A read of what the room sends -- the call passed through unchanged.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const anyRoom = r as any;
    const send = anyRoom.send.bind(r), broadcast = anyRoom.broadcast.bind(r);
    anyRoom.send = (id: number, ev: { type: string }) => { if (KEPT.has(ev.type)) events.push({ to: id, tick: anyRoom.tick, ...ev }); return send(id, ev); };
    anyRoom.broadcast = (ev: { type: string; reason?: string }, except?: number) => {
      if (KEPT.has(ev.type)) events.push({ to: 'all', tick: anyRoom.tick, ...ev });
      if (ev.type === 'eliminated' && END_REASONS.has(String(ev.reason))) events.push({ to: 'all', tick: anyRoom.tick, ...ev, type: 'extractionEnd' });
      return broadcast(ev, except);
    };
    // DF-12: the authority's own events, read beside what the room sends (a listener; the authority's emit unchanged).
    const ext = anyRoom.extraction;
    if (ext) {
      for (const [kind, type] of [['rescued', 'rescue'], ['killed', 'hostageKilled']] as const) {
        ext.on(kind, (e: { hostage: { id: number; name: string }; by: { id: number; team: string } | null }) =>
          events.push({ type, to: 'all', tick: anyRoom.tick, hostage: e.hostage.id, name: e.hostage.name, by: e.by?.id ?? null, team: e.by?.team ?? null }));
      }
    }
  }
  return r;
};
type V3 = [number, number, number];
/** DF-12: the hostages' planner on the map's AI grid -- its own, so nothing of the room's queue moves -- made once. */
let routes: HostagePathPlanner | null | undefined;
const planner = (): HostagePathPlanner | null => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ai = (room() as any)?.map?.ai;
  if (routes === undefined && ai) routes = new HostagePathPlanner(ai);
  return routes ?? null;
};
/** The kind-1 zones holding a point's cell, located as the rescue test locates a hostage (`ExtractionAuthority.locOf`). */
const zonesAt = (at: readonly number[]): string[] => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ai = (room() as any)?.map?.ai, loc = planner()?.locate([at[0]!, at[1]!, at[2]!]);
  return loc && ai ? zonesOfKind(ai, 1).filter(({ zone }) => zoneContains(zone, loc)).map(({ zone }) => zone.name) : [];
};
const answer = (line: string): Record<string, unknown> | Promise<Record<string, unknown>> => {
  let req: {
    op?: string; id?: number; at?: V3; suffix?: string; match?: string; paths?: string[]; anim?: string; rating?: number; kind?: string; node?: string;
    x?: number; z?: number; from?: V3; to?: V3; index?: number; cmd?: number; cell?: { map: number; x: number; z: number };
    points?: V3[];
  };
  try { req = JSON.parse(line) as typeof req; } catch { return { re: null, error: 'not JSON' }; }
  const r = room();
  if (!r) return { re: req.op ?? null, error: 'no room' };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const players = (): any[] => [...r.players.values()];
  const seat = () => players().find((x) => x.id === req.id);
  const meta = r.map.meta;
  switch (req.op) {
    case 'room':
      return {
        re: 'room', tick: r.tick, phase: r.state?.phase ?? null,
        players: players().map((p) => {
          const s = p.sim.walker.state;
          return { id: p.id, team: p.team, alive: p.alive, hp: p.health.hp.reduce((a: number, b: number) => a + b, 0), feet: [s.x, s.y, s.z] };
        }),
      };
    case 'bomb':
      return { re: 'bomb', wire: r.bomb?.wire() ?? null, site: r.bomb?.sites?.seal?.at ?? null };
    case 'put': {
      const p = seat();
      if (!p || !req.at) return { re: 'put', ok: false };
      p.sim.walker.place(req.at[0], req.at[1], req.at[2]);
      return { re: 'put', ok: true };
    }
    case 'place': {
      const p = seat();
      if (!p || !r.bomb || r.bomb.wire().carrier !== p.id) return { re: 'place', ok: false, error: 'not the carrier' };
      r.bomb.beginPlacement(r.bombActor(p));
      return { re: 'place', ok: true };
    }
    case 'origin': {
      const hit = [...(meta?.fireNodes?.entries() ?? [])].find(([path]: [string]) => path.endsWith(req.suffix ?? '\u0000'));
      if (!hit) return { re: 'origin', path: null, at: null };
      const w = hit[1] as number[];
      return { re: 'origin', path: hit[0], at: [w[12], w[13], w[14]] };
    }
    case 'nodes':
      return { re: 'nodes', paths: [...(meta?.instanceByPath?.keys() ?? [])].filter((p: string) => p.includes(req.match ?? '\u0000')) };
    case 'centre':
      return { re: 'centre', at: r.world.placeOf(req.suffix ?? '') };
    case 'active':
      return { re: 'active', active: (req.paths ?? []).map((p) => r.world.isActive(p)) };
    case 'states':
      return { re: 'states', states: r.world.states() };
    case 'destructible': {
      const d = meta?.scene?.destructibles.find((x: { anim: string }) => x.anim === req.anim);
      return { re: 'destructible', targetPath: d?.targetPath ?? null, root: d?.root ?? null };
    }
    case 'hit': {
      const d = meta?.scene?.destructibles.find((x: { anim: string }) => x.anim === req.anim);
      if (!d) return { re: 'hit', error: 'no such destructible' };
      return { re: 'hit', ...r.world.health.hitAt(d.targetPath, { kind: 'explosion', rating: req.rating ?? 0, modifier: 0, point: [0, 0, 0] }) };
    }
    case 'blast': {
      const p = seat();
      if (!p || !req.at || !req.kind) return { re: 'blast', ok: false };
      // A projectile record of item `kind` owned by seat N, gone off at the point: `Room.blast`'s own path (the players,
      // the hostages, the resting charges, the scene) -- as a thrown grenade or a set charge going off there.
      r.blast({ owner: p, name: p.name, kind: req.kind, g: { record: {}, state: 'removed', pos: req.at }, pid: -1 }, req.at);
      return { re: 'blast', ok: true };
    }
    case 'door': {
      const p = seat();
      const i = r.doors.specs.findIndex((d: { node: string }) => d.node === req.node);
      if (!p || i < 0) return { re: 'door', door: i, accepted: false, error: 'no seat or no door' };
      const at = r.doors.leaf(i)[0] as number[];
      p.sim.walker.place(at[0], at[1], at[2]);
      const before = events.filter((e) => e['type'] === 'doorUse' && e['door'] === i).length;
      r.useDoor(p.id, i, 0);
      return { re: 'door', door: i, accepted: events.filter((e) => e['type'] === 'doorUse' && e['door'] === i).length > before };
    }
    case 'ground': {
      const g = r.map.ground, ys: number[] = [];
      let at = 0;
      for (let i = 0; i < g.fields.length / 6; i++) {
        const pc = g.fields[i * 6];
        const pts = g.points.subarray(at, at + pc * 3);
        at += pc * 3;
        if (footprintDistance(pts, req.x ?? 0, req.z ?? 0) > 0) continue;
        const y = planeHeightAt(pts, req.x ?? 0, req.z ?? 0);
        if (y !== null) ys.push(y);
      }
      return { re: 'ground', ys: ys.sort((a, b) => a - b) };
    }
    case 'line': {
      if (!req.from || !req.to) return { re: 'line', error: 'from and to' };
      const hits = (frontOnly: boolean) => segmentHits(r.map.grid, req.from!, req.to!, roundAdmits, undefined, frontOnly).map((h) => ({ path: h.poly.path, t: h.t }));
      return { re: 'line', oneSided: hits(true), twoSided: hits(false) };
    }
    case 'events':
      return { re: 'events', events: events.splice(0) };
    case 'hostages': {
      const ext = r.extraction;
      if (!ext) return { re: 'hostages', hostages: [] };
      return {
        re: 'hostages',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        hostages: ext.hostages.map((h: any, index: number) => ({
          index, id: h.id, name: h.name, at: [...h.at], alive: h.alive, ai: h.ai.state ?? 0, leader: h.leader, lastLeader: h.lastLeader,
          rescued: !!h.ai.stack.find(0x11), zone: zonesAt(h.at),
        })),
      };
    }
    case 'order': {
      const p = seat(), ext = r.extraction, h = ext?.hostages[req.index ?? -1];
      if (!p || !h || (req.cmd !== 4 && req.cmd !== 5)) return { re: 'order', refusal: 'no seat, no hostage or no such command' };
      // The seat's camera eye of its last command run (the point the room casts an order's pick from) toward the body
      // (its feet + 9.5), as `roomHostageOrders.test.ts`'s `order` aims; then the room's own test and, taken, OnCommand.
      const frame = p.cone.frame(p.sim.seq);
      if (!frame) return { re: 'order', refusal: 'no command run' };
      const eye = cameraLook(frame).eye as V3;
      const to: V3 = [h.at[0], h.at[1] + 9.5, h.at[2]];
      const d = [to[0] - eye[0], to[1] - eye[1], to[2] - eye[2]], l = Math.hypot(d[0]!, d[1]!, d[2]!);
      return { re: 'order', refusal: ext.order(p.id, { hostage: h.id, cmd: req.cmd, eye, dir: [d[0]! / l, d[1]! / l, d[2]! / l], seq: p.sim.seq }) };
    }
    case 'putHostage': {
      const h = r.extraction?.hostages[req.index ?? -1];
      if (!h || !req.at) return { re: 'putHostage', ok: false };
      h.at = [req.at[0], req.at[1], req.at[2]];
      h.motion?.walker?.place(req.at[0], req.at[1], req.at[2]);
      return { re: 'putHostage', ok: true };
    }
    case 'zones':
      return { re: 'zones', zones: r.map.ai ? zonesOfKind(r.map.ai, 1).map(({ sub, zone }) => ({ name: zone.name, centre: zoneCentre(sub, zone) })) : [] };
    case 'zone':
      return { re: 'zone', zones: req.at ? zonesAt(req.at) : [] };
    case 'cell': {
      const pl = planner();
      if (!pl || !req.cell) return { re: 'cell', at: null };
      return { re: 'cell', at: pl.word(req.cell) === null ? null : pl.point(req.cell) };
    }
    case 'route': {
      const pl = planner();
      const a = pl && req.from ? pl.locate(req.from) : null, b = pl && req.to ? pl.locate(req.to) : null;
      const path = pl && a && b ? pl.plan(a, b) : null;
      // DT-T2: which end the planner could not stand on the AI grid (`locate`), so a null route says why.
      const located = { from: !!a, to: !!b };
      if (!pl || !path) return { re: 'route', points: null, links: 0, located };
      return { re: 'route', points: path.points.map((q) => pl.point(q)), links: path.points.filter((q) => q.link).length, located };
    }
    case 'walkway': {
      const points = req.points?.length ? refineWalkway(r.map.grid, r.map.ground, req.points, restChords) : [];
      // A point on a prop's top or raised over the floor walked (`byCell`): its AI cell, reached on arrival
      // (`FUN_00567900` D:L429574-429592); else null.
      const raised = byCell(r.map.ground, points);
      const cells = points.map((q, i) => { const loc = raised[i] ? planner()?.locate(q) : null; return loc && r.map.ai ? cellBox(r.map.ai, loc) : null; });
      return { re: 'walkway', points, cells, heights: walkedHeights(r.map.ground, points), limits: WALK_LIMITS, walk: { step: WALKWAY.thin, within: WALKWAY.within } };
    }
    case 'action': {
      const act = (meta?.actions ?? []).find((a: { node: string }) => a.node === req.node);
      return { re: 'action', at: act ? [act.at[0], act.at[1], act.at[2]] : null };
    }
    case 'gates': {
      // DT-T2: the room's own gate set read, nothing moved (a test instrument).
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const set = (r as any).gates as { specs: readonly GateSpec[]; offset(i: number): V3; busy(action: number): boolean } | undefined;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const busyDrops = ((r as any).drops as Map<string, number> | undefined)?.get('action: busy') ?? 0;
      if (!set) return { re: 'gates', gates: [], busyDrops };
      return {
        re: 'gates', busyDrops,
        gates: set.specs.map((g, i) => {
          const offset = set.offset(i);
          return {
            index: g.index, node: g.node, path: g.path, open: g.open, seconds: g.seconds, sweep: g.sweep, restBox: restBoxOf(g),
            worldOpen: worldShiftOf(g.parent, g.open), offset, worldOffset: worldShiftOf(g.parent, offset),
            busy: g.levers.some((l) => set.busy(l.action)),
            levers: g.levers.map((l) => ({ action: l.action, node: l.node, path: l.path, valve: l.valve })),
          };
        }),
      };
    }
    case 'detour': {
      // DT-T2: the DT-T1 leader's search (`match/test/helpers/hostageRouteWalk.ts` `detour`), on the room's hull now.
      const pl = planner(), from = req.from, goals = (req as { goals?: V3[] }).goals ?? [];
      if (!pl || !from || !goals.length) return { re: 'detour', path: null, reached: -1 };
      return hullDetour(r.map.grid, (at) => pl.locate(at), from, goals).then(({ path, reached }) => ({ re: 'detour', path, reached }));
    }
    default:
      return { re: req.op ?? null, error: 'unknown op' };
  }
};
// One answer after another, in the order asked (the rig matches them so), a long search's too.
let last: Promise<void> = Promise.resolve();
createInterface({ input: process.stdin }).on('line', (line) => {
  last = last.then(async () => { process.stdout.write(`${JSON.stringify(await answer(line))}\n`); });
});
