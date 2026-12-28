// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MessageChannel } from 'node:worker_threads';
import { describe, expect, it } from 'vitest';
import { readKitTable, sceneRoundOf, type KitTable } from '../src/arsenal';

const disc = process.env.SOCOM_DISC;
const have = !!disc && existsSync(resolve(disc, 'RUN/ZWEAPON.ZAR'));

/** Browser transport adaptation: both the viewer and Forge workers post a map's complete kit table. */
describe.skipIf(!have)('actual kit table worker transport (SOCOM_DISC required)', () => {
  it('clones the complete disc table without a callable property', () => {
    const table = readKitTable(readFileSync(resolve(disc!, 'RUN/ZWEAPON.ZAR')));
    const copied = structuredClone(table);
    expect(copied).toEqual(table);
    const expected = sceneRoundOf(table, 'RPG', 'RPG Ammo');
    expect(expected?.record).toMatchObject({ name: 'RPG', ammo: 'RPG Ammo', muzzleVelocity: 400, acceleration: 980 });
    expect(sceneRoundOf(copied, 'RPG', 'RPG Ammo')).toEqual(expected);
    expect(sceneRoundOf(copied, 'RPG', 'missing')).toBeNull();
  });

  it('keeps independent pair resolution through a worker message after its cache is populated', async () => {
    const table = readKitTable(readFileSync(resolve(disc!, 'RUN/ZWEAPON.ZAR')));
    const alternate = table.rounds.get(175)!.record.ammo;
    expect(alternate).not.toBe('RPG Ammo');
    const expected = sceneRoundOf(table, 'RPG', alternate);
    expect(expected?.record).toMatchObject({ name: 'RPG', ammo: alternate });
    const channel = new MessageChannel();
    try {
      const received = new Promise<KitTable>((accept, reject) => {
        channel.port2.once('message', accept);
        channel.port2.once('messageerror', reject);
      });
      channel.port1.postMessage(table);
      const copied = await received;
      expect(copied).toEqual(table);
      expect(sceneRoundOf(copied, 'RPG', alternate)).toEqual(expected);
      expect(sceneRoundOf(copied, 'RPG', 'RPG Ammo')?.record.ammo).toBe('RPG Ammo');
      expect(sceneRoundOf(copied, 'missing', alternate)).toBeNull();
    } finally {
      channel.port1.close(); channel.port2.close();
    }
  });
});
