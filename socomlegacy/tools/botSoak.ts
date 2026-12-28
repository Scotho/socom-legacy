import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FsAssetSource } from '@s2u/archive/node';
import { loadKitSource, PROTOCOL_VERSION, simClipsFromBytes, simKitsFromBytes, simMapFromBytes, TICK_HZ } from '../packages/viewer/src/sim';
import { Room } from '../packages/match/src/room';
import { MatchBots } from '../packages/match/src/bots/matchBots';
import { validateBotNavigation } from '../packages/match/src/bots/navigation';
import { frostfireOpeningProfile } from '../packages/match/src/bots/frostfireOpenings';

/**
 * NPB-1 (`docs/plans/2026-10-24-forge-npc-brains.md`; NPB.R4): the baseline harness for the lobby bots. A product-track
 * instrument (no original: the game had no bots): a seeded, headless Frostfire respawn room with one static human host, a
 * `MatchBots` roster driven exactly as `botSpawnProgress.test.ts` drives it (`bots.step(); room.step()` at 60 Hz, the room's
 * own mover, rules and cone), and a record of what the bots did. It reads the bots through `bots.stats()` and the room only;
 * it changes nothing in either. A library with no start of its own (`tools/bot-soak.ts` is the command; the tools'
 * entry-module test forbids importing a module that starts itself).
 */
export interface SoakOptions {
  /** Match seconds to run (60 ticks each). */
  seconds: number;
  seed: number;
  seal: number;
  terrorist: number;
  /** The extracted fixtures directory (`RUN/MP2.ZDB`, `READERC.ZAR`, `ZWEAPON.ZAR`, `MOTION_P.ZAR`). */
  root: string;
  /** The prepared navigation file (`public/maps/nav/MP2.json`). */
  navPath: string;
}

export interface SoakBot {
  id: number; team: string; role: string;
  /** The farthest the body got from where it started, ground plane. */
  maxDisplacement: number;
  /** The ground distance it walked, respawn jumps left out. */
  pathLength: number;
  /** Runs of 12 or more ticks without moving while it had a route and no target. */
  stops: number;
  longestStopTicks: number;
  stuckTicks: number;
  kills: number; deaths: number;
}

/** Ticks are 60 Hz, summed over every bot. A bot is "targeted" on a tick it is alive and holds a target. */
export interface SoakCombat {
  targetedTicks: number;
  /** Targeted ticks with a round sent in the last `FIRING_WINDOW_TICKS`: the rest is a bot that sees a foe and is not shooting. */
  firingTicks: number;
  /** Targeted ticks moving faster than `MOVING_SPEED` (units a tick), and ticks with a cover position held. */
  movingTicks: number; coverTicks: number;
  /** The `behaviour` field of the bots over their targeted ticks. */
  targetedBehaviour: Record<string, number>;
  /** The firing ticks, by the same behaviour: a behaviour whose share here is far under its share above is not shooting. */
  firingByBehaviour: Record<string, number>;
  /** Engage ticks with no round in the window, by the fire policy's `mode:reason` at that tick (why a bot that is engaging was not shooting). */
  engageIdleReasons: Record<string, number>;
  /** The cover ticks by the bot's cover phase (`hide` or `peek`), each with the ticks of it that were firing. */
  coverPhases: Record<string, { ticks: number; firing: number }>;
  /** Cover ticks with the body within `COVER_ARRIVED_UNITS` of its hide point, the summed ground distance to it over all cover ticks, and how often the hide point changed under a bot that held a target. */
  coverArrivedTicks: number; coverDistanceTotal: number; coverSwitches: number;
  /** Cover episodes (a hide point given to a living bot until it is dropped): how many, in how many the body got within the arrival radius, the summed ground distance at the start and at the end, and the summed ticks held. */
  coverEpisodes: { count: number; reached: number; startDistance: number; endDistance: number; ticks: number; endedBy: Record<string, number> };
  /** Health lost by living bodies, all parts (respawn refills are not counted). */
  damageTaken: number;
  /** Deaths, and the ticks between the first damage of a life and its death, summed (how long a bot lived under fire). */
  deaths: number; underFireTicksTotal: number;
}

