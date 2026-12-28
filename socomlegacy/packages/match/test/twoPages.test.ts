import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { FsAssetSource } from '@s2u/archive/node';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { NetClient, type NetWalk, type WebSocketLike } from '../../viewer/src/net/client';
import { cameraLook, centreClaim, EYE_HEIGHT, faceToward, type Command, type ServerEvent } from '../../viewer/src/sim';
import { MatchServer } from '../src/server';

/**
 * The owner's play test of 2026-10-01 (two browser windows on the local match server), over real sockets: the page's own
 * `NetClient` -- its hello, its 60 Hz commands, its interpolation clock, its close -- against a `MatchServer` on a port
 * of its own (0: any free one; never the developer's 8787), on the fixtures' MP2 (Frostfire) and MP6.
 *
 * 1. "Shots do not register on enemies": the page names the tick it drew the others at by its interpolation clock
 *    (`NetClient.viewTick`), a fraction of a tick, and the room's shape check took it for an integer -- every round dropped.
 * 2. "After both changed maps each saw the other at the other's spawn, not moving": a map change closes the old match
 *    and joins the new one on the same walk; the old socket's close lands after the new client set its tap and took it
 *    off -- the page sent the new room no command.
 *
 * The launch countdown (`OWNER_LAUNCH_COUNTDOWN_S`) is off here: the round starts once both sides are seated.
 */

const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));
const MAPS = fixture('RUN/MP2.ZDB') && fixture('RUN/MP6.ZDB');
type V3 = [number, number, number];

/** The page's walk as the net client drives it: one command a tick (`tick`), the look and the stick set by the test. */
class PageWalk implements NetWalk {
  tap: Parameters<NetWalk['setNetTap']>[0] = null;
  locked = false;
  look = { yaw: 0, pitch: 0 };
  forward = 0;
  feet: V3 = [0, 0, 0];
  setNetTap(tap: PageWalk['tap']): void { this.tap = tap; }
  setLocked(on: boolean): void { this.locked = on; }
  respawn(at: readonly [number, number, number], yaw: number): boolean { this.feet = [at[0], at[1], at[2]]; this.look = { yaw, pitch: 0 }; return true; }
  nudge(): void { /* the server's place is the test's truth */ }
  tick(): void {
    const cmd: Omit<Command, 'seq'> = { forward: this.forward, right: 0, yaw: this.look.yaw, pitch: this.look.pitch, turn: 0, buttons: 0, stance: 0, weapon: 0 };
    this.tap?.(cmd, this.feet);
  }
}

/** A page: its walk and its client, its events kept. */
function page(port: number, map: string, name: string, walk = new PageWalk()) {
  const events: ServerEvent[] = [];
  const client = new NetClient({
    url: `ws://127.0.0.1:${port}/ws`, map, name, rules: 'classic',
    socket: (url) => new WebSocket(url) as unknown as WebSocketLike,
  }, walk);
  client.on((ev) => events.push(ev));
  return { walk, client, events, welcome: () => events.find((e) => e.type === 'welcome') as Extract<ServerEvent, { type: 'welcome' }> | undefined };
}

