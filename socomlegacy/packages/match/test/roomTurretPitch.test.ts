import { beforeAll, describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { FsAssetSource } from '@s2u/archive/node';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { encodeCommands, loadKitSource, PROTOCOL_VERSION, simKitsFromBytes, simMapFromBytes, TICK_HZ, type KitSource, type LookContext, type ServerEvent } from '../../viewer/src/sim';
import { LOOK_KIT_LEAD_PLACEHOLDER, LOOK_RATE_MAX_ADAPTATION, lookAllowance } from '../../viewer/src/net/lookGate';
import { Room, type Conn } from '../src/room';
import { forkSimMap } from '../src/server';

/**
 * The room's look limit follows the gun a player holds (TURRET_RATE_UNITS_READING; research 215 section 4): the pitch at
 * RATES PITCH from the mount, for `LOOK_KIT_LEAD_PLACEHOLDER` commands past a release (a page a round trip behind still
 * turns at the gun's), then on foot again. Crossroads' first turret, over the fixtures.
 */
const FIXTURES = process.env.S2U_TEST_FIXTURES ? resolve(process.env.S2U_TEST_FIXTURES) : resolve(import.meta.dirname, '../../../test-fixtures');
const MP72 = fixture('RUN/MP72.ZDB'), READY = MP72 !== null && fixture('RUN/READERC.ZAR') !== null && fixture('RUN/ZWEAPON.ZAR') !== null;
class Client implements Conn { readonly events: ServerEvent[] = []; send(f: Uint8Array | string): void { if (typeof f === 'string') this.events.push(JSON.parse(f) as ServerEvent); } close(): void {} }

describe.skipIf(!READY)(`the look limit on a gun${READY ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  let kits: KitSource;
  beforeAll(async () => { kits = (await loadKitSource(new FsAssetSource(FIXTURES)))!; }, 120_000);
  it('is the gun\'s from the mount, stays for the lead after the release, then is the foot\'s', () => {
    let now = 0;
    const room = new Room(forkSimMap(simMapFromBytes(MP72!, 'RUN/MP72.ZDB', kits)), null, { now: () => now, random: () => 0.5, launchCountdownS: 0, roundSeconds: 60 }, null, simKitsFromBytes(kits, MP72!));
    for (const id of [1, 2]) room.hello(id, new Client(), { type: 'hello', version: PROTOCOL_VERSION, name: '', map: 'MP72' }, `10.0.0.${id}`, {});
    room.step();
    const step = (n = 1): void => { for (let i = 0; i < n; i++) {
      for (const id of [1, 2]) { const p = room.player(id)!; room.binary(id, encodeCommands({ viewTick: room.tick, commands: [{ seq: p.sim.seq + 1, forward: 0, right: 0, yaw: id === 1 ? 0 : p.sim.walker.state.yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 }] })); }
      now += 1000 / TICK_HZ; room.step();
    } };
    const p = room.player(1)!, inner = p as unknown as { mounted: number | null; seatOff: number | null; sim: { seq: number; lookContext: (w: 0 | 1) => LookContext } };
    p.sim.walker.place(600.394, 50, 1608); p.sim.allowSnap(); step(10);
    const pitch = (): number => lookAllowance(1, { ...inner.sim.lookContext(0), kickRate: 0 }).pitch;
    const foot = pitch(), more = LOOK_RATE_MAX_ADAPTATION.pitch * 0.5 / TICK_HZ * 180 / Math.PI;
    room.text(1, { type: 'mount', seq: p.sim.seq, turret: 1 }); step(5);
    expect(inner.mounted, 'the control: mounted').toBe(1);
    expect(pitch() - foot).toBeCloseTo(more, 9);
    while (inner.seatOff !== null && inner.sim.seq < inner.seatOff) step();
    room.text(1, { type: 'dismount', seq: p.sim.seq, turret: 1 }); step(2);
    expect(inner.mounted, 'the control: let go').toBeNull();
    expect(pitch() - foot).toBeCloseTo(more, 9);
    step(LOOK_KIT_LEAD_PLACEHOLDER + 2);
    expect(pitch()).toBeCloseTo(foot, 9);
  });
});
