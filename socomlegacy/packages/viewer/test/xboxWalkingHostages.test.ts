import { expect, it, vi } from 'vitest';
import type { NetClient } from '../src/net/client';
import type { ServerEvent } from '../src/net/protocol';
import type { WalkMode } from '../src/walk';
import { walkingHostages } from '../src/xboxPrototype/walkingHostages';   // loaded before the cases (the mocks below are hoisted over it): its load is not the first case's time

// The order's range is in AI-map cells; a ten-unit grid stands in for the map's own (as `hostagePage.test.ts`'s rig).
vi.mock('../src/net/hostageOrder', async (original) => ({
  ...(await original<typeof import('../src/net/hostageOrder')>()),
  orderCellOf: (_ai: unknown, feet: readonly number[]) => ({ map: 0, x: Math.floor(feet[0]! / 10), z: Math.floor(feet[2]! / 10) }),
}));
vi.mock('../src/hud', () => { throw new Error('production GPU HUD reached'); });

/** XBOX-HOSTAGES, the orders: the lightweight match's adapter over the shared `HostagePage` -- the room's hostages as told, the offer, the send, the marks. */
async function rig() {
  const sent: unknown[] = [];
  const client = { id: 1, state: 'open', role: 'player', team: 'seal', gameType: () => 4, lastSeq: () => 7, viewTick: () => 99, send: (m: unknown) => { sent.push(m); } } as unknown as NetClient;
  const walk = { feet: () => [195, 0, 5], fireAim: () => ({ eye: [195, 60, 5], far: [-105, 60, 5] }), grid: () => null, mode: () => 'walk', isDead: () => false } as unknown as WalkMode;
  const hostages = walkingHostages({ map: {}, walk, client: () => client,
    targets: { bodies: () => [{ id: 240, distance: 190 }], feet: id => (id === 240 ? [5, 0, 5] : null) } });
  const state = { type: 'hostageState', id: 240, alive: true, ai: 0x17, leader: null, rescuer: null, opacity: 1, unit: 17 };
  return { hostages, sent, state, event: (e: object) => hostages.event(e as ServerEvent) };
}

it('offers FOLLOW! on the hostage under the crosshair and sends the order with the aim, as the full client does', async () => {
  const { hostages, sent, event } = await rig();
  expect(hostages.page.offer()).toBeNull();                                    // no hostages told yet
  event({ type: 'welcome', hostages: [{ id: 240, name: 'Hostage', character: 'mp_fem1', at: [5, 0, 5], yaw: 0, alive: true, ai: 0x17, leader: null, rescuer: null, opacity: 1, unit: 17 }] });
  hostages.frame();
  expect(hostages.page.offer()).toMatchObject({ hostage: 240, cmd: 4, text: 'FOLLOW!', prompt: 'escortee' });
  expect(hostages.page.fire()).toBe(true);
  expect(sent).toEqual([{ type: 'hostageOrder', seq: 7, hostage: 240, cmd: 4, eye: [195, 60, 5], dir: [-1, 0, 0], viewTick: 99 }]);
});

it('follows the room\'s hostage states: HOLD POSITION once it is in the seat\'s unit, nothing once rescued, and the marks drop a rescued one', async () => {
  const { hostages, state, event } = await rig();
  event({ type: 'welcome', hostages: [{ id: 240, name: 'Hostage', character: 'mp_fem1', at: [5, 0, 5], yaw: 0, alive: true, ai: 0x17, leader: null, rescuer: null, opacity: 1, unit: 17 }] });
  expect(hostages.marks()).toEqual([{ bitmap: 'ret_hostage.tif', x: 5, z: 5, pulse: true }]);
  event({ ...state, ai: 9, leader: 1, unit: 0x21 });
  expect(hostages.page.offer()).toMatchObject({ cmd: 5, text: 'HOLD POSITION' });
  event({ ...state, ai: 0x11, rescuer: 1 });
  expect(hostages.page.offer()).toBeNull(); expect(hostages.marks()).toEqual([]);
  event({ ...state });                                                          // told unrescued again in the same round: its mark stays off
  expect(hostages.marks()).toEqual([]);
  event({ type: 'roundStart', seconds: 300 });
  expect(hostages.marks()).toHaveLength(1);
});
