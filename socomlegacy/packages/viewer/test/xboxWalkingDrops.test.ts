import { expect, it, vi } from 'vitest';
import type { KitTable } from '@s2u/scene';
import type { DropWire, ServerEvent } from '../src/net/protocol';
import { walkingDrops } from '../src/xboxPrototype/walkingDrops';
import { walkingMatch, type WalkingMatchDeps } from '../src/xboxPrototype/walkingMatch';
import { roundScreensElapsed } from '../src/roundPresentation';
import { PerspectiveCamera } from 'three';

const weapon = (did: number, item = 62): DropWire => ({ did, item, from: 7, kind: 'weapon', at: [0, 0, -10], yaw: 90 });
function rig() {
  const ownDropped = vi.fn(), v = { speed: 0 };
  const table = { arsenal: { items: new Map([[62, { model: 'rifle', displayName: 'RIFLE' }], [4, { model: 'pistol', displayName: 'PISTOL' }]]) } } as unknown as KitTable;
  const drops = walkingDrops({ table, models: ['rifle', 'pistol', 'fiftycal_box'], ownId: () => 7,
    feet: () => [0, 0, 0], yaw: () => 0, speed: () => v.speed, kit: () => [], ownDropped });
  return { drops, ownDropped, v };
}

it('follows authoritative welcome/drop/taken, draws independent world poses and keeps both base candidates', () => {
  const { drops, ownDropped } = rig();
  drops.event({ type: 'welcome', join: { drops: [weapon(1), weapon(2, 4)] } } as ServerEvent);
  expect(drops.objects).toHaveLength(2);
  expect(drops.ahead()).toBe(1); expect(drops.second()).toBe(2); expect(drops.candidates()).toBe(2);
  expect(drops.name(1)).toBe('RIFLE'); expect(drops.name(2)).toBe('PISTOL');
  expect(drops.objects[0]!.matrix).not.toBe(drops.objects[1]!.matrix);
  expect([...drops.objects[0]!.matrix.slice(12, 15)]).toEqual([0, 0, -10]);
  expect(drops.objects[0]!.matrix[2]).toBeCloseTo(-1);
  expect(ownDropped).not.toHaveBeenCalled();
  drops.event({ type: 'drop', ...weapon(1) }); expect(drops.objects).toHaveLength(2); expect(ownDropped).toHaveBeenCalledWith(62);
  drops.event({ type: 'taken', did: 1, by: 8 } as ServerEvent); expect(drops.ahead()).toBeNull(); expect(drops.objects).toHaveLength(1);
  drops.event({ type: 'welcome', join: { drops: [] } } as unknown as ServerEvent);
  expect(drops.objects).toHaveLength(0); expect(drops.candidates()).toBe(0);
  drops.event({ type: 'drop', ...weapon(3) }); drops.dispose(); drops.event({ type: 'drop', ...weapon(4) });
  expect(drops.objects).toHaveLength(0); expect(drops.ahead()).toBeNull();
});

// The speed half of the offer's gate (`FUN_005adef0`, r4 D4:L503832-503835, asked at D4:L493405), as `../src/matchActions`.
it('over 32 units a second no weapon is offered and none counted for the hold; at 32 both are', () => {
  const { drops, v } = rig();
  drops.event({ type: 'welcome', join: { drops: [weapon(1), weapon(2, 4)] } } as ServerEvent);
  v.speed = 33;
  expect([drops.ahead(), drops.second(), drops.candidates()]).toEqual([null, null, 0]);
  expect(drops.objects).toHaveLength(2);
  v.speed = 32;
  expect([drops.ahead(), drops.second(), drops.candidates()]).toEqual([1, 2, 2]);
});

it('without a taken event the drop remains visible; ammunition bundles are drawn but never offered', () => {
  const { drops } = rig(); drops.event({ type: 'drop', ...weapon(1) });
  expect(drops.ahead()).toBe(1); expect(drops.objects).toHaveLength(1);
  drops.event({ type: 'drop', did: 2, kind: 'ammo', at: [0, 0, -5], yaw: 90, from: 8 } as ServerEvent);
  expect(drops.objects[1]!.model).toBe('fiftycal_box'); expect(drops.objects[1]!.matrix[0]).toBe(1);
  expect(drops.candidates()).toBe(1);
  drops.reset(); expect(drops.objects).toHaveLength(0);
});

// Review F1 (#1071): the full page empties its world drops at the result's sweep (`../src/netPage` `sweepDrops`:
// `replaceAll([])` once the screens' clock -- `roundScreensElapsed` -- reaches 0, DROP_SWEEP_AT_RESULT_READING) and at the
// round's reset (`../src/matchMount` `roundClear`'s `drops.reset()`, run on `roundStart` and `abandoned` through
// `../src/matchNet`'s `newRound` / `abandoned`; DROP_LIFETIME_READING, research 234). The fork clears at the same events.
it('clears an unclaimed weapon at the round start and at the abandon, offering nothing after', () => {
  for (const type of ['roundStart', 'abandoned'] as const) {
    const { drops } = rig();
    drops.event({ type: 'welcome', join: { drops: [weapon(1)] } } as ServerEvent);
    expect(drops.ahead()).toBe(1);
    drops.event({ type, round: 2, rounds: 3, seconds: 360 } as unknown as ServerEvent);
    expect(drops.objects).toHaveLength(0); expect(drops.ahead()).toBeNull(); expect(drops.candidates()).toBe(0);
  }
});

it('sweeps the drops once when the result screens\' clock starts, through the match\'s own screens clock', () => {
  const { drops } = rig();
  let now = 0;
  const hud = { setSpectator: vi.fn(), setRoundScreen: vi.fn(), startRound: vi.fn(), postMessage: vi.fn() };
  const match = walkingMatch({ client: () => ({ id: 7, role: 'player', team: 'seal', state: 'open', bodies: () => [] }),
    walk: { setDeathPose: vi.fn(), setDeathKiller: vi.fn() }, fly: { camera: new PerspectiveCamera(), setPose: vi.fn(), setMagnification: vi.fn(), aspect: () => 1 },
    hud, now: () => now, ownCorpseExpired: () => false, rootOf: () => null, resultSwept: () => drops.sweep() } as unknown as WalkingMatchDeps);
  drops.event({ type: 'drop', ...weapon(1) });
  match.event({ type: 'roundOver', winner: 'seal', wins: { seal: 1, terrorist: 0 },
    screens: [{ screen: 'roundComplete', seconds: 5 }] } as ServerEvent, 0);
  const read = roundScreensElapsed({ start: 0, list: [], winner: null, wins: { seal: 0, terrorist: 0 } }, 0)!;
  now = -read * 1000 - 1; match.frame(0, now);
  expect(drops.objects).toHaveLength(1); expect(drops.ahead()).toBe(1);   // the engine's read still running
  now = -read * 1000; match.frame(0, now);
  expect(drops.objects).toHaveLength(0); expect(drops.ahead()).toBeNull();
  drops.event({ type: 'drop', ...weapon(2) }); match.frame(0, now + 1000);
  expect(drops.objects).toHaveLength(1);                                   // once per result, as `sweepDrops`
});