export interface SoakRecord {
  options: SoakOptions;
  ticks: number;
  bots: SoakBot[];
  /** Bots whose farthest point from their start stayed under 8 units (the bots' own `botSpawnProgress` bar). */
  barelyMoved: number;
  stops: number;
  /** Where the 12-tick stops began: another body within `CROWD_UNITS` ("crowd") or none ("open"). */
  stopCauses: { crowd: number; open: number };
  /** Match seconds to the first tick a bot had a target, its first round, and the first kill (null: never in the run). */
  firstSightS: number | null; firstShotS: number | null; firstKillS: number | null;
  shots: number;
  /** The room's cone verdict at each round a bot sent: `accepted`, or the refusal's name. */
  verdicts: Record<string, number>;
  kills: { seal: number; terrorist: number };
  /** NPB-10: how the fights went, from the bots' own stats and the room's per-part health (nothing of the original). */
  combat: SoakCombat;
  stepMeanMs: number; stepP95Ms: number; stepMaxMs: number;
  /** The same step cost split by owner: `bots.step()` (the bots' tick) and `room.step()` (the room's own). */
  botsMeanMs: number; botsP95Ms: number; botsMaxMs: number;
  roomMeanMs: number; roomP95Ms: number; roomMaxMs: number;
  /** Match seconds simulated per wall second (1 or more keeps up with a 60 Hz room). */
  realtimeFactor: number;
}

/** The distance under which another body is "in the crowd" of a stopped one (a body's width is about 18). */
const CROWD_UNITS = 30;
/** A step this long in one tick is a respawn, not a walk. */
const JUMP_UNITS = 60;
const STOP_TICKS = 12;
const BARELY_UNITS = 8;
const FIRING_WINDOW_TICKS = 30;
const MOVING_SPEED = 2;
/** The bots' own arrival radius at a cover point (`TACTICS_ADAPTATION.arrival`). */
const COVER_ARRIVED_UNITS = 2;

