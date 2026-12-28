// @vitest-environment jsdom
// Split from lobbyArmory.test.ts: these cases read the match server's room composition (match/src/forgeSimMap.ts), which
// is not published, so the public export drops this file and keeps lobbyArmory.test.ts whole.
import { afterEach, describe, expect, it } from 'vitest';
import {
  armoryTypeAllowed, ITEM, type CollisionOwner, type GridParams, type Loadout, type SpawnSlot, type WorldPoly,
} from '@s2u/scene';
import { Armory } from '../../src/armory';
import type { ArmoryData } from '../../src/armoryData';
import { equipmentLimitKit, equipmentLimitValves } from '../../src/equipmentLimit';
import type { SimKits } from '../../src/loadout';
import { simMapOfLoaded } from '../../src/net/loopback';
import { packGround, PROTOCOL_VERSION, type ServerEvent } from '../../src/sim';
import { EMPTY_ARSENAL, mapWithArsenal } from '../../src/forge/arsenalSetting';
import type { ArsenalSetting, CharacterRoster } from '../../src/forge/layout';
import { withRoster, type RosterMap } from '../../src/forge/rosterSetting';
import { lobbyArmoryOver } from '../../src/forge/match';
import { ForgeLobbyArmory } from '../../src/forge/lobby/lobbyArmory';
import { Room, type Conn } from '../../../match/src/room';
import { forgeRoomKits, forgeRoomRoster } from '../../../match/src/forgeSimMap';
import { fakeArmory, KITS, MAP, rosterData, setting } from './lobbyArmoryHarness';

afterEach(() => { document.body.innerHTML = ''; localStorage.clear(); });

// ---- the agreement the hold asks for: the window's offered kit against the room's own ------------------------------

const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
function flat() {
  const floor: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
  };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
  const slot = (index: number): SpawnSlot => ({ side: 0, index, position: [-100, 0, index * 50], onFloor: true, step: 2, facing: [1, 0], loc: { map: 0, x: 0, z: 0 } });
  return { path: 'RUN/MP99.ZDB', name: 'FLAT', ground: packGround(PARAMS, [floor], owners), slots: [0, 1, 2, 3].map(slot), respawns: [slot(0)], doors: [] };
}

/**
 * The room's side: `forgeRoomKits` (what `MatchServer.makeForgeRoom` lays over the base's kits: `arsenalWith`), then a
 * real `Room` built with them and the lobby's `eqLimit` (as `ForgeGame.roomOptions` passes it), its own answer to a type
 * request (`loadout`, no picks: the kit `Room.typeKit` gives -- `typeLoadout` of the type, then `equipmentLimitKit` over the
 * room's valves).
 */
function roomKit(layout: ArsenalSetting, eqLimit: number, type: number): number[] {
  const kits = forgeRoomKits(KITS, { settings: { arsenal: layout } }).kits;
  const room = new Room(simMapOfLoaded(flat()), null, { now: () => 0, random: () => 0.5, rules: 'classic', ...(eqLimit ? { eqLimit } : {}) }, null, kits);
  const got: ServerEvent[] = [];
  const conn: Conn = { send: (f) => { if (typeof f === 'string') got.push(JSON.parse(f) as ServerEvent); }, close: () => undefined };
  room.hello(2, conn, { type: 'hello', version: PROTOCOL_VERSION, name: 'T', map: 'MP99' }, '192.0.2.1', { side: 'seal' });   // the SEAL seat the window opens for
  expect(room.player(2)!.team).toBe('seal');
  room.text(2, { type: 'loadout', picks: [], char: type });
  const answer = got.filter((e): e is Extract<ServerEvent, { type: 'loadout' }> => e.type === 'loadout').at(-1)!;
  expect([answer.refused, answer.char]).toEqual([null, type]);
  return [...answer.kit];
}

/**
 * The window's side: the page's step (`mapWithArsenal`, page.ts's lobby `armoryData`), the data's roster and world over
 * it (`lobbyArmoryOver`, R2-2), the window opened with the lobby's EQlimit (`ForgeLobbyArmory`, R2-1) on the real screen
 * (`Armory.setData` / `setWorld`: `refreshContext` sorts the side's roster by index and runs `equipmentLimitKit` over the
 * world's valves) -- read back as the context's kits.
 */
