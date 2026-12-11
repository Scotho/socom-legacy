import { describe, expect, it } from 'vitest';
import type { CombatReport } from '../../viewer/src/net/protocol';
import { damagePoints } from '../../viewer/src/net/damagePoints';
import { DAMAGE_REPORT_SHOTS_CAP } from '../src/room';
import { BONES_ABSENT, fight, SHOTGUN_KIT, type Fight } from './helpers/shotFights';

/**
 * LATER 1915 (the owner's R239: "1 shot = 1 hit, and each bone box that shot hits still gets the damage detail breakdown
 * per bone box but the number of tracked hits only relates to each shot in the ui"; R240: (1) `hits` changes meaning to
 * SHOTS on the same wire field, additive and optional at protocol 19, no bump; (2) a grenade's direct impact and its own
 * blast are ONE shot). PRODUCT TRACK, part of `DAMAGE_REPORT_ADAPTATION` -- a browser adaptation with no original; what
 * the game does is THE GUARD's (`roomDamageReportShotGuard.test.ts`). Here: a damage report line's `hits` counts trigger
 * shots -- a rifle round, a shotgun pull, an explosion (a launched round's flight: its impact and its blast) -- and each
 * shot's `boxes` the parts it struck, grouped by part (`n` the pellets or fragments there, absent for one), each part's
 * DMG its share of the shot's. A shot that struck one part once keeps today's `{ part, dmg, weapon }` alone.
 */

type Box = { part: number; dmg: number; n?: number };
type Shot = { part: number | null; dmg: number; weapon: string; boxes?: Box[] };
type Line = { hits: number; health: number; shots?: Shot[] };
type DealtLine = Line & { to: number };

/** The attacker's dealt line to `to` in his round report as the room sends it. */
const dealt = (s: Fight, attacker: number, to: number): DealtLine => (s.reports().get(attacker)!.dealt as DealtLine[]).find((d) => d.to === to)!;
/** Each applied combat report's DMG points (`damagePoints` of its six parts before and after), in order. */
const appliedPoints = (s: Fight, c: number): number[] => s.applied(s.c[c]!).map((e: CombatReport) => damagePoints(e.healthBefore!, e.healthAfter!));
/** The HUD bar's weight of a part (`damagePoints`' `barHealth`: the head x 3, every other part x 1). */
const weight = (part: number): number => (part === 0 ? 3 : 1);
/** A part's own fall on the HUD bar between two health arrays, in DMG points (194 the bar's full weighted health). */
const partFall = (before: readonly number[], after: readonly number[], part: number): number =>
  (weight(part) * (Math.max(0, before[part]!) - Math.max(0, after[part]!)) / 194) * 100;