const until = async (test: () => boolean, ms = 10_000): Promise<void> => {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

describe.skipIf(!MAPS)(`the owner's play test of 2026-10-01 over real sockets${MAPS ? '' : ` (${FIXTURES_ABSENT})`}`, { timeout: 30_000 }, () => {
  let server: MatchServer, port = 0;
  const walks = new Set<PageWalk>();
  let clock: NodeJS.Timeout;
  beforeAll(async () => {
    server = new MatchServer({ source: new FsAssetSource(FIXTURES), port: 0, host: '127.0.0.1', maps: [], room: { launchCountdownS: 0 }, log: () => undefined });
    port = await server.start();
    expect(port).not.toBe(8787);
    clock = setInterval(() => { for (const w of walks) w.tick(); }, 1000 / 60);   // the pages' 60 Hz
  });
  afterAll(async () => { clearInterval(clock); await server.stop(); });

  it('a page\'s round, its view tick a fraction as the page sends it, hits the other side\'s player', async () => {
    const a = page(port, 'MP2', 'Shooter'), b = page(port, 'MP2', 'Target');
    walks.add(a.walk); walks.add(b.walk);
    await until(() => !!a.welcome() && !!b.welcome() && a.events.some((e) => e.type === 'roundStart'));
    const room = server.loadedRoom('MP2/classic')!;
    const ida = a.welcome()!.id, idb = b.welcome()!.id;
    const shooter = room.player(ida)!, target = room.player(idb)!;
    expect(shooter.team).not.toBe(target.team);
    // The two face to face on open ground (the duel's stand): the target 150 ahead of the shooter at its spawn.
    await until(() => shooter.alive && target.alive && shooter.sim.seq > 0 && target.sim.seq > 0);
    const s = shooter.sim.walker.state, yaw = (s.yaw * Math.PI) / 180;
    target.sim.walker.place(s.x - Math.sin(yaw) * 150, s.y + 1, s.z - Math.cos(yaw) * 150);
    await new Promise((r) => setTimeout(r, 400));                // landed, and its history at the new place
    const t = target.sim.walker.state, chest: V3 = [t.x, t.y + 12, t.z];
    a.walk.look = faceToward({ feet: [s.x, s.y, s.z], posture: shooter.sim.walker.posture }, chest);
    await new Promise((r) => setTimeout(r, 200));                 // the look in the commands the room has run
    // OT.R38: the room turns the body to the page's new look at the stick's law (a pitch of ~19 degrees: some 14 ticks).
    await until(() => Math.abs(shooter.sim.walker.state.pitch - a.walk.look.pitch) < 0.05 && Math.abs(shooter.sim.walker.state.yaw - a.walk.look.yaw) < 0.05);
    // The page's round at its last command (`NetPage.fireEvent`): the eye and the aim the cone's centre, the room's frame.
    const seq = a.client.lastSeq();
    await until(() => shooter.sim.seq > seq);
    const f = shooter.cone.frame(seq)!;
    const { eye } = cameraLook(f);
    const c = centreClaim(f, [f.feet[0], f.feet[1] + EYE_HEIGHT, f.feet[2]], Math.hypot(chest[0] - eye[0], chest[1] - eye[1], chest[2] - eye[2]));
    const viewTick = a.client.viewTick();
    expect(Number.isInteger(viewTick)).toBe(false);               // the page's clock: a fraction of a tick
    a.client.send({ type: 'fire', seq, from: c.from, dir: c.dir, eye: c.eye, aim: c.aim, weapon: 0, viewTick });
    await until(() => b.events.some((e) => e.type === 'hurt'), 3000);
    // BONE-BOXES (research 398 s0; research 217 s3.6b): a chest round from the front may meet the rifle's forearm before
    // the chest -- a limb then the trunk, a hurt each, in one step (was one: a body once a round).
    const hurts = b.events.filter((e) => e.type === 'hurt');
    expect(hurts.length).toBeGreaterThanOrEqual(1);
    expect(hurts.length).toBeLessThanOrEqual(2);
    walks.delete(a.walk); walks.delete(b.walk);
    a.client.close(); b.client.close();
    await until(() => a.client.state === 'closed' && b.client.state === 'closed');
  });

  it('a map change: the page joins the next map\'s room on the same walk, and its commands keep going (the old close lands late)', async () => {
    const walk = new PageWalk();
    walks.add(walk);
    const other = page(port, 'MP6', 'Other');
    walks.add(other.walk);
    const first = page(port, 'MP2', 'Mover', walk);
    await until(() => !!first.welcome() && first.events.some((e) => e.type === 'spawn'));
    // The map change (`main.ts` `connectNet`): the old match left, the new joined at once, on the same walk.
    first.client.close();
    const next = page(port, 'MP6', 'Mover', walk);
    await until(() => first.client.state === 'closed');           // the old socket's close has landed
    await until(() => !!next.welcome() && next.events.some((e) => e.type === 'roundStart'));
    const room = server.loadedRoom('MP6/classic')!;
    const me = room.player(next.welcome()!.id)!;
    await until(() => me.alive && me.sim.seq > 0);
    const seq0 = me.sim.seq, at0 = { ...me.sim.walker.state };
    walk.forward = 1;
    // LATER 1044: a second of the page's commands, counted on the room's own sequence -- not a second of wall time, in
    // which a loaded host's 60 Hz interval ran only 29 (a whole-suite gate's red). `until` keeps the 10 s bound.
    await until(() => me.sim.seq - seq0 >= 60);
    walk.forward = 0;
    expect(walk.tap).not.toBeNull();
    expect(me.sim.seq - seq0).toBeGreaterThan(30);                // a second of the page's commands ran in the new room
    expect(Math.hypot(me.sim.walker.state.x - at0.x, me.sim.walker.state.z - at0.z)).toBeGreaterThan(5);   // and moved it
    walks.clear();
    next.client.close(); other.client.close();
    await until(() => next.client.state === 'closed' && other.client.state === 'closed');
  });
});