async function windowKits(layout: ArsenalSetting, eqLimit: number): Promise<{ kits: number[][]; valves: ReadonlyMap<string, number>; eqLimit: number }> {
  const map = mapWithArsenal({ path: 'RUN/MP99.ZDB', archive: 'MP99', arsenal: KITS }, layout).map;
  let real: Armory | null = null;
  const f = fakeArmory();
  const a = new ForgeLobbyArmory({
    doc: document, source: () => ({ data: Promise.resolve(lobbyArmoryOver(rosterData(), map.arsenal)), side: 'seal', send: () => undefined }),
    map: () => 'mp99', names: () => ({ game: 'G', room: '' }), closed: () => undefined, paint: null, clock: () => 0, eqLimit: () => eqLimit,
    make: (d) => {
      real = new Armory(d);
      const stand = f.make(d);
      return { ...stand, setData: (x) => { real!.setData(x); }, setWorld: (w) => { real!.setWorld(w); stand.setWorld(w); } };
    },
  });
  expect(await a.open()).toBe(true);
  const ctx = (real as Armory | null)!.context()!;
  return { kits: ctx.kits.map((k) => [...k]), valves: ctx.valves, eqLimit: ctx.eqLimit };
}

describe('FN-1a fix 2: the kit the lobby window offers a type is the kit the room gives it (a valve override, a pick, EQlimit)', () => {
  // The SEALs may pick the AK-47 (its valve opened to them) and take it as their primary: a pick the window must show.
  const layout = setting({ valves: { Enable_ak47: 9 }, kits: { seal: [{ slot: 0, id: 58 }], terrorist: [] } });

  it('RED: EQlimit 1 (pistols): each SEAL type offered the room kit, the screen restriction on (valves rewritten, mode 1)', async () => {
    const w = await windowKits(layout, 1);
    for (const type of [0, 1]) expect(w.kits[type], `type ${type}`).toEqual(roomKit(layout, 1, type));
    expect(w.eqLimit).toBe(1);
    expect(w.valves.get('Enable_ak47')).toBe(equipmentLimitValves(new Map([['Enable_ak47', 9]]), 1).get('Enable_ak47'));
  });

  it('RED: EQlimit 4 (no bombs keeps the primary): the laid-over AK-47 is offered, as the room gives it', async () => {
    const w = await windowKits(layout, 4);
    for (const type of [0, 1]) expect(w.kits[type], `type ${type}`).toEqual(roomKit(layout, 4, type));
    expect(w.kits[0]![0]).toBe(58);
    expect(w.kits[0]).toEqual([...equipmentLimitKit([58, 15, 121, 126, 194] as unknown as Loadout, new Map(), 'seal', 4)]);
  });

  it('RED: no EQlimit: the laid-over kit itself, as the room gives it', async () => {
    const w = await windowKits(layout, 0);
    for (const type of [0, 1]) expect(w.kits[type], `type ${type}`).toEqual(roomKit(layout, 0, type));
    expect(w.kits).toEqual([[58, 15, 121, 126, 194], [58, 15, 126, 126, 194]]);
  });
});

// ---- FN-1b R4: with a roster, the window offers the columns and the kits the room accepts and gives -------------------

