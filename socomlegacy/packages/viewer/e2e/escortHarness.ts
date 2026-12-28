import { createInterface } from 'node:readline';
import { FsAssetSource } from '@s2u/archive/node';
import { MatchServer } from '../../match/src/server';
import { escortScriptOf } from '../../match/src/extraction';
import { aiCellOf, zoneCentre, zoneContains } from '@s2u/scene';
import { walkRoute } from './escortWalkRoute';
import { eliminationWatch } from './breachWatch';
import { installOrderTrace } from './escortTrace';

/**
 * LATER 125 (research 175 §4a): the match server `escortLines.spec.ts` plays a Fox Hunt round on (MP53), run as its own
 * process (`node --import tsx packages/viewer/e2e/escortHarness.ts`, as `./hostageHarness` runs MP6's), with a line
 * protocol on stdin for the two outcomes a spec cannot play through a page in a bounded time: the Terrorists eliminated
 * (each living Terrorist killed by the world, no killer: the room's own elimination decides the round) and the three
 * VIPs killed by a Terrorist (the room's own `ExtractionAuthority.killed`, so `killcount` rises after its WAIT 2 and the
 * room's `start` decides the round). Nothing of the game's rules is changed; the room decides and tells the pages. A test
 * instrument (product track), never shipped.
 *
 *   SOCOM_DISC   the directory holding RUN/   required
 *   PORT         the port to bind on 127.0.0.1 required (the spec's own: never the developer's)
 *   MAP          the map's stem, MP53 by default (LATER 130: `breachLines.spec.ts` plays MP61, a breach round)
 *
 *   {"op":"room"}                           -> { re, tick, phase, serial, players: [{ id, team, alive }], hostages: [{ id, alive }] }
 *                                                                    (`serial`: the room's round serial, `Room.roundSerial`, one
 *                                                                     more each round begun, across matches too)
 *   {"op":"eliminate","team":"terrorist"}   -> { re, killed }
 *   {"op":"killVips","by":N}                -> { re, killed }
 *   {"op":"bomb"}                           -> { re, wire, site } (LATER 149: the room's bomb and the SEALs' site, or nulls)
 *   {"op":"put","id":N,"at":[x,y,z]}        -> { re, ok }          (a seat placed: the room's own pickup then decides)
 *   {"op":"place","id":N}                   -> { re, ok }          (the carrier's placement stage begun at the site; the
 *                                                                     room's own step plants it 2.25 s on, as a 5 s hold would)
 *   {"op":"defuse","id":N}                  -> { re, ok }          (LATER 152: the planted bomb defused by that seat, as its 5 s
 *                                                                     hold would end; the room's own result rule then decides)
 *   {"op":"expire"}                         -> { re, ok }          (LATER 150: the round's clock ends now, in play -- the room's
 *                                                                     own step then runs its time-out, `timedOut` and its hold)
 *   {"op":"escort"}                         -> { re, tick, phase, leftS, players: [{ id, team, alive, feet }], hostages: [{ id, name, at,
 *                                                 alive, ai, leader, inStage }], valves, decided, stage: [{ name, centre }],
 *                                                 script }        (the MAPS brief's item 7, `escortWalk.spec.ts`: what the filmed
 *                                                                     walk records; `stage` the map's staging zones and their
 *                                                                     centres; `inStage` each hostage's cell in one, located
 *                                                                     afresh -- the extraction's own cell cache untouched;
 *                                                                     `script` the escort's countdown state, read only)
 *   {"op":"route","from":[x,y,z],"to":[x,y,z]} -> { re, points: [[x,y,z]...] | null, cells }
 *                                                                    (`./escortWalkRoute` `walkRoute`: where the walk steers its
 *                                                                     stick -- an instrument's search over the AI map's walkable
 *                                                                     cells, not the hostages' planner. It moves nothing)
 *   {"op":"drops"}                          -> { re, drops }       (the room's refusal tally by why, PEEKED: a copy, the
 *                                                                     room's own tally and its once-a-second log untouched)
 *   {"op":"orders"}                         -> { re, sent, judged, dropped } (`./escortTrace`: each `hostageOrder` the room
 *                                                                     was sent, each the extraction judged and its result, each
 *                                                                     refusal -- every wrapped call made with every argument it
 *                                                                     was given, its result unchanged; installed once a room)
 *   {"op":"watch"}                          -> { re, tick, phase, since, watchS, watching } (LATER 2485: `./breachWatch`
 *                                                                     `eliminationWatch` -- whether the room's clock watches
 *                                                                     for an elimination now. Read only)
 */
