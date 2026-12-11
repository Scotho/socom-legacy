import { describe, expect, it } from 'vitest';
import { DEFAULT_RIFLE } from '@s2u/scene';
import type { ServerEvent } from '../../viewer/src/sim';
import { PROTOCOL_VERSION } from '../../viewer/src/net/protocol';
import { DAMAGE_REPORT_SHOTS_CAP, type Room } from '../src/room';
import { dmgTrack } from './helpers/dmgTrack';
import { Client, isReport, seatedRoom, type DamageReport } from './helpers/damageReportRoom';

/**
 * W11 task 1 (v0.4.34; the owner, 2026-11-28 ~14:45Z; PRODUCT TRACK, part of `DAMAGE_REPORT_ADAPTATION` -- the damage
 * report panel is a browser adaptation with no original, the game shows a player no damage numbers): each line of a
 * damage report carries `shots`, the hits behind its figure one by one -- `{ part, dmg, weapon }` in the order they
 * landed, `dmg` that hit's DMG points (so the shots sum to the line's `health` while none was dropped), `part` the
 * body part the room applied it to (null when the hit named none), `weapon` the name `onCombatApplied` is given (`kill`'s).
 * Capped at `DAMAGE_REPORT_SHOTS_CAP`, the latest kept (so a kill's last hit is always listed); `hits` and `health`
 * still count every hit. The same condition as the ledger's (an enemy's applied hit that took health); nothing the room
 * simulates reads it.
 */

type Combat = (attacker: unknown, target: unknown, data: Record<string, unknown>) => void;
type Body = { health: { hp: number[]; armour: number[] } };
type Shot = { part: number | null; dmg: number; weapon: string };
type Line = { hits: number; health: number; shots?: Shot[] };

function bare(): {
  room: Room; sent: () => [number, ServerEvent][];
  hit: (a: number, t: number, part: number | null, raw: number, weapon?: number) => void;
  round: () => [number, ServerEvent][]; life: (victim: number) => [number, ServerEvent][];
} {
  const { room } = seatedRoom(false);
  room.step();
  const out: [number, ServerEvent][] = [];
  (room as unknown as { send(id: number, ev: ServerEvent): void }).send = (id, ev) => { out.push([id, ev]); };
  const combat: Combat = (a, t, d) => (room as unknown as { combat: Combat }).combat.call(room, a, t, d);
  const hit = (a: number, t: number, part: number | null, raw: number, weapon: number = DEFAULT_RIFLE.id): void => {
    const target = room.player(t)! as unknown as Body;
    const healthBefore = [...target.health.hp], armourBefore = [...target.health.armour];
    target.health.hp[part ?? 1]! -= raw;
    combat(room.player(a), room.player(t), { status: 'applied', request: 'fire', healthBefore, armourBefore, part, weapon });
  };
  const round = (): [number, ServerEvent][] => {
    out.length = 0;
    (room as unknown as { reportRoundDamage(): void }).reportRoundDamage();
    return [...out];
  };
  const life = (victim: number): [number, ServerEvent][] => {
    out.length = 0;
    (room as unknown as { reportLifeDamage(p: unknown): void }).reportLifeDamage(room.player(victim));
    return [...out];
  };
  return { room, sent: () => [...out], hit, round, life };
}
const reportOf = (sent: [number, ServerEvent][], id: number): DamageReport => sent.find(([to, ev]) => to === id && isReport(ev))![1] as DamageReport;
const sum = (shots: Shot[]): number => shots.reduce((s, x) => s + x.dmg, 0);

