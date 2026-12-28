// @vitest-environment jsdom
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { surfaceMaterial } from '@s2u/scene';
import { FlyCamera } from '../../viewer/src/camera';
import { actionRayDetail } from '../../viewer/src/equipment';
import { actionAtPick } from '../../viewer/src/mapActions';
import { loadSimMap } from '../../viewer/src/simMap';
import { encodeCommands, PROTOCOL_VERSION, TICK_HZ, type Command, type ServerEvent } from '../../viewer/src/sim';
import { WalkMode } from '../../viewer/src/walk';
import { Room, type Conn } from '../src/room';

/**
 * The stand at MP73's radio the ORIGINAL shows its prompt from (r0004, one console, 2026-12-22: feet 928.69, 105.30,
 * 1160.84, yaw -144.27; its camera pitch was not read, so no pitch range is asserted). The PORT's page walks there from
 * open floor and shows its own prompt at pitch -20, and the port's ROOM takes both rows' press from it. The last is the
 * port against itself (`radioStandSweep.devdisc.test.ts`): the original's own admission needs a second console (C5).
 */
const disc = process.env.SOCOM_DISC;
const have = !!disc && existsSync(resolve(disc, 'RUN', 'MP73.ZDB'));
const FROM = [905, 105.3, 1135] as const, FEET = [928.69, 105.3, 1160.84] as const, YAW = 215.73, PITCH = -20;

class Client implements Conn {
  events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* nothing */ }
}

describe.skipIf(!have)(`MP73's radio from the original's own stand${have ? '' : ' (SKIPPED: SOCOM_DISC with RUN/MP73.ZDB)'}`, () => {
  it.each(['radio_call_1', 'radio_call_2'])('%s: walked to, the prompt shows and the room takes the press', async (node) => {
    const map = await loadSimMap(new FsAssetSource(disc!), 'RUN/MP73.ZDB');
    let now = 0;
    const room = new Room(map, null, { now: () => now, random: () => 0.5, launchCountdownS: 0, roundSeconds: 900 });
    const clients = [new Client(), new Client()];
    clients.forEach((c, i) => room.hello(i + 1, c, { type: 'hello', version: PROTOCOL_VERSION, name: `p${i + 1}`, map: 'MP73' }, `192.0.2.${i + 1}`));
    room.step();
    const actor = [1, 2].find((id) => room.player(id)!.team === 'terrorist')!, p = room.player(actor)!;
    const actions = room.world.meta.actions, row = actions.findIndex((a) => a.node === node);

    // The page: a real WalkMode on the same hull, its own camera, its commands the room's (as the stand sweep's).
    const canvas = document.createElement('canvas');
    canvas.setPointerCapture = () => undefined; canvas.releasePointerCapture = () => undefined; canvas.hasPointerCapture = () => false;
    const fly = new FlyCamera(canvas), walk = new WalkMode(fly);
    let forward = 0, seq = 0;
    fly.groundWish = () => ({ forward, right: 0, boost: false });
    walk.setGround(map.ground, [...FROM], map.grid);
    walk.setNetTap((cmd: Omit<Command, 'seq'>) => {
      room.binary(actor, encodeCommands({ viewTick: room.tick, commands: [{ ...cmd, seq: ++seq }] }));
      now += 1000 / TICK_HZ; room.step();
    });
    fly.setPose({ x: FROM[0], y: FROM[1] + 15, z: FROM[2], yaw: 0, pitch: 0 });
    walk.setMode('fly'); walk.setMode('walk');
    (walk as unknown as { walker: { place(x: number, y: number, z: number): void } }).walker.place(FROM[0], FROM[1] + 2, FROM[2]);
    p.sim.walker.place(FROM[0], FROM[1] + 2, FROM[2]);
    const frames = (n: number, yaw: number, pitch: number): void => { for (let i = 0; i < n; i++) { fly.setPose({ yaw, pitch }); walk.frame(1 / 60); } };
    const off = (): number => Math.hypot(walk.feet()![0] - FEET[0], walk.feet()![2] - FEET[2]);
    const toward = (): number => Math.atan2(-(FEET[0] - walk.feet()![0]), -(FEET[2] - walk.feet()![2])) * 180 / Math.PI;
    frames(180, toward(), 0);                                      // the round is three seconds in: no opening hold between the two movers
    forward = 1;
    for (let i = 0; i < 600 && off() > 1.5; i++) frames(1, toward(), 0);
    forward = 0;
    frames(60, YAW, PITCH);
    expect(off(), 'the walk reaches the original\'s stand').toBeLessThan(3);
    const rs = p.sim.walker.state, feet = walk.feet()!;
    expect(Math.hypot(feet[0] - rs.x, feet[1] - rs.y, feet[2] - rs.z), 'the page and the room stand together').toBeLessThan(0.5);

    const aim = walk.lookAim()!;
    const pick = actionRayDetail(map.grid, aim.eye, aim.far, actions, (n) => surfaceMaterial(n, '')).pick;
    expect(pick, 'the reticle names a surface').not.toBeNull();
    expect(actionAtPick(actions, pick!, feet, (v) => room.world.valve(v))?.tcm, 'the page shows the radio\'s prompt').toBeTruthy();

    // The crosshair on the radio is not enough: its two action plates stand before its body with a gap between them. 2.2 u
    // west and south of the stand the same look meets the body in the gap (`radio_good`, no action), and there is no prompt
    // -- nor has the original one at the two stands watched beside the band ((931, 1158) and (933, 1163), one console).
    const walker = (walk as unknown as { walker: { place(x: number, y: number, z: number): void } }).walker, stood = [...feet] as [number, number, number];
    for (const [dx, dz] of [[-2, 1], [931 - FEET[0], 1158 - FEET[2]]] as const) {
      walker.place(FEET[0] + dx, FEET[1], FEET[2] + dz);
      frames(20, YAW, PITCH);
      const beside = walk.lookAim()!, q = actionRayDetail(map.grid, beside.eye, beside.far, actions, (n) => surfaceMaterial(n, '')).pick!;
      expect(q.path, `${dx}, ${dz}`).toContain('radio_good');
      expect(actionAtPick(actions, q, walk.feet()!, (v) => room.world.valve(v))).toBeNull();
    }
    walker.place(...stood);

    room.takeDrops();
    room.text(actor, { type: 'action', seq, action: row, surface: { path: pick!.path, point: [...pick!.point] as [number, number, number] }, eye: [...aim.eye] as [number, number, number] });
    frames(2, YAW, PITCH);
    expect(Object.keys(room.takeDrops() ?? {}).filter((k) => k.startsWith('action')), 'the room refuses nothing').toEqual([]);
    for (const c of clients) expect(c.events.filter((e) => e.type === 'action')).toMatchObject([{ action: row, by: actor }]);
  }, 120_000);
});
