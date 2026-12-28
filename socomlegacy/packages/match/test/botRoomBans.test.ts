import { describe, expect, it } from 'vitest';
import type { RdrNode } from '@s2u/archive';
import { arsenalOf, DEFAULT_RIFLE, HELD_SIDEARM, type GridParams, type KitTable, type Loadout, type SpawnSlot, type WeaponRecord, type WorldPoly } from '@s2u/scene';
import { groundGrid, packGround, PROTOCOL_VERSION, TICK_HZ, type SimKits, type SimMap } from '../../viewer/src/sim';
import { Room } from '../src/room';
import { MatchBots } from '../src/bots/matchBots';
import type { NavigationData } from '../src/bots/navigation';
import { seatAtSlots } from './helpers/slotPoses';

/**
 * ROOM-BANS (`ROOM_BANS_ADAPTATION`; research 463 §5), the review of #1112's table: "a bot's grenade limit: none" at the
 * room's level. A CPU in a room is kitted by `MatchBots` (`botLoadout` under the room's bans, then the room's own
 * `loadout` path: `typeKit` and the request's refusal), so what it spawns with is the room's word. A real Room and a real
 * `MatchBots`, botEquipmentLimit.test.ts's shape (a hand-built arsenal, synthetic fixtures, no disc): a Terrorist type
 * whose own kit carries three lethal slots (M67, HE, M67), the map's selectable list offering it no equipment but the two
 * lethal grenades (so every equipment pick a CPU's role makes, `botLoadout`, is a lethal one).
 * No bans: the type's three lethal slots, as before ROOM-BANS. The limit at 3: one lethal slot, the rest filled.
 */

const rec = (...pairs: [string, RdrNode][]): RdrNode[] => pairs.flatMap(([k, v]) => [k, Array.isArray(v) ? v : [v]]);
const weapon = (name: string, id: number): RdrNode[] => rec(
  ['InternalName', name], ['DisplayName', name.toUpperCase()], ['ID', String(id)], ['NumMags', '3'], ['Ammo_Capacity', '30'],
  ['AMMO_TYPES', [rec(['NAME', '5.56 x 45mm'])]], ['ModelName', name.toLowerCase()], ['IconTextureName', `${name}_icon.tif`],
);
const zweapon: RdrNode = [
  'ZAMMO', [rec(['InternalName', '5.56 x 45mm'], ['ID', '8'])],
  'ZWEAPON', [weapon('M4A1', 54), weapon('552', 57), weapon('Mark 23', 15), weapon('M9', 5), weapon('M67', 121), weapon('HE', 126),
    weapon('AN-M8', 122), weapon('Double Ammo Load', 194)],
];
const firearm = (base: WeaponRecord, name: string, id: number): WeaponRecord => ({ ...base, name, id, impactDamage: 0.01 });
const table: KitTable = {
  arsenal: arsenalOf(zweapon),
  records: new Map([[54, firearm(DEFAULT_RIFLE, 'M4A1', 54)], [57, firearm(DEFAULT_RIFLE, '552', 57)], [15, firearm(HELD_SIDEARM, 'Mark 23', 15)],
    [5, firearm(HELD_SIDEARM, 'M9', 5)]]),
  rounds: new Map(),
};
const kit = (...ids: number[]): Loadout => ids as unknown as Loadout;
const M67 = 121, HE = 126;
const TERRORIST_KIT = kit(57, 5, M67, HE, M67);

function setup(bans?: { items: number[]; grenades: number }) {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 300, cellsX: 4, cellsZ: 4, originX: -600, originZ: -600 };
  const floor: WorldPoly = { modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25,
    ptcount: 4, cameratype: 0, points: Float32Array.from([-600, 0, 600, 600, 0, 600, 600, 0, -600, -600, 0, -600]) };
  const ground = packGround(params, [floor], [{ modelName: 'worldmodel', path: floor.path, first: 0, count: 1 }]);
  const slots: SpawnSlot[] = [0, 1].flatMap((side) => Array.from({ length: 8 }, (_, index) => ({ side, index,
    position: [side ? 300 : 50, 0, index * 30], onFloor: true, step: side ? 6 : 2,
    facing: side ? [-1, 0] : [1, 0], loc: { map: 0, x: 0, z: 0 } } as SpawnSlot)));
  const map: SimMap = { stem: 'MP99', name: 'ROOM BANS BOTS', ground, grid: groundGrid(ground), slots, respawns: [], spawns: null, notes: [] };
  const valves = new Map([['Enable_m4Acarbine', 1], ['Enablesig_commando', 8], ['Enable_Mark23', 1], ['Enable_beretta_m9', 8],
    ['Enable_frag', 9], ['Enable_HEgren', 9], ['Enable_smoke', 9], ['Enable_2xammo', 9]]);
  const kits: SimKits = { table, map: { valves, selectable: { seal: [54, 15, M67, HE, 122, 194], terrorist: [57, 5, M67, HE] },
    kits: { seal: [{ type: 'Seal1', character: 'mp99_seal1', loadout: kit(54, 15, M67, 122, 255) }],
      terrorist: [{ type: 'Terrorist1', character: 'mp99_terror1', loadout: TERRORIST_KIT }] } } };
  const nodes: NavigationData['nodes'] = [];
  for (let x = 0; x < 45; x++) for (let z = 0; z < 21; z++) nodes.push({ at: [10 + x * 10, 0, -100 + z * 10], component: 0,
    edges: [[x - 1, z], [x + 1, z], [x, z - 1], [x, z + 1]].filter(([a, b]) => a! >= 0 && a! < 45 && b! >= 0 && b! < 21).map(([a, b]) => a! * 21 + b!) });
  let now = 0;
  const room = new Room(map, null, { rules: 'respawn', heldLaunch: true, now: () => now, random: () => 0.5, ...(bans ? { bans } : {}) }, null, kits);
  room.hello(1, { send: () => {}, close: () => {} }, { type: 'hello', version: PROTOCOL_VERSION, name: 'Tester', map: 'MP99' }, '', { host: true, side: 'seal' });
  const bots = new MatchBots(room, { random: () => 0.5, navigation: { version: 2, map: 'MP99', nodes }, kits, teamProfile: { seal: [], terrorist: [] } });
  bots.setRoster({ seal: 0, terrorist: 1 });
  const step = () => { now += 1000 / TICK_HZ; bots.step(); room.step(); };
  room.launch(0); step();
  seatAtSlots(room);
  const [id] = bots.botIds() as [number];
  return { room, id };
}

const lethalSlots = (k: readonly number[]): number => k.filter((x, i) => i >= 2 && (x === M67 || x === HE)).length;

describe('ROOM-BANS: a CPU\'s grenade limit in the room (the review of #1112, its table\'s "none" cell)', () => {
  it('no bans: the CPU spawns with its type\'s three lethal slots, as before ROOM-BANS', () => {
    const r = setup(), p = r.room.player(r.id)!;
    expect(p.team).toBe('terrorist');
    expect(lethalSlots(p.loadout)).toBe(3);
  });

  it('the limit at 3: the CPU spawns with one lethal slot, its other equipment slots filled (none empty)', () => {
    const r = setup({ items: [], grenades: 3 }), p = r.room.player(r.id)!;
    expect(p.team).toBe('terrorist');
    expect(lethalSlots(p.loadout)).toBe(1);
    expect(p.loadout.slice(2).every((x) => x !== 255)).toBe(true);
  });
});