const disc = process.env['SOCOM_DISC'], port = Number(process.env['PORT']), map = (process.env['MAP'] || 'MP53').toUpperCase();
if (!disc || !(port > 0)) {
  console.error(JSON.stringify({ level: 'fatal', msg: 'SOCOM_DISC and PORT are required' }));
  process.exit(2);
}
const log = (entry: Record<string, unknown>): void => console.log(JSON.stringify({ t: new Date().toISOString(), ...entry }));
const server = new MatchServer({ source: new FsAssetSource(disc), port, host: '127.0.0.1', maps: [map], room: { launchCountdownS: 0 }, log });
setInterval(() => server.resetRates(), 1000).unref();
await server.start();
log({ level: 'info', msg: 'harness ready', port, map, harness: 'escortLines' });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const room = (): any => server.loadedRoom(`${map}/classic`);
const answer = (line: string): Record<string, unknown> => {
  let req: { op?: string; team?: string; by?: number; id?: number; at?: [number, number, number] };
  try { req = JSON.parse(line) as typeof req; } catch { return { re: null, error: 'not JSON' }; }
  const r = room();
  if (!r) return { re: req.op ?? null, error: 'no room' };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const players = (): any[] => [...r.players.values()];
  installOrderTrace(r);                                   // `./escortTrace`: every call through, read only
  switch (req.op) {
    case 'orders': return { re: 'orders', ...r.__orderTrace };
    case 'watch': return { re: 'watch', ...eliminationWatch(r) };
    case 'room':
      return {
        re: 'room', tick: r.tick, phase: r.state?.phase ?? null, serial: r.roundSerial ?? null,
        players: players().map((p) => ({ id: p.id, team: p.team, alive: p.alive })),
        hostages: (r.extraction?.hostages ?? []).map((h: { id: number; alive: boolean }) => ({ id: h.id, alive: h.alive })),
      };
    case 'eliminate': {
      let killed = 0;
      for (const p of players()) if (p.alive && p.team === req.team) { r.kill(p, null, null, 'suicide', 5, 'death_stand_chest01'); killed++; }
      return { re: 'eliminate', killed };
    }
    case 'killVips': {
      const by = players().find((p) => p.id === req.by);
      if (!by || by.team !== 'terrorist' || !r.extraction) return { re: 'killVips', killed: 0, error: 'no Terrorist by that id, or no VIPs' };
      let killed = 0;
      for (const h of r.extraction.hostages) {
        if (!h.alive) continue;
        r.extraction.killed(h, { id: by.id, team: 'terrorist' }, { weapon: 'AK-47', how: 'weapon', clip: null, cause: 5 });
        killed++;
      }
      return { re: 'killVips', killed };
    }
    case 'bomb':
      return { re: 'bomb', wire: r.bomb?.wire() ?? null, site: r.bomb?.sites?.seal?.at ?? null };
    case 'put': {
      const p = players().find((x) => x.id === req.id);
      if (!p || !req.at) return { re: 'put', ok: false };
      p.sim.walker.place(req.at[0], req.at[1], req.at[2]);
      return { re: 'put', ok: true };
    }
    case 'place': {
      const p = players().find((x) => x.id === req.id);
      if (!p || !r.bomb || r.bomb.wire().carrier !== p.id) return { re: 'place', ok: false, error: 'not the carrier' };
      r.bomb.beginPlacement(r.bombActor(p));
      return { re: 'place', ok: true };
    }
    case 'defuse': {
      const p = players().find((x) => x.id === req.id);
      if (!p || !r.bomb || r.bomb.wire().state !== 3 || r.bomb.wire().plantingTeam === p.team) return { re: 'defuse', ok: false, error: 'not a defender of a planted bomb' };
      r.bomb.defuse(r.bombActor(p));
      return { re: 'defuse', ok: true };
    }
    case 'expire': {
      if (r.state?.phase !== 'play') return { re: 'expire', ok: false, error: 'not in play' };
      r.state.endsAt = r.tick;
      return { re: 'expire', ok: true };
    }
    case 'escort': {
      const ext = r.extraction;
      const subs = ext ? (r.map?.ai?.maps ?? []) : [];
      const want = new Set(escortScriptOf(map).stage.map((n: string) => n.toLowerCase()));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const stage = subs.flatMap((sub: any) => sub.zones.filter((z: { name: string }) => want.has(z.name.toLowerCase())).map((z: { name: string }) => ({ name: z.name, centre: zoneCentre(sub, z as never) })));
      return {
        re: 'escort', tick: r.tick, phase: r.state?.phase ?? null,
        leftS: typeof r.state?.endsAt === 'number' ? Math.round((r.state.endsAt - r.tick) / 60) : null, decided: r.state?.phase === 'decided' ? { winner: r.state.winner, reason: r.state.reason } : null,
        players: players().map((p) => { const s = p.sim.walker.state; return { id: p.id, team: p.team, alive: p.alive, feet: [s.x, s.y, s.z] }; }),
        hostages: (ext?.hostages ?? []).map((h: { id: number; name: string; at: number[]; alive: boolean; ai: { state: number }; leader: number | null }) => ({
          id: h.id, name: h.name, at: [...h.at], alive: h.alive, ai: h.ai.state, leader: h.leader,
          // located afresh from the hostage's feet (`aiCellOf` on each staging zone's sub-map): the extraction's own cell
          // cache (`cellIn` -> `locOf` writes `rawCells`) is left alone (item 7's review F2)
          inStage: (ext.stageZones as { corner: { map: number } }[]).some((z) => { const sub = r.map?.ai?.maps?.[z.corner.map]; const loc = sub ? aiCellOf(sub, h.at[0]!, h.at[2]!) : null; return !!loc && zoneContains(z as never, loc); }),
        })),
        valves: ext ? { ...ext.valves } : null, stage,
        // The escort's own state (read, never written): SEALcheck's countdown start, the promotion, EndRescue's count.
        script: ext ? { countdownAt: ext.countdownAt, promoted: ext.promoted, truecount: ext.truecount, extracted: [...ext.extractedIds] } : null,
      };
    }
    case 'drops': return { re: 'drops', drops: r.drops instanceof Map && r.drops.size ? Object.fromEntries(r.drops) : null };   // peeked: the room's tally untouched (item 7's review F3)
    case 'route': {
      const from = (req as { from?: [number, number, number] }).from, to = (req as { to?: [number, number, number] }).to;
      if (!r.map?.ai || !from || !to) return { re: 'route', points: null, error: 'no AI map, or no from / to' };
      return { re: 'route', ...walkRoute(r.map, from, to) };
    }
    default:
      return { re: req.op ?? null, error: 'unknown op' };
  }
};
createInterface({ input: process.stdin }).on('line', (line) => { process.stdout.write(`${JSON.stringify(answer(line))}\n`); });
