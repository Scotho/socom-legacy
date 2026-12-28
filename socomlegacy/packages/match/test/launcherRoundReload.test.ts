import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ITEM, itemClass, type WeaponRecord } from '@s2u/scene';
import { rocketRoundOf } from '../../viewer/src/equipment';

/**
 * The online parity sweep's WK-6 (P18; product track, no behaviour change): every launched round of the retail kit table has one magazine (`NumMags` 1), and no carrier a `ReloadDelay`.
 *
 * The kit table as the disc's readers read it (`../../scene/test/golden/*.json`: `readArsenal` / `arsenalOf`'s items,
 * `readKitTable(...).records`, held to the disc by `scene/test/weaponTable.parity.test.ts`).
 */
const golden = <T>(name: string): T => JSON.parse(readFileSync(resolve(import.meta.dirname, '../../scene/test/golden', name), 'utf8')) as T;
const ITEMS = golden<{ items: { id: number; name: string; cls: string; mags: number }[] }>('arsenal-items.json').items;
const RECORDS = golden<{ records: Record<string, WeaponRecord> }>('weapon-records.json').records;

/**
 * The carriers: the launcher primaries a launcher round comes with (`@s2u/scene` arsenal `launcherFill` /
 * `dependentOf`: the M16A2-M203, M4A1-M203, MGL, M79, F2000) and the rocket launchers (`rocketRoundOf`: LAW, RPG-7).
 */
const CARRIERS = [ITEM.M16_203, ITEM.M4_203, ITEM.MGL, ITEM.M79, ITEM.F2000, ITEM.LAW, ITEM.RPG7] as const;

describe("WK-6 (P18): no launched round has a second magazine and no carrier a ReloadDelay", () => {
  it('every launcher round and rocket round in the kit table has NumMags <= 1 (retail: 1)', () => {
    const rounds = ITEMS.filter((i) => i.cls === 'launcherRound' || i.cls === 'rocketRound');
    expect(rounds.length).toBeGreaterThanOrEqual(12);              // ten launcher rounds and the two rockets on the retail disc
    expect(rounds.filter((i) => i.mags > 1).map((i) => `${i.id} ${i.name}: ${i.mags}`)).toEqual([]);
    for (const i of rounds) expect(itemClass(i.id), i.name).toBe(i.cls);
  });

  it('no carrier of a launched round has a ReloadDelay (the room reads the slot record\'s in reloadPress)', () => {
    expect(rocketRoundOf(ITEM.LAW)).not.toBeNull();
    expect(rocketRoundOf(ITEM.RPG7)).not.toBeNull();
    const delays = CARRIERS.map((id) => RECORDS[String(id)]).filter((r): r is WeaponRecord => r !== undefined)
      .filter((r) => (r.reloadDelay ?? 0) > 0).map((r) => `${r.id} ${r.name}: ${r.reloadDelay}`);
    expect(delays).toEqual([]);
    // the five launcher primaries are firearm records (the rocket launchers are not: held items, `p.held`)
    for (const id of [ITEM.M16_203, ITEM.M4_203, ITEM.MGL, ITEM.M79, ITEM.F2000]) expect(RECORDS[String(id)], String(id)).toBeDefined();
  });

  it('Room.reload names WK-6', () => {
    const room = readFileSync(resolve(import.meta.dirname, '../src/room.ts'), 'utf8');
    const body = room.slice(room.indexOf('  private reload(p: Player, seq: number): void {'), room.indexOf('    const record = p.records[w];\n    // NET-REFILL'));
    expect(body.length).toBeGreaterThan(0);
    expect(body).toMatch(/WK-6/);
  });
});