describe('LATER 1915: the damage board counts trigger shots, each with its bone boxes (DAMAGE_REPORT_ADAPTATION)', () => {
  it.skipIf(BONES_ABSENT)('a rifle round through a limb and the trunk: one hit, one shot, two boxes (LARM, BODY), health their sum', () => {
    const s = fight([[0, 0, 0], [200, 0, 0]], undefined, undefined, { bones: true });
    s.turn(2, 90);
    s.face(1, [200, 13, 0]); s.shoot(1, [200, 13, 0]);
    const [arm, trunk] = appliedPoints(s, 0);
    const line = dealt(s, 1, 2);
    expect(line.hits).toBe(1);
    expect(line.shots).toHaveLength(1);
    expect(line.shots![0]).toEqual({ part: null, dmg: line.health, weapon: 'M4A1', boxes: [{ part: 2, dmg: arm }, { part: 3, dmg: trunk }] });
    expect(line.health).toBeCloseTo(arm! + trunk!, 9);
  });

  it('a shotgun pull: one hit, the pellets\' boxes grouped by part in the order first struck, with their count', () => {
    const s = fight([[0, 0, 0], [100, 0, 0]], SHOTGUN_KIT);
    s.face(1, [100, 12, 0]); s.shoot(1, [100, 12, 0], 4);
    const [report] = s.applied(s.c[0]!, 'fire');
    const parts = report!.hitLocations!.map((h) => h.part);
    expect(parts).toEqual([3, 0, 0, 2, 2, 4]);                       // the guard's pull: six pellets on four parts
    const line = dealt(s, 1, 2);
    expect(line.hits).toBe(1);
    expect(line.shots).toHaveLength(1);
    const shot = line.shots![0]!;
    expect(shot.part).toBeNull();
    expect(shot.dmg).toBe(line.health);
    expect(shot.boxes!.map((b) => [b.part, b.n])).toEqual([[3, undefined], [0, 2], [2, 2], [4, undefined]]);
    for (const b of shot.boxes!) expect(b.dmg).toBeCloseTo(partFall(report!.healthBefore!, report!.healthAfter!, b.part), 9);
    expect(shot.boxes!.reduce((n, b) => n + b.dmg, 0)).toBeCloseTo(shot.dmg, 9);
  });

  it('a 3-round burst: three hits, three shots, each one box (today\'s shape)', () => {
    const s = fight([[0, 0, 0], [300, 0, 0]]);
    s.face(1, [300, 3, 0]);
    for (let i = 0; i < 3; i++) { s.shoot(1, [300, 3, 0]); s.drive(1, 0.5); }
    const points = appliedPoints(s, 0);
    expect(points).toHaveLength(3);
    const line = dealt(s, 1, 2);
    expect(line.hits).toBe(3);
    expect(line.shots!.map((x) => Object.keys(x).sort())).toEqual([0, 1, 2].map(() => ['dmg', 'part', 'weapon']));
    expect(line.shots!.map((x) => x.dmg)).toEqual(points);
  });

  it('a LAW HEAT\'s direct impact and its own blast on one victim: one hit (R240 (2)), the impact\'s box and the fragments\'', () => {
    const s = fight([[300, 0, 0], [0, 0, 0]]);
    s.room.player(1)!.health.armour[3] = 0;                           // the trunk bare: the impact itself takes health (the guard's own fight: the armour took it)
    s.raise(2);
    const at = s.feet(1);
    s.rocket(2, [at[0], at[1] + 10, at[2]]);
    s.run(3);
    const [impact, blast] = s.applied(s.c[1]!);
    expect([impact!.request, impact!.part, blast!.request]).toEqual(['impact', 3, 'blast']);
    expect(appliedPoints(s, 1).every((x) => x > 0)).toBe(true);       // both took health: two applications booked
    const line = dealt(s, 2, 1);
    expect(line.hits).toBe(1);
    expect(line.shots).toHaveLength(1);
    const shot = line.shots![0]!;
    expect(shot.weapon).toBe('LAW HEAT');
    expect(shot.dmg).toBeCloseTo(line.health, 9);
    // grouped by part: the impact's trunk first, the fragments after it (those on the trunk counted into its box)
    const parts = [3, ...blast!.hitLocations!.map((h) => h.part)];
    const order = [...new Set(parts)];
    expect(shot.boxes!.map((b) => [b.part, b.n ?? 1])).toEqual(order.map((p) => [p, parts.filter((q) => q === p).length]));
    expect(shot.boxes![0]!.dmg).toBeGreaterThan(damagePoints(impact!.healthBefore!, impact!.healthAfter!) - 1e-9);
    expect(shot.boxes!.reduce((n, b) => n + b.dmg, 0)).toBeCloseTo(shot.dmg, 9);
  });

  it('one explosion over two victims: one hit on each line, each line its own fragments\' boxes', () => {
    const s = fight([[0, 0, 0], [40, 0, 0], [0, 0, 600], [-600, 0, 0], [0, 0, 40]]);
    s.drive(1, 0.2); s.drop(1);
    s.room.player(1)!.sim.walker.place(-600, 20, 300);
    s.run(3.3);
    for (const to of [2, 5]) {
      const line = dealt(s, 1, to);
      expect(line.hits).toBe(1);
      expect(line.shots).toHaveLength(1);
      expect(line.shots![0]!.part).toBeNull();
      expect(line.shots![0]!.boxes!.length).toBeGreaterThan(1);
      expect(line.shots![0]!.boxes!.reduce((n, b) => n + b.dmg, 0)).toBeCloseTo(line.health, 9);
    }
  });

  it('the wire: hits = shots; boxes optional (a one-box shot has none); no shot key in any frame; an old-shape reader stays consistent', () => {
    const s = fight([[0, 0, 0], [100, 0, 0], [0, 0, 600], [300, 0, 0]], SHOTGUN_KIT);
    s.face(1, [100, 12, 0]); s.shoot(1, [100, 12, 0], 4);
    s.drive(1, 1);
    s.shoot(1, [100, 12, 0], 4);
    const reports = s.reports();
    for (const c of s.c) {
      for (const f of c.frames) {
        expect(f).not.toMatch(/"shot"\s*:/);                            // the private key: never a field on the wire
        const ev = JSON.parse(f) as { type: string; taken?: Line[]; dealt?: Line[] };
        if (ev.type !== 'damageReport') continue;
        for (const line of [...ev.taken!, ...ev.dealt!]) {
          expect(line.shots!.length).toBe(Math.min(line.hits, DAMAGE_REPORT_SHOTS_CAP));
          for (const shot of line.shots!) {
            expect(Object.keys(shot).every((k) => ['part', 'dmg', 'weapon', 'boxes'].includes(k))).toBe(true);
            for (const b of shot.boxes ?? []) expect(Object.keys(b).every((k) => ['part', 'dmg', 'n'].includes(k))).toBe(true);
            // an old page copies part, dmg and weapon alone (netPage before LATER 1915): a shot line each, no box lost from the figure
            const old = { part: shot.part, dmg: shot.dmg, weapon: shot.weapon };
            expect(old.dmg).toBeCloseTo(shot.boxes ? shot.boxes.reduce((n, b) => n + b.dmg, 0) : shot.dmg, 9);
          }
        }
      }
    }
    const line = (reports.get(1)!.dealt as DealtLine[]).find((d) => d.to === 2)!;
    expect(line.hits).toBe(2);                                         // two pulls, two shots
    expect(line.shots).toHaveLength(2);
  });
});