/*
 * FN-1b (simulation track; research 425): the layout's roster (`settings.characters`, a browser adaptation) is lent by the
 * room (`forgeRoomRoster`: each column its donor map's type, before the arsenal), so the lobby's window must offer exactly
 * the columns the room accepts (`armoryTypeAllowed` over the room's kits: the side's column count and the fourth's gate)
 * and, for each, the kit the room's `typeKit` gives -- under the arsenal and the equipment limit too. The window's side:
 * the page's own composition (`withRoster`, then `mapWithArsenal`, as page.ts's lobby `armoryData` composes it), the data
 * over it (`lobbyArmoryOver` with the roster: each named side's characters follow the composed kits by column -- type,
 * character, loadout -- a column the base has keeping its portrait and caption, one past the base's showing none), the
 * real screen. The room's side: `forgeRoomRoster`, `forgeRoomKits`, a real `Room` with the EQlimit, its `loadout` answer.
 * The two share the column rule (`rosterLending`), `arsenalWith` and `equipmentLimitKit`; the remap into the ARMORY's data,
 * the screen's columns and the room's type gate are each side's own. At the RED commit `lobbyArmoryOver` takes no roster:
 * a lent column's kit is declined (another type at that index) and the window offers the base's columns -- every RED case
 * fails on its assertions.
 */
const DONOR_KITS = {
  ...KITS,
  map: {
    ...MAP,
    kits: {
      seal: [{ type: 'Seal1', character: 'mp98_seal1', loadout: [54, 15, 121, 121, 194] as unknown as Loadout },
        { type: 'Seal2', character: 'mp98_seal2', loadout: [54, 15, 126, 121, 194] as unknown as Loadout },
        { type: 'Seal3', character: 'mp98_seal3', loadout: [54, 15, 126, 126, 126] as unknown as Loadout }],
      terrorist: [{ type: 'Terrorist1', character: 'mp98_terr1', loadout: [58, 5, 158, 158, 126] as unknown as Loadout },
        { type: 'Terrorist2', character: 'mp98_terr2', loadout: [58, 5, 121, 158, 194] as unknown as Loadout }],
    },
  },
} as unknown as SimKits;
/** A seal side with fewer columns than the base (1 of 2), lent; a Terrorist side with more (2 of 1), one lent, one the base's. */
const ROSTER: CharacterRoster = { seal: [{ map: 'MP98', index: 2 }], terrorist: [{ map: 'MP98', index: 1 }, { map: 'MP99', index: 0 }] };
const C4_PICK = setting({ valves: { Enable_c4: 9 }, kits: { seal: [{ slot: 4, id: ITEM.C4 }], terrorist: [{ slot: 4, id: ITEM.C4 }] } });

/** The room's kits for the layout: the roster, then the arsenal (`MatchServer.makeForgeRoom`'s order). */
function roomKitsOf(arsenal: ArsenalSetting): SimKits | null {
  const layout = { base: { kind: 'map' as const, archive: 'MP99' }, settings: { characters: ROSTER, arsenal } };
  const lent = forgeRoomRoster(KITS, layout, (s) => (s === 'MP98' ? { kits: DONOR_KITS } : null));
  expect(lent.notes).toEqual([]);
  return forgeRoomKits(lent.kits, layout).kits;
}

/** A real `Room` over those kits and the EQlimit, a seat of `side`: its `loadout` answer for each type it accepts. */
function roomOffers(arsenal: ArsenalSetting, eqLimit: number, side: 'seal' | 'terrorist'): { allowed: boolean[]; kits: number[][] } {
  const kits = roomKitsOf(arsenal);
  const room = new Room(simMapOfLoaded(flat()), null, { now: () => 0, random: () => 0.5, rules: 'classic', ...(eqLimit ? { eqLimit } : {}) }, null, kits);
  const got: ServerEvent[] = [];
  const conn: Conn = { send: (f) => { if (typeof f === 'string') got.push(JSON.parse(f) as ServerEvent); }, close: () => undefined };
  room.hello(2, conn, { type: 'hello', version: PROTOCOL_VERSION, name: 'T', map: 'MP99' }, '192.0.2.1', { side });
  expect(room.player(2)!.team).toBe(side);
  const allowed = [0, 1, 2, 3].map((i) => armoryTypeAllowed(kits!.map, side, i));
  const out: number[][] = [];
  allowed.forEach((ok, type) => {
    if (!ok) return;
    room.text(2, { type: 'loadout', picks: [], char: type });
    const answer = got.filter((e): e is Extract<ServerEvent, { type: 'loadout' }> => e.type === 'loadout').at(-1)!;
    expect([answer.refused, answer.char]).toEqual([null, type]);
    out.push([...answer.kit]);
  });
  return { allowed, kits: out };
}

