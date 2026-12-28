/**
 * Test-only match server for `victory.spec.ts` (research 303): the real `MatchServer` on the run's Local port, and two
 * fixture messages over IPC -- `arrange` (the actor's enemy respawned at a floor-checked, eligible spot beside it
 * (`./victoryArrangement`) and killed by it, through the room's own spawn and kill: the corpse the room offers the dance
 * at) and `probe` (the actor's mover as the room has it, to hold the page's prediction against). Never imported by the
 * game; no eligibility or round rule bypassed: the dance itself is asked by the page and decided by the room. The map
 * is the run's validation map (`./validationMaps`: MP2 unless `S2U_VALIDATION_MAP` names another).
 */
import { FsAssetSource } from '@s2u/archive/node';
import { MatchServer } from '../../match/src/server';
import type { Room } from '../../match/src/room';
import { findVictoryArrangement, requireVictoryPlacement } from './victoryArrangement';
import { validationMap } from './validationMaps';

const server = new MatchServer({
  source: new FsAssetSource(process.env.SOCOM_DISC!), host: '127.0.0.1', port: Number(process.env.PORT), maps: [validationMap()],
  // 0.1: the first variant (`victory_macarena`, the longest at 6.4 s), so the spec's steps fall inside it.
  room: { random: () => 0.1 }, log: (e) => console.log(JSON.stringify(e)),
});
setInterval(() => server.resetRates(), 1000).unref();                // the production server's per-second windows
await server.start();

type Ask = { request: number; actor: number; kind: 'arrange' | 'probe' };
process.on('message', (m: Ask) => {
  let arrangement: Record<string, unknown> = {};
  try {
    const rooms = (server as unknown as { rooms: Map<string, Room> }).rooms;
    const room = [...rooms.values()].find((r) => r.player(m.actor));
    if (!room) throw Error('fixture room unavailable');
    // Test setup deliberately uses the room's internal spawn and kill; what follows is normal client/server traffic.
    const r = room as unknown as {
      players: Map<number, { id: number; team: 'seal' | 'terrorist'; alive: boolean; sim: { walker: { state: { x: number; y: number; z: number; yaw: number }; victoryMotion: unknown } } }>;
      map: { grid: Parameters<typeof findVictoryArrangement>[0] };
      state: { phase: unknown };
      victoryStatus(p: unknown): unknown;
      spawn(p: unknown, kind: string, place: { at: readonly [number, number, number]; yaw: number }): void;
      kill(victim: unknown, by: unknown, weapon: null, cause: string, part: number, clip: string): void;
    };
    const actor = r.players.get(m.actor);
    if (!actor) throw Error('no actor');
    const s = actor.sim.walker.state;
    if (m.kind === 'probe') {
      process.send?.({ request: m.request, ok: true, x: s.x, y: s.y, z: s.z, yaw: s.yaw, dancing: actor.sim.walker.victoryMotion !== null });
      return;
    }
    const victim = [...r.players.values()].find((p) => p.team !== actor.team);
    if (!actor.alive || !victim?.alive) throw Error('fixture needs two living players');
    const actorAt = [s.x, s.y, s.z] as const;
    arrangement = { actorAt, phaseBefore: r.state.phase, actor: actor.id, victim: victim.id };
    // The victim's spot: the production mover's placement and the production eligibility, never a map coordinate --
    // behind the actor (its facing `s.yaw`), so the weapon the corpse drops is not offered beside the dance at all.
    const plan = findVictoryArrangement(r.map.grid, { alive: actor.alive, ready: true, team: actor.team, position: actorAt }, victim.team, s.yaw);
    if (!plan) throw Error('victory fixture has no floor-checked, nonzero eligible victim position');
    arrangement = { ...arrangement, ...plan };
    r.spawn(victim, 'respawn', { at: plan.spawnAt, yaw: 0 });
    const placed = victim.sim.walker.state, actualAt = [placed.x, placed.y, placed.z] as const;
    arrangement = { ...arrangement, actualAt, phaseBeforeKill: r.state.phase, eligibilityBeforeKill: r.victoryStatus(actor) };
    requireVictoryPlacement(plan, actualAt);                         // fail before killing a misplaced victim
    r.kill(victim, actor, null, 'weapon', 5, 'death_stand_chest01');
    arrangement = { ...arrangement, phaseAfterKill: r.state.phase, eligibilityAfterKill: r.victoryStatus(actor) };
    console.log(JSON.stringify({ fixtureArrangement: arrangement }));
    process.send?.({ request: m.request, ok: true, actor: actor.id, victim: victim.id, arrangement });
  } catch (e) {
    const error = String(e);
    console.error(JSON.stringify({ fixtureArrangementError: error, arrangement }));
    process.send?.({ request: m.request, error, arrangement });
  }
});