describe('LATER 1915: the book\'s shot rule (`damageTook`), by its private key', () => {
  type Took = (a: number, v: number, h: number, s?: { part: number | null; weapon: string; key?: string }) => void;
  const bare = () => {
    const s = fight([[0, 0, 0], [100, 0, 0], [0, 0, 600], [300, 0, 0]]);
    const took: Took = (a, v, h, x) => (s.room as unknown as { damageTook: Took }).damageTook.call(s.room, a, v, h, x);
    return { s, took };
  };

  it(`the cap: ${DAMAGE_REPORT_SHOTS_CAP + 1} shots of two boxes each list the latest ${DAMAGE_REPORT_SHOTS_CAP}, hits ${DAMAGE_REPORT_SHOTS_CAP + 1}`, () => {
    const { s, took } = bare();
    for (let i = 0; i < DAMAGE_REPORT_SHOTS_CAP + 1; i++) { took(1, 2, 1, { part: 2, weapon: 'w', key: `k${i}` }); took(1, 2, 2, { part: 3, weapon: 'w', key: `k${i}` }); }
    const line = dealt(s, 1, 2);
    expect(line.hits).toBe(DAMAGE_REPORT_SHOTS_CAP + 1);
    expect(line.health).toBe(3 * (DAMAGE_REPORT_SHOTS_CAP + 1));
    expect(line.shots).toHaveLength(DAMAGE_REPORT_SHOTS_CAP);
    for (const shot of line.shots!) expect(shot).toEqual({ part: null, dmg: 3, weapon: 'w', boxes: [{ part: 2, dmg: 1 }, { part: 3, dmg: 2 }] });
  });

  it('a key matches only the entry\'s LAST shot: another shot between, another victim, or no key at all books a new hit', () => {
    const { s, took } = bare();
    took(1, 2, 1, { part: 2, weapon: 'w', key: 'a' });
    took(1, 2, 1, { part: 3, weapon: 'w', key: 'b' });
    took(1, 2, 1, { part: 4, weapon: 'w', key: 'a' });               // 'a' is no longer the last: a new shot
    took(1, 4, 1, { part: 4, weapon: 'w', key: 'b' });               // another victim: his own line
    took(1, 2, 1, { part: 0, weapon: 'w' });                         // no key (a path that names none): its own hit
    took(1, 2, 1, { part: 0, weapon: 'w' });
    expect(dealt(s, 1, 2).hits).toBe(5);
    expect(dealt(s, 1, 4).hits).toBe(1);
  });

  it('one shot striking one part twice groups it: one box, its DMG summed, n 2', () => {
    const { s, took } = bare();
    took(1, 2, 1, { part: 2, weapon: 'w', key: 'a' });
    took(1, 2, 1.5, { part: 2, weapon: 'w', key: 'a' });
    took(1, 2, 2, { part: 3, weapon: 'w', key: 'a' });
    expect(dealt(s, 1, 2).shots).toEqual([{ part: null, dmg: 4.5, weapon: 'w', boxes: [{ part: 2, dmg: 2.5, n: 2 }, { part: 3, dmg: 2 }] }]);
  });

  it('a takeover carries the entry\'s last key: the same shot landing on after it still books one hit', () => {
    const { s, took } = bare();
    took(1, 2, 1, { part: 2, weapon: 'w', key: 'a' });
    (s.room as unknown as { rekeyDamage(o: number, n: number): void }).rekeyDamage(1, 11);
    took(11, 2, 2, { part: 3, weapon: 'w', key: 'a' });
    const line = (s.reports().get(2)!.taken as (Line & { from: number })[]).find((t) => t.from === 11)!;
    expect(line.hits).toBe(1);
    expect(line.shots).toEqual([{ part: null, dmg: 3, weapon: 'w', boxes: [{ part: 2, dmg: 1 }, { part: 3, dmg: 2 }] }]);
  });

  it('a later shot never rewrites one already sent: the report holds its own copy of a shot\'s boxes', () => {
    const { s, took } = bare();
    took(1, 2, 1, { part: 2, weapon: 'w', key: 'a' });
    took(1, 2, 1, { part: 3, weapon: 'w', key: 'a' });
    const book = s.book().get(2)!.get(1)!;
    const kept = book.shots[0] as Shot;
    const boxes = kept.boxes!;
    took(1, 2, 1, { part: 4, weapon: 'w', key: 'a' });
    expect(boxes).toHaveLength(2);
    expect((s.book().get(2)!.get(1)!.shots[0] as Shot).boxes).toHaveLength(3);
  });
});
