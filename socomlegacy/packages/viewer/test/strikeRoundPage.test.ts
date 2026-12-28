// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { readKitTable, type Grid } from '@s2u/scene';
import { GrenadeThrower } from '../src/grenade';
import type { PlaySnapshot } from '../src/walk';

/**
 * LANE SUJO-FINISH item (a) (LATER 1861; SIMULATION track, what the page draws; a dev-disc test of the page's records,
 * not a render): the air strike's round on Sujo and Enowapi. The room names it by the arsenal's own spelling of
 * `exploding_fuel` (match `src/room.ts` `sceneWeapon`: the command's weapon matched case aside over
 * `KitTable.arsenal.byName`) in its `sceneRound`, which the page hands on (`../src/netPage.ts` 'sceneRound' ->
 * `../src/matchThrow.ts` `grenade.fireScene`). The page must find that name among the records it holds (`matchThrow` hands
 * `KitTable.rounds` to `setRounds`), or the strike's explosion -- its effect and its sound -- is drawn nowhere while the
 * room deals the blast (v0.4.42's known issue said 'the explosions do not go off yet'). Pinned: it finds it, and explodes
 * that record's own effect at the point. Held at agent/next 752917403e when written: no code changed.
 */
const ZWEAPON_ZAR = [resolve(dirname(fileURLToPath(import.meta.url)), '../../../public/maps/RUN/ZWEAPON.ZAR'),
  ...(process.env.SOCOM_DISC ? [resolve(process.env.SOCOM_DISC, 'RUN/ZWEAPON.ZAR')] : [])].find((p) => existsSync(p));

const snap = (): PlaySnapshot => ({
  feet: [100, 50, 200], yaw: 90, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand', landing: null, jumps: 0,
} as PlaySnapshot);
const run = (g: GrenadeThrower, seconds: number): void => { for (let t = 0; t < seconds; t += 1 / 60) g.update(1 / 60); };

describe.skipIf(!ZWEAPON_ZAR)(`the air strike's round on the page (the disc's kit table${ZWEAPON_ZAR ? '' : ': zweapon.rdr absent, set SOCOM_DISC -- skipped'})`, () => {
  let table!: ReturnType<typeof readKitTable>;
  beforeAll(() => { table = readKitTable(new Uint8Array(readFileSync(ZWEAPON_ZAR!))); });

  it("fireScene with the room's name for exploding_fuel explodes that round's own record, its effect at the point", () => {
    const kind = [...table.arsenal.byName.keys()].find((n) => n.toLowerCase() === 'exploding_fuel');
    expect(kind, "the arsenal's exploding_fuel").toBeDefined();
    const round = [...table.rounds.values()].find((r) => r.record.name === kind)
      ?? [...(table.throwables?.values() ?? [])].find((t) => t.record.name === kind);
    expect(round, `a projectile record named ${kind}`).toBeDefined();
    expect(round!.record).toMatchObject({ explosionDamage: 8, explosionRadius: 150 });   // as the room's blast reads it
    const effects: [string, number[]][] = [];
    const booms: { item: string; pos: number[]; anim: string }[] = [];
    const g = new GrenadeThrower({ grid: (): Grid | null => null, snapshot: snap, view: () => 'third' });
    g.setEffectPlayer((anim, at) => { effects.push([anim, [...at.position]]); return true; });
    g.on('explode', (e) => booms.push({ item: e.item, pos: [...e.pos], anim: e.anim }));
    g.setRecords(table.throwables?.values() ?? []);              // as `../src/matchThrow` hands them
    g.setRounds([...table.rounds.values()]);
    g.fireScene(kind!, [375, 52, 1413.79]);                       // SUJO-STRIKE-r0004's Whiskey round
    run(g, 0.2);
    expect(booms).toEqual([{ item: kind, pos: [375, 52, 1413.79], anim: round!.record.explosionAnim }]);
    expect(effects).toEqual([[round!.record.explosionAnim, [375, 52, 1413.79]]]);
  });
});
