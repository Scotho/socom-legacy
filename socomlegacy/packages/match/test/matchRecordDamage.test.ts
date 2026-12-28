import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ServerEvent } from '../../viewer/src/sim';
import type { ScoreRow } from '../../viewer/src/net/protocol';
import { PARTS } from '../../viewer/src/net/damage';
import { CONTROL_MAX_MESSAGE_BYTES } from '../../host/src/link';
import { PIPE_MATCH_RECORD_MAX_BYTES, utf8Bytes } from '../src/pipe';
import type { RoundOverReport } from '../src/room';
import {
  MATCH_DAMAGE_EVENTS_PER_ROUND_MAX_ADAPTATION, MATCH_DAMAGE_PART_MANY_ADAPTATION, MATCH_EVENTS_PER_ROUND_MAX_ADAPTATION,
  MATCH_ROUND_PART_BYTES_MAX_ADAPTATION, matchRecording,
  type MatchRecordPart, type MatchRecordRound, type RoomStreamSource,
} from '../src/stats/matchRecord';

/**
 * WM-DATA task 4 (the MATCH-DATA lane's design item (d); product track, an adaptation -- the original keeps no match
 * history, as `matchRecord.ts` says): the round part's `startTick` and its damage events (`damage`, `damageDropped`), from the
 * room's `onCombatApplied` observer's fourth argument (`{ weapon, part, tick }`). The shape is central's
 * (`agent/wm-data-store` 0f3d26273f, `central/src/stats/matchRecords.ts` `MATCH_ROUND_DAMAGE_SHAPE_ADAPTATION` and
 * `round()` :394-441), which refuses the WHOLE part on one malformed entry: `centralAccepts` below MIRRORS those rules
 * (that branch is not on this base, so its validator cannot be imported). Seats and accounts invented; no game data.
 */

// ---- central's rules for the round part's new keys, mirrored (0f3d26273f matchRecords.ts :211-218, :233, :394-441) ----
const isText = (x: unknown, max = 256): x is string => typeof x === 'string' && x.length <= max;
const isCount = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0;
const isSeat = (x: unknown): boolean => isText(x, 32) && (x as string).length > 0;
function centralAccepts(p: MatchRecordRound): true | string {
  const r = p as unknown as Record<string, unknown>;
  if (r['startTick'] !== undefined && !isCount(r['startTick'])) return 'startTick';
  if (r['damageDropped'] !== undefined && !isCount(r['damageDropped'])) return 'damageDropped';
  const events = r['events'];
  if (!(Array.isArray(events) && events.length <= MATCH_EVENTS_PER_ROUND_MAX_ADAPTATION)) return 'events';
  for (const e of events as Record<string, unknown>[]) {
    if (!isCount(e['tick'])) return 'events.tick';
    if (e['kind'] === 'kill') {
      if (!(e['killer'] === null || isSeat(e['killer'])) || !isSeat(e['victim']) || !isText(e['weapon'], 64) || !isText(e['part'], 16) || !isText(e['how'], 32)) return 'kill';
    } else if (e['kind'] !== 'objective') return 'events.kind';
  }
  const d = r['damage'];
  if (d === undefined) return true;
  if (!(Array.isArray(d) && d.length <= MATCH_DAMAGE_EVENTS_PER_ROUND_MAX_ADAPTATION)) return 'damage: not a list';
  for (const [i, x] of (d as unknown[]).entries()) {
    if (typeof x !== 'object' || x === null || Array.isArray(x)) return `damage[${i}]: not an object`;
    const e = x as Record<string, unknown>;
    const h = e['health'];
    if (!(typeof h === 'number' && Number.isFinite(h) && h >= 0)) return `damage[${i}].health`;
    if (!isCount(e['tick'])) return `damage[${i}].tick`;
    if (!(e['attacker'] === null || isSeat(e['attacker']))) return `damage[${i}].attacker`;
    if (!isSeat(e['victim'])) return `damage[${i}].victim`;
    if (!isText(e['weapon'], 64)) return `damage[${i}].weapon`;
    if (!isCount(e['part'])) return `damage[${i}].part`;
  }
  return true;
}

const row = (id: number, team: 'seal' | 'terrorist'): ScoreRow => ({
  id, name: `n${id}`, team, kills: 0, deaths: 0, score: 0, alive: true, ping: 0, roundKills: 0, roundDeaths: 0, roundScore: 0,
});
const score = (rows: ScoreRow[]): ServerEvent => ({ type: 'score', rows, timeLeft: null, spectators: [], wins: { seal: 0, terrorist: 0 } });
const roundStart = (round: number): ServerEvent => ({ type: 'roundStart', round, seconds: 60, wins: { seal: 0, terrorist: 0 }, rounds: 3, epoch: 0, startTick: 0 });
const roundOver = (round: number, matchOver: boolean): ServerEvent =>
  ({ type: 'roundOver', round, winner: 'seal', wins: { seal: 0, terrorist: 0 }, matchOver, screens: [], stats: {} });