/** The window's offer: the page's composition, the data over it with the roster, the real screen opened for `side`. */
async function windowOffers(arsenal: ArsenalSetting, eqLimit: number, side: 'seal' | 'terrorist') {
  const pageLib = (archive: string, kits: SimKits): RosterMap => ({ archive, textures: {}, textureFlags: {}, arsenal: kits });
  const rostered = withRoster({ ...pageLib('MP99', KITS), path: 'RUN/MP99.ZDB' }, ROSTER, (s) => (s === 'MP98' ? pageLib('MP98', DONOR_KITS) : null));
  expect(rostered.refused).toEqual([]);
  const map = mapWithArsenal(rostered.map, arsenal).map;
  const data = (lobbyArmoryOver as (d: ArmoryData, a: SimKits | null | undefined, r?: CharacterRoster | null) => ArmoryData)(rosterData(), map.arsenal, ROSTER);
  let real: Armory | null = null;
  const f = fakeArmory();
  const a = new ForgeLobbyArmory({
    doc: document, source: () => ({ data: Promise.resolve(data), side, send: () => undefined }),
    map: () => 'mp99', names: () => ({ game: 'G', room: '' }), closed: () => undefined, paint: null, clock: () => 0, eqLimit: () => eqLimit,
    make: (d) => {
      real = new Armory(d);
      const stand = f.make(d);
      return { ...stand, setData: (x) => { real!.setData(x); }, setWorld: (w) => { real!.setWorld(w); stand.setWorld(w); } };
    },
  });
  expect(await a.open()).toBe(true);
  const ctx = (real as Armory | null)!.context()!;
  const columns = Math.min(4, ctx.kits.length);
  return { data, allowed: [0, 1, 2, 3].map((i) => i < columns && (i < 3 || ctx.fourthOpen)), kits: ctx.kits.map((k) => [...k]) };
}

describe('FN-1b R4: with a roster the lobby window offers exactly the columns and kits the room accepts and gives', () => {
  for (const [name, arsenal, eqLimit] of [
    ['no arsenal pick, no EQlimit', EMPTY_ARSENAL, 0],
    ['an arsenal pick (C4 in slot 5 on both sides)', C4_PICK, 0],
    ['an arsenal pick under EQlimit 1 (pistols)', C4_PICK, 1],
  ] as const) {
    for (const side of ['seal', 'terrorist'] as const) {
      it(`RED: ${name}, a ${side} seat -- the window columns and each column kit are the room own`, async () => {
        const room = roomOffers(arsenal, eqLimit, side);
        const w = await windowOffers(arsenal, eqLimit, side);
        expect(w.allowed).toEqual(room.allowed);
        expect(w.kits).toEqual(room.kits);
      });
    }
  }

  it('RED: a lent column follows the composed kit (type, character, loadout); its portrait the base column own; one past the base shows none', async () => {
    const { data } = await windowOffers(EMPTY_ARSENAL, 0, 'terrorist');
    const of = (side: 'seal' | 'terrorist') => data.roster!.characters.filter((c) => c.side === side).sort((x, y) => x.index - y.index);
    expect(of('seal').map((c) => [c.index, c.type, c.character, c.column])).toEqual([[0, 'Seal3', 'mp98_seal3', 'Seal2']]);
    expect(of('terrorist').map((c) => [c.index, c.type, c.character, c.column, c.portrait])).toEqual([
      [0, 'Terrorist2', 'mp98_terr2', 'Terr1', null], [1, 'Terrorist1', 'mp99_terr1', 'Terr2', null],
    ]);
  });

  it('CONTROL: with no roster the data is as FN-1a left it (the roster itself with no override)', () => {
    const d = rosterData();
    const over = lobbyArmoryOver as (x: ArmoryData, a: SimKits | null | undefined, r?: CharacterRoster | null) => ArmoryData;
    expect(over(d, KITS, null).roster).toBe(d.roster);
    expect(over(d, KITS, { seal: [], terrorist: [] }).roster).toBe(d.roster);
  });
});