export async function runSoak(o: SoakOptions): Promise<SoakRecord> {
  const bytes = (rel: string): Uint8Array => new Uint8Array(readFileSync(join(o.root, rel)));
  const source = await loadKitSource(new FsAssetSource(o.root));
  const mp2 = bytes('RUN/MP2.ZDB');
  const map = simMapFromBytes(mp2, 'RUN/MP2.ZDB', source);
  const navigation = validateBotNavigation(map, JSON.parse(readFileSync(o.navPath, 'utf8')));
  if (!navigation) throw new Error(`bot soak: ${o.navPath} is not a valid navigation file for ${map.stem}`);
  const kits = simKitsFromBytes(source!, mp2);
  const clips = simClipsFromBytes(bytes('RUN/MOTION_P.ZAR'), bytes('RUN/READERC.ZAR'));

  let now = 0, seed = o.seed;
  const random = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const room = new Room(map, clips, { rules: 'respawn', heldLaunch: true, now: () => now, random }, null, kits);
  if (!room.hello(1, { send: () => {}, close: () => {} }, { type: 'hello', version: PROTOCOL_VERSION, name: 'Static host', map: map.stem }, '', { host: true, side: 'seal' })) {
    throw new Error('bot soak: the room refused the host');
  }
  const bots = new MatchBots(room, { random, kits, navigation, teamProfile: frostfireOpeningProfile(map, navigation) });
  bots.setRoster({ seal: o.seal, terrorist: o.terrorist });
  room.launch(0);

  const ticks = Math.round(o.seconds * TICK_HZ);
  const botsMs = new Float64Array(ticks), roomMs = new Float64Array(ticks);
  const start = new Map<number, [number, number]>(), last = new Map<number, [number, number]>(), lastShot = new Map<number, number>();
  const run = new Map<number, number>();
  const acc = new Map<number, SoakBot>();
  const verdicts: Record<string, number> = {};
  let stops = 0, shots = 0, crowd = 0, open = 0;
  let firstSight: number | null = null, firstShot: number | null = null, firstKill: number | null = null;
  const combat: SoakCombat = { targetedTicks: 0, firingTicks: 0, movingTicks: 0, coverTicks: 0, targetedBehaviour: {}, firingByBehaviour: {}, engageIdleReasons: {}, coverPhases: {}, coverArrivedTicks: 0, coverDistanceTotal: 0, coverSwitches: 0, coverEpisodes: { count: 0, reached: 0, startDistance: 0, endDistance: 0, ticks: 0, endedBy: {} }, damageTaken: 0, deaths: 0, underFireTicksTotal: 0 };
  const coverAt = new Map<number, string>();
  const episode = new Map<number, { key: string; from: number; lastTick: number; start: number; last: number; reached: boolean }>();
  const endEpisode = (id: number, why: string): void => {
    const ep = episode.get(id); if (!ep) return;
    const e = combat.coverEpisodes;
    e.count++; if (ep.reached) e.reached++;
    e.endedBy[why] = (e.endedBy[why] ?? 0) + 1;
    e.startDistance += ep.start; e.endDistance += ep.last; e.ticks += ep.lastTick - ep.from;
    episode.delete(id);
  };
  const hurt = new Map<number, { hp: number; deaths: number; first: number | null }>();

  const wall0 = performance.now();
  for (let t = 0; t < ticks; t++) {
    now += 1000 / TICK_HZ;
    const t0 = performance.now();
    bots.step();
    const t1 = performance.now();
    room.step();
    botsMs[t] = t1 - t0; roomMs[t] = performance.now() - t1;

    const actors = bots.stats().actors;
    for (const a of actors) {
      const x = a.feet[0]!, z = a.feet[2]!;
      let b = acc.get(a.id);
      if (!b) {
        b = { id: a.id, team: a.team, role: a.role, maxDisplacement: 0, pathLength: 0, stops: 0, longestStopTicks: 0, stuckTicks: 0, kills: 0, deaths: 0 };
        acc.set(a.id, b); start.set(a.id, [x, z]); last.set(a.id, [x, z]); lastShot.set(a.id, a.lastShot); run.set(a.id, 0);
      }
      const prev = last.get(a.id)!, moved = Math.hypot(x - prev[0], z - prev[1]);
      const jumped = moved > JUMP_UNITS;
      if (jumped) { start.set(a.id, [x, z]); run.set(a.id, 0); }
      else if (a.alive) {
        b.pathLength += moved;
        const s = start.get(a.id)!;
        b.maxDisplacement = Math.max(b.maxDisplacement, Math.hypot(x - s[0], z - s[1]));
        const wants = a.route > 0 && (a.target === null || a.target === undefined);
        if (wants && moved < 0.001) {
          const n = (run.get(a.id) ?? 0) + 1;
          run.set(a.id, n);
          if (n >= STOP_TICKS) b.stuckTicks++;
          if (n === STOP_TICKS) {
            b.stops++; stops++;
            const near = actors.some((o2) => o2.id !== a.id && o2.alive && Math.hypot(o2.feet[0]! - x, o2.feet[2]! - z) < CROWD_UNITS);
            if (near) crowd++; else open++;
          }
          b.longestStopTicks = Math.max(b.longestStopTicks, n);
        } else run.set(a.id, 0);
      }
      last.set(a.id, [x, z]);
      b.kills = a.kills; b.deaths = a.deaths;
      const hp = room.player(a.id)!.health.hp.reduce((n, v) => n + v, 0);
      const h = hurt.get(a.id) ?? { hp, deaths: a.deaths, first: null };
      if (a.deaths > h.deaths) {
        combat.deaths += a.deaths - h.deaths;
        if (h.first !== null) combat.underFireTicksTotal += t - h.first;
        h.first = null;
      } else if (a.alive && hp < h.hp) {
        combat.damageTaken += h.hp - hp;
        if (h.first === null) h.first = t;
      }
      h.hp = hp; h.deaths = a.deaths; hurt.set(a.id, h);
      if (a.alive && a.cover !== null) {
        const key = a.cover.hide.map((v) => Math.round(v)).join(','), toHide = Math.hypot(a.cover.hide[0]! - x, a.cover.hide[2]! - z);
        let ep = episode.get(a.id);
        if (ep && ep.key !== key) { endEpisode(a.id, 'switched'); ep = undefined; }
        if (!ep) { ep = { key, from: t, lastTick: t, start: toHide, last: toHide, reached: false }; episode.set(a.id, ep); }
        ep.lastTick = t; ep.last = toHide;
        if (toHide < COVER_ARRIVED_UNITS) ep.reached = true;
      } else endEpisode(a.id, a.alive ? `${a.behaviour}/${a.planning.action ?? 'none'}` : 'dead');
      if (a.alive && a.target !== null && a.target !== undefined) {
        combat.targetedTicks++;
        combat.targetedBehaviour[a.behaviour] = (combat.targetedBehaviour[a.behaviour] ?? 0) + 1;
        if (a.lastShot >= 0 && room.tick - a.lastShot <= FIRING_WINDOW_TICKS) {
          combat.firingTicks++;
          combat.firingByBehaviour[a.behaviour] = (combat.firingByBehaviour[a.behaviour] ?? 0) + 1;
        } else if (a.behaviour === 'engage') {
          const why = `${a.fireMode}:${a.fireModeReason}`;
          combat.engageIdleReasons[why] = (combat.engageIdleReasons[why] ?? 0) + 1;
        }
        if (Math.hypot(a.velocity[0]!, a.velocity[1]!) > MOVING_SPEED) combat.movingTicks++;
        if (a.cover !== null) {
          combat.coverTicks++;
          const ph = combat.coverPhases[a.cover.phase] ??= { ticks: 0, firing: 0 };
          ph.ticks++;
          if (a.lastShot >= 0 && room.tick - a.lastShot <= FIRING_WINDOW_TICKS) ph.firing++;
          const toHide = Math.hypot(a.cover.hide[0]! - x, a.cover.hide[2]! - z);
          combat.coverDistanceTotal += toHide;
          if (toHide < COVER_ARRIVED_UNITS) combat.coverArrivedTicks++;
          const key = a.cover.hide.map((v) => Math.round(v)).join(',');
          if (coverAt.has(a.id) && coverAt.get(a.id) !== key) combat.coverSwitches++;
          coverAt.set(a.id, key);
        } else coverAt.delete(a.id);
      }
      if (firstSight === null && a.target !== null && a.target !== undefined) firstSight = (t + 1) / TICK_HZ;
      if (a.lastShot !== lastShot.get(a.id) && a.lastShot >= 0) {
        shots++;
        const v = a.verdict ?? 'accepted';
        verdicts[v] = (verdicts[v] ?? 0) + 1;
        if (firstShot === null) firstShot = (t + 1) / TICK_HZ;
      }
      lastShot.set(a.id, a.lastShot);
    }
    if (firstKill === null && actors.some((a) => a.kills > 0)) firstKill = (t + 1) / TICK_HZ;
  }
  for (const id of [...episode.keys()]) endEpisode(id, 'run-end');
  const wallS = (performance.now() - wall0) / 1000;
  bots.dispose();

  const list = [...acc.values()];
  const both = botsMs.map((v, i) => v + roomMs[i]!);
  const mean = (a: Float64Array): number => a.reduce((n, v) => n + v, 0) / Math.max(1, a.length);
  const p95 = (a: Float64Array): number => { const s = Float64Array.from(a).sort(); return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))] ?? 0; };
  const max = (a: Float64Array): number => a.reduce((n, v) => Math.max(n, v), 0);
  const sum = (team: string): number => list.filter((b) => b.team === team).reduce((n, b) => n + b.kills, 0);
  return {
    options: o, ticks, bots: list,
    barelyMoved: list.filter((b) => b.maxDisplacement < BARELY_UNITS).length,
    stops, stopCauses: { crowd, open }, firstSightS: firstSight, firstShotS: firstShot, firstKillS: firstKill,
    shots, verdicts, kills: { seal: sum('seal'), terrorist: sum('terrorist') }, combat,
    stepMeanMs: mean(both), stepP95Ms: p95(both), stepMaxMs: max(both),
    botsMeanMs: mean(botsMs), botsP95Ms: p95(botsMs), botsMaxMs: max(botsMs),
    roomMeanMs: mean(roomMs), roomP95Ms: p95(roomMs), roomMaxMs: max(roomMs),
    realtimeFactor: o.seconds / Math.max(1e-9, wallS),
  };
}