const kill = (killer: number | null, victim: number, weapon = 'm4a1'): ServerEvent => ({ type: 'kill', killer, victim, weapon, how: 'weapon', clip: null, cause: 5 });
const report = (round: number, matchOver: boolean): RoundOverReport =>
  ({ round, matchOver, respawn: false, gameType: 2, wins: { seal: 0, terrorist: 0 }, roundMs: 0, seats: [] });

type Seat = { id: number; name: string; team: 'seal' | 'terrorist' };
/** Seats 1, 3 SEALs; 2, 4 Terrorists; accounts 100 + id unless `account` says otherwise. */
const FOUR: Seat[] = [
  { id: 1, name: 'A', team: 'seal' }, { id: 2, name: 'V', team: 'terrorist' }, { id: 3, name: 'B', team: 'seal' }, { id: 4, name: 'T', team: 'terrorist' },
];
function fake(seats: Seat[] = FOUR, account: (id: number) => string | null = (id) => String(100 + id)) {
  const sent: MatchRecordPart[] = [];
  const source: RoomStreamSource = {
    game: 7, match: () => ({ serial: 1, startedAt: 1_000 }), map: () => 'MP72', gameType: () => 2,
    settings: () => ({ roundSeconds: 60, maxRounds: 3, friendlyFire: true, maxPlayers: 8, teamSize: 8, eqLimit: 0 }),
    lobbyName: () => 'Lobby', host: () => '101', accountOf: account, seats: () => seats, now: () => 9_000,
  };
  const rec = matchRecording(source, (p) => sent.push(p), () => true);
  const ev = (tick: number, e: ServerEvent): void => rec.stream.event(tick, e);
  const rows = (): ServerEvent => score(seats.map((s) => row(s.id, s.team)));   // read now (a test may seat more)
  const start = (n: number, tick = n * 1_000): void => { ev(tick, roundStart(n)); rec.onRoundStart(n); ev(tick, rows()); };
  const end = (n: number, over: boolean, tick = n * 1_000 + 500): MatchRecordRound => {
    ev(tick, roundOver(n, over)); ev(tick, rows()); rec.onRoundOver(report(n, over));
    return sent.filter((p): p is MatchRecordRound => p.part === 'round').at(-1)!;
  };
  return { rec, ev, start, end, sent };
}

describe('WM-DATA task 4: the round part\'s start tick', () => {
  it('carries the round\'s start tick (the stream\'s roundStart tick), round by round', () => {
    const f = fake();
    f.start(1, 1_234);
    expect(f.end(1, false, 1_900).startTick).toBe(1_234);
    f.start(2, 2_345);
    const r2 = f.end(2, true, 2_900);
    expect(r2.startTick).toBe(2_345);
    expect(centralAccepts(r2)).toBe(true);
  });
});