describe('W11 task 1: each damage report line carries its shots (DAMAGE_REPORT_ADAPTATION)', () => {
  it('the shots of a line, in order: each hit\'s part, DMG points and weapon; they sum to the line\'s health', () => {
    const { hit, round } = bare();
    const two = dmgTrack();
    hit(1, 2, 0, 3); hit(1, 2, 1, 5); hit(1, 2, 4, 2);
    const p = [two.hit(0, 3), two.hit(1, 5), two.hit(4, 2)];
    const sent = round();
    const name = DEFAULT_RIFLE.name;
    const shots: Shot[] = [{ part: 0, dmg: p[0]!, weapon: name }, { part: 1, dmg: p[1]!, weapon: name }, { part: 4, dmg: p[2]!, weapon: name }];
    const dealt = reportOf(sent, 1).dealt as Line[], taken = reportOf(sent, 2).taken as Line[];
    expect(dealt).toEqual([{ to: 2, hits: 3, health: p[0]! + p[1]! + p[2]!, shots }]);
    expect(taken).toEqual([{ from: 1, hits: 3, health: p[0]! + p[1]! + p[2]!, shots }]);
    expect(sum(dealt[0]!.shots!)).toBeCloseTo(dealt[0]!.health, 9);
  });

  it('exact keys of a shot: part, dmg and weapon -- a part the hit did not name is null, a hit with no weapon id names ""', () => {
    const { room, hit, round } = bare();
    hit(1, 2, null, 4);
    const target = room.player(3)! as unknown as Body;
    const healthBefore = [...target.health.hp], armourBefore = [...target.health.armour];
    target.health.hp[2]! -= 6;
    (room as unknown as { combat: Combat }).combat.call(room, room.player(1), room.player(3), { status: 'applied', request: 'fire', healthBefore, armourBefore });
    const dealt = reportOf(round(), 1).dealt as (Line & { to: number })[];
    const by = (id: number): Shot[] => dealt.find((d) => d.to === id)!.shots!;
    expect(by(2)).toEqual([{ part: null, dmg: expect.any(Number), weapon: DEFAULT_RIFLE.name }]);
    expect(by(3)).toEqual([{ part: null, dmg: expect.any(Number), weapon: '' }]);
    for (const s of [...by(2), ...by(3)]) expect(Object.keys(s).sort()).toEqual(['dmg', 'part', 'weapon']);
  });

  it(`capped at DAMAGE_REPORT_SHOTS_CAP (${DAMAGE_REPORT_SHOTS_CAP}), the latest kept; hits and health still count every hit`, () => {
    const { hit, round } = bare();
    const n = DAMAGE_REPORT_SHOTS_CAP + 3;
    const two = dmgTrack();
    const points: number[] = [];
    for (let i = 0; i < n; i++) { const part = i % 6; hit(1, 2, part, 0.25); points.push(two.hit(part, 0.25)); }
    const [line] = reportOf(round(), 1).dealt as Line[];
    expect(line!.hits).toBe(n);
    expect(line!.health).toBeCloseTo(points.reduce((s, x) => s + x, 0), 9);
    expect(line!.shots).toHaveLength(DAMAGE_REPORT_SHOTS_CAP);
    expect(line!.shots!.map((s) => s.dmg)).toEqual(points.slice(3));
    expect(line!.shots!.map((s) => s.part)).toEqual(points.slice(3).map((_, i) => (i + 3) % 6));
  });

  it('a respawn room\'s life report carries its shots too, and the next life starts with none', () => {
    const { hit, life } = bare();
    hit(1, 2, 1, 5);
    hit(2, 1, 0, 2);
    const first = reportOf(life(2), 2);
    expect((first.taken as Line[])[0]!.shots).toEqual([{ part: 1, dmg: dmgTrack().hit(1, 5), weapon: DEFAULT_RIFLE.name }]);
    expect((first.dealt as Line[])[0]!.shots).toEqual([{ part: 0, dmg: dmgTrack().hit(0, 2), weapon: DEFAULT_RIFLE.name }]);
    hit(4, 2, 2, 1);                                                           // 4 a terrorist: 3 is 2's teammate
    const next = reportOf(life(2), 2);
    expect((next.taken as (Line & { from: number })[]).map((t) => [t.from, t.shots!.length])).toEqual([[4, 1]]);
    expect(next.dealt).toEqual([]);
  });

  it('a takeOver carries the shots to the new id: the old id\'s first, then the new one\'s', () => {
    const { room, hit, round } = bare();
    const NEW = 11;
    hit(1, 2, 0, 3);
    room.hello(NEW, new Client(), { type: 'hello', version: PROTOCOL_VERSION, name: 'P1', map: 'MP99', session: 'tab1'.padEnd(22, '_') }, `10.0.0.${1}`);
    expect(room.player(1)).toBeUndefined();
    hit(NEW, 2, 5, 2);
    const two = dmgTrack();
    const shots = [{ part: 0, dmg: two.hit(0, 3), weapon: DEFAULT_RIFLE.name }, { part: 5, dmg: two.hit(5, 2), weapon: DEFAULT_RIFLE.name }];
    const sent = round();
    expect((reportOf(sent, NEW).dealt as Line[])[0]).toEqual({ to: 2, hits: 2, health: shots[0]!.dmg + shots[1]!.dmg, shots });
    expect((reportOf(sent, 2).taken as Line[])[0]).toEqual({ from: NEW, hits: 2, health: shots[0]!.dmg + shots[1]!.dmg, shots });
  });

  it('a takeOver onto an id that already holds rows: the moved (earlier) shots first, then those already there (review nit 1)', () => {
    const { room, hit, round } = bare();
    const NEW = 11;
    hit(1, 2, 0, 3);                                                         // 1's hit, before the reconnect
    (room as unknown as { damageTook(a: number, v: number, h: number, s?: { part: number | null; weapon: string }): void })
      .damageTook(NEW, 2, 1, { part: 5, weapon: 'later' });                // an entry of NEW already in 2's rows
    room.hello(NEW, new Client(), { type: 'hello', version: PROTOCOL_VERSION, name: 'P1', map: 'MP99', session: 'tab1'.padEnd(22, '_') }, `10.0.0.${1}`);
    expect(room.player(1)).toBeUndefined();
    const line = (reportOf(round(), 2).taken as (Line & { from: number })[]).find((t) => t.from === NEW)!;
    expect(line.shots!.map((s) => s.part)).toEqual([0, 5]);
  });

  it('a leaver\'s shots move with his rows to the departed id: his opponent\'s line still lists them (review nit 4)', () => {
    const { room, hit, round } = bare();
    hit(2, 1, 1, 6);
    room.leave(2);
    expect(room.player(2)).toBeUndefined();
    const taken = reportOf(round(), 1).taken as (Line & { from: number })[];
    expect(taken).toHaveLength(1);
    expect(taken[0]!.from).toBeLessThan(0);
    expect(taken[0]!.shots).toEqual([{ part: 1, dmg: dmgTrack().hit(1, 6), weapon: DEFAULT_RIFLE.name }]);
  });

  it('a round\'s start clears the shots with the books', () => {
    const { room, hit, round } = bare();
    hit(1, 2, 0, 3);
    (room as unknown as { resetDamage(): void }).resetDamage();
    hit(1, 2, 3, 1);
    expect((reportOf(round(), 1).dealt as Line[])[0]!.shots!.map((s) => s.part)).toEqual([3]);
  });
});