describe('WM-DATA task 4: the round part\'s damage events', () => {
  it('one entry per applied enemy hit: tick, attacker and victim as a kill names them, weapon, part number, health as taken', () => {
    const f = fake();
    f.start(1);
    f.rec.combatApplied(1, 2, 12.5, { weapon: 'M4A1', part: 3, tick: 1_010 });
    f.rec.combatApplied(3, 2, 8, { weapon: 'MK23', part: 0, tick: 1_020 });
    f.ev(1_020, kill(3, 2, 'MK23'));
    const r = f.end(1, true);
    expect(r.damage).toEqual([
      { tick: 1_010, attacker: '101', victim: '102', weapon: 'M4A1', part: 3, health: 12.5 },
      { tick: 1_020, attacker: '103', victim: '102', weapon: 'MK23', part: 0, health: 8 },
    ]);
    const k = r.events.find((e) => e.kind === 'kill')!;
    expect(k).toMatchObject({ killer: r.damage![1]!.attacker, victim: r.damage![1]!.victim });   // the kill's encoding
    expect(r.damageDropped).toBe(0);
    expect(centralAccepts(r)).toBe(true);
  });

  it('a CPU and an unknown seat named as a kill names them (cpu:<n>, seat:<n>)', () => {
    const f = fake(FOUR, (id) => (id === 4 ? null : String(100 + id)));
    f.start(1);
    f.rec.stream.players(1_001, [{ id: 2, bot: true }] as never);
    f.rec.combatApplied(1, 2, 5, { weapon: 'M4A1', part: 3, tick: 1_010 });
    f.rec.combatApplied(1, 4, 5, { weapon: 'M4A1', part: 4, tick: 1_011 });
    f.ev(1_012, kill(1, 2)); f.ev(1_013, kill(1, 4));
    const r = f.end(1, true);
    expect(r.damage!.map((d) => d.victim)).toEqual(['cpu:2', 'seat:4']);
    const kills = r.events.filter((e) => e.kind === 'kill');
    expect(kills.map((k) => k.kind === 'kill' && k.victim)).toEqual(['cpu:2', 'seat:4']);
  });

  it('a blast\'s or a volley\'s many parts (the room\'s part null) recorded as MATCH_DAMAGE_PART_MANY_ADAPTATION, one past the last part', () => {
    expect(MATCH_DAMAGE_PART_MANY_ADAPTATION).toBe(PARTS);
    const f = fake();
    f.start(1);
    f.rec.combatApplied(1, 2, 40, { weapon: 'M67', part: null, tick: 1_010 });
    const r = f.end(1, true);
    expect(r.damage).toEqual([{ tick: 1_010, attacker: '101', victim: '102', weapon: 'M67', part: PARTS, health: 40 }]);
    expect(centralAccepts(r)).toBe(true);
  });

  it('a teammate\'s hit, a self-hit, and an armour-only hit (no health taken) record nothing', () => {
    const f = fake();
    f.start(1);
    f.rec.combatApplied(1, 3, 10, { weapon: 'M4A1', part: 3, tick: 1_010 });   // a teammate
    f.rec.combatApplied(1, 1, 10, { weapon: 'M4A1', part: 3, tick: 1_011 });   // himself
    f.rec.combatApplied(1, 2, 0, { weapon: 'M4A1', part: 3, tick: 1_012 });    // armour only: no health taken
    const r = f.end(1, true);
    expect(r.damage).toEqual([]);
    expect(r.damageDropped).toBe(0);
  });

  it('an old caller (three arguments, no hit) still counts damage and assists, and records no damage event', () => {
    const f = fake();
    f.start(1);
    f.rec.combatApplied(1, 2, 30);
    f.rec.combatApplied(3, 2, 70);
    f.ev(1_100, kill(3, 2));
    const r = f.end(1, true);
    expect(r.damage).toEqual([]);
    expect(r.seats.find((s) => s.seat === '101')).toMatchObject({ damage: 30, assists: 1 });
  });

  it('an entry central would refuse is never sent: a weapon past 64 characters cut to 64; a bad tick or health dropped', () => {
    const f = fake();
    f.start(1);
    f.rec.combatApplied(1, 2, 5, { weapon: 'W'.repeat(80), part: 3, tick: 1_010 });
    f.rec.combatApplied(1, 2, 5, { weapon: 'M4A1', part: 3, tick: -1 });
    f.rec.combatApplied(1, 2, Number.POSITIVE_INFINITY, { weapon: 'M4A1', part: 3, tick: 1_011 });
    f.rec.combatApplied(1, 2, 5, { weapon: 'M4A1', part: 1.5, tick: 1_012 });
    const r = f.end(1, true);
    expect(r.damage).toEqual([{ tick: 1_010, attacker: '101', victim: '102', weapon: 'W'.repeat(64), part: 3, health: 5 }]);
    expect(centralAccepts(r)).toBe(true);
  });

  it('a round\'s damage starts empty at its start; the next round\'s part holds only its own', () => {
    const f = fake();
    f.start(1);
    f.rec.combatApplied(1, 2, 5, { weapon: 'M4A1', part: 3, tick: 1_010 });
    expect(f.end(1, false).damage).toHaveLength(1);
    f.start(2);
    f.rec.combatApplied(2, 1, 6, { weapon: 'AK47', part: 4, tick: 2_010 });
    expect(f.end(2, true).damage).toEqual([{ tick: 2_010, attacker: '102', victim: '101', weapon: 'AK47', part: 4, health: 6 }]);
  });

  it('the cap: at most MATCH_DAMAGE_EVENTS_PER_ROUND_MAX_ADAPTATION (1000), the oldest dropped first and counted in damageDropped', () => {
    expect(MATCH_DAMAGE_EVENTS_PER_ROUND_MAX_ADAPTATION).toBe(1000);
    const f = fake();
    f.start(1);
    for (let i = 0; i < 1_005; i++) f.rec.combatApplied(1, 2, 1, { weapon: 'M4A1', part: 3, tick: 10_000 + i });
    const r = f.end(1, true, 20_000);
    expect(r.damage).toHaveLength(1000);
    expect(r.damage![0]!.tick).toBe(10_005);                   // the five oldest gone
    expect(r.damage!.at(-1)!.tick).toBe(11_004);
    expect(r.damageDropped).toBe(5);
    expect(centralAccepts(r)).toBe(true);
  });

  it('the byte limit: a worst-case round fits under MATCH_ROUND_PART_BYTES_MAX_ADAPTATION, the cut counted in damageDropped', () => {
    // 64 seats with 32-character seats (central's longest), joined mid-round with 64-character names; 500 kill events and
    // 1000 damage events with 64-character weapons -- far past the link's bound before the cut
    const seats: Seat[] = Array.from({ length: 64 }, (_, i) => ({ id: i + 1, name: 'N'.repeat(64), team: i % 2 === 0 ? 'seal' : 'terrorist' }));
    const account = (id: number): string => String(id).padStart(32, '9');
    const list: Seat[] = [];
    const f = fake(list, account);
    f.start(1, 0);
    list.push(...seats);
    f.ev(1, score(seats.map((s) => row(s.id, s.team))));           // every seat a joiner (the open named none)
    const weapon = 'W'.repeat(64);
    for (let i = 0; i < 1_000; i++) f.rec.combatApplied(1 + (i % 32) * 2, 2 + (i % 32) * 2, 12.345678901234567, { weapon, part: 3, tick: 100_000_000 + i });
    for (let i = 0; i < 600; i++) f.ev(100_002_000 + i, kill(1 + (i % 32) * 2, 2 + (i % 32) * 2, weapon));
    const r = f.end(1, true, 100_010_000);
    expect(r.seats).toHaveLength(64);
    const bytes = Buffer.byteLength(JSON.stringify(r), 'utf8');
    expect(r.events).toHaveLength(MATCH_EVENTS_PER_ROUND_MAX_ADAPTATION);
    expect(r.joined).toHaveLength(64);
    expect(bytes).toBeLessThanOrEqual(MATCH_ROUND_PART_BYTES_MAX_ADAPTATION);
    expect(r.damage!.length).toBeGreaterThan(0);
    expect(r.damage!.length).toBeLessThan(1000);
    expect(r.damageDropped).toBe(1000 - r.damage!.length);          // every one cut is counted
    expect(r.damage!.at(-1)!.tick).toBe(100_000_999);              // the newest kept, the oldest cut
    // the cut is the least that fits: one more entry back would not
    const back = { ...r, damage: [{ ...r.damage![0]!, tick: r.damage![0]!.tick - 1 }, ...r.damage!], damageDropped: r.damageDropped! - 1 };
    expect(Buffer.byteLength(JSON.stringify(back), 'utf8')).toBeGreaterThan(MATCH_ROUND_PART_BYTES_MAX_ADAPTATION);
    expect(centralAccepts(r)).toBe(true);
    // the pipe's own measure (`parseUp` refuses past PIPE_MATCH_RECORD_MAX_BYTES) and the host's envelope under the link's bound
    expect(utf8Bytes(r)).toBeLessThanOrEqual(PIPE_MATCH_RECORD_MAX_BYTES);
    expect(Buffer.byteLength(JSON.stringify({ v: 7, ...r }), 'utf8')).toBeLessThanOrEqual(CONTROL_MAX_MESSAGE_BYTES);
    console.log(`WM-DATA task 4 worst case: ${bytes} bytes, ${r.damage!.length} damage kept, ${r.damageDropped} dropped`);
  });

  it("the budget is the record's own constant, pinned under the pipe's and the link's bounds with margin", () => {
    expect(MATCH_ROUND_PART_BYTES_MAX_ADAPTATION).toBe(258_048);
    expect(MATCH_ROUND_PART_BYTES_MAX_ADAPTATION).toBeLessThanOrEqual(PIPE_MATCH_RECORD_MAX_BYTES - 2_048);   // the supervisor's pipe (`parseUp`)
    expect(MATCH_ROUND_PART_BYTES_MAX_ADAPTATION).toBeLessThanOrEqual(CONTROL_MAX_MESSAGE_BYTES - 4_096);     // the host's link to central
  });

  it('the recorder imports no value from host/ or pipe.ts', () => {
    const src = readFileSync(new URL('../src/stats/matchRecord.ts', import.meta.url), 'utf8');
    const values = [...src.matchAll(/^\s*import\s+(?!type\s)[^;]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]!);
    expect(values.filter((f) => /host\/|\/pipe$/.test(f))).toEqual([]);
  });

  it('a round under the limit keeps all its damage (no byte cut)', () => {
    const f = fake();
    f.start(1);
    for (let i = 0; i < 1_000; i++) f.rec.combatApplied(1, 2, 1, { weapon: 'M4A1', part: 3, tick: 1_000 + i });
    const r = f.end(1, true, 5_000);
    expect(r.damage).toHaveLength(1000);
    expect(r.damageDropped).toBe(0);
  });
});
