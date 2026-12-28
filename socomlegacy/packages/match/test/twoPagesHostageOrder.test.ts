import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { FsAssetSource } from '@s2u/archive/node';
import { aiCellOf, HOSTAGE_TEAM_READING } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { NetClient, type NetWalk, type WebSocketLike } from '../../viewer/src/net/client';
import { orderTestRefusal, PLAYER_TEAM_MASKS } from '../../viewer/src/net/hostageOrder';
import { cameraLook, faceToward, simMapFromBytes, type Command, type ServerEvent } from '../../viewer/src/sim';
import { HOSTAGE_ID_BASE } from '../src/extraction';
import { MatchServer } from '../src/server';
import type { Room } from '../src/room';

/**
 * HX-OBEY (the owner's play test of 2026-10-08, main 50a98582; research 239 s9.3): on `/testroom` ONLINE with two
 * players on MP6 (Desert Glory), X on a hostage does not make it follow. The order as a real page sends it
 * (`NetPage.hostageOrder`: the seq of the last command SENT, `NetClient.lastSeq()`; the page's camera eye and the unit
 * direction of its reticle's ray), over real sockets from the page's own `NetClient` at its 60 Hz cadence, into a
 * `MatchServer` room on the MP6 fixture -- the path `twoPages.test.ts` drives for a round -- against the room's timed
 * path (`room.ts` `timed` / `due` / `decide`, the sprint 31 fix-up) and the issuer's console's test (`extraction.ts`
 * `order`). The SEAL stands in the jail, aimed at a hostage, as the page's own offer (`HostagePage.compute`: the same
 * `orderTestRefusal` on sub-map 0's cells) would offer it; the room must answer with the hostage's `hostageState` (ai 9,
 * the SEAL its leader) within 2 s, or say why it dropped the order (the tally, `takeDrops`; the server's once-a-second
 * `dropped` log line).
 *
 * Written to fail as the play test did and found GREEN on main 50a98582: the order is taken at a real cadence (no
 * `stale`, no `not aimed`, no `range` in the jail's cells). What the play test saw is the second half: a taken FOLLOW
 * moves no hostage on main -- state 9 holds its point (`hostageAi.ts` `FOLLOW_MOTION_PLACEHOLDER`, ruling HX.R4; the
 * walk is sprint 32's HX-4b), so the body stands where it stood, and only the prompt (HOLD POSITION), the YES and the
 * compass say the order landed.
 *
 * The port: `S2U_TEST_PORT` when set (a session's allotted port), else any free one (never the developer's 8787).
 */

const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));
const MP6 = fixture('RUN/MP6.ZDB');
type V3 = [number, number, number];

/** The page's walk as the net client drives it: one command a tick (`tick`), the look set by the test. */
class PageWalk implements NetWalk {
  tap: Parameters<NetWalk['setNetTap']>[0] = null;
  look = { yaw: 0, pitch: 0 };
  feet: V3 = [0, 0, 0];
  setNetTap(tap: PageWalk['tap']): void { this.tap = tap; }
  setLocked(): void { /* the test moves nothing by the stick */ }
  respawn(at: readonly [number, number, number], yaw: number): boolean { this.feet = [at[0], at[1], at[2]]; this.look = { yaw, pitch: 0 }; return true; }
  nudge(): void { /* the server's place is the test's truth */ }
  tick(): void {
    const cmd: Omit<Command, 'seq'> = { forward: 0, right: 0, yaw: this.look.yaw, pitch: this.look.pitch, turn: 0, buttons: 0, stance: 0, weapon: 0 };
    this.tap?.(cmd, this.feet);
  }
}

function page(port: number, map: string, name: string) {
  const walk = new PageWalk();
  const events: ServerEvent[] = [];
  const client = new NetClient({ url: `ws://127.0.0.1:${port}/ws`, map, name, rules: 'classic', socket: (url) => new WebSocket(url) as unknown as WebSocketLike }, walk);
  client.on((ev) => events.push(ev));
  return { walk, client, events, welcome: () => events.find((e) => e.type === 'welcome') as Extract<ServerEvent, { type: 'welcome' }> | undefined };
}

const until = async (test: () => boolean, ms = 10_000, what = ''): Promise<void> => {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error(`timed out${what ? `: ${what}` : ''}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The room's private order pick from the camera eye of `seq`'s frame (`orderPick`): the page's own pick's stand-in. */
const roomPick = (room: Room, id: number, dir: V3, seq: number): number | null =>
  (room as unknown as { orderPick(i: number, d: V3, s: number): { picked: number | null } }).orderPick(id, dir, seq).picked;

describe.skipIf(!MP6)(`HX-OBEY: a real page's hostageOrder over real sockets on MP6${MP6 ? '' : ` (${FIXTURES_ABSENT})`}`, { timeout: 60_000 }, () => {
  let server: MatchServer, port = 0;
  const walks = new Set<PageWalk>();
  const log: Record<string, unknown>[] = [];
  let clock: NodeJS.Timeout;
  beforeAll(async () => {
    const asked = Number(process.env.S2U_TEST_PORT ?? 0);
    server = new MatchServer({ source: new FsAssetSource(FIXTURES), port: asked, host: '127.0.0.1', maps: [], room: { launchCountdownS: 0 }, log: (line) => { log.push(line as Record<string, unknown>); } });
    port = await server.start();
    expect(port).not.toBe(8787);
    clock = setInterval(() => { for (const w of walks) w.tick(); }, 1000 / 60);   // the pages' 60 Hz
  });
  afterAll(async () => { clearInterval(clock); await server.stop(); });

  it("a SEAL in the jail aimed at a hostage sends FOLLOW! as NetPage.hostageOrder sends it (seq = lastSeq(), the page's eye and dir); the room tells hostageState ai 9 with the SEAL as leader within 2 s", async () => {
    const a = page(port, 'MP6', 'Leader'), b = page(port, 'MP6', 'Other');
    walks.add(a.walk); walks.add(b.walk);
    await until(() => !!a.welcome() && !!b.welcome() && a.events.some((e) => e.type === 'roundStart'), 10_000, 'the welcomes and the round');
    const room = server.loadedRoom('MP6/classic')!;
    expect(room.extraction, 'the MP6 room is EXTRACTION (gameType 4) with hostages').not.toBeNull();
    const ida = a.welcome()!.id, idb = b.welcome()!.id;
    const seal = room.player(ida)!.team === 'seal' ? { page: a, id: ida } : { page: b, id: idb };
    const me = room.player(seal.id)!;
    await until(() => me.alive && me.sim.seq > 0 && room.player(idb)!.alive, 10_000, 'both alive and sending');
    const ext = room.extraction!, h = ext.hostages[0]!;
    const hostagePoint: V3 = [h.at[0], h.at[1] + 9.5, h.at[2]];
    const map = simMapFromBytes(MP6!, 'RUN/MP6.ZDB');
    const sub = map.ai!.maps[0]!;

    // The SEAL stood in the jail, near the first hostage, facing it: the first stand from which the room's own pick (its
    // camera eye on its frame) finds the hostage -- the page's offer needs the same.
    const stands: V3[] = [[h.at[0] - 8, h.at[1], h.at[2] + 22], [h.at[0] + 10, h.at[1], h.at[2] + 26], [h.at[0] + 18, h.at[1], h.at[2] + 6], [h.at[0] - 10, h.at[1], h.at[2] - 18]];
    let stood: V3 | null = null, dir: V3 = [0, 0, 1], eye: V3 = [0, 0, 0];
    for (const at of stands) {
      me.sim.walker.place(at[0], at[1], at[2]);
      await sleep(300);                                            // landed, and its history at the new place
      const s = me.sim.walker.state;
      seal.page.walk.look = faceToward({ feet: [s.x, s.y, s.z], posture: me.sim.walker.posture }, hostagePoint);
      // NET-LOOK: the room turns the body to the page's look at the stick's law (~2.1 degrees a command).
      await until(() => Math.abs(me.sim.walker.state.pitch - seal.page.walk.look.pitch) < 0.05 && Math.abs(me.sim.walker.state.yaw - seal.page.walk.look.yaw) < 0.05, 5000, 'the look converged');
      await sleep(100);
      const f = me.cone.frame(me.sim.seq)!;
      const cam = cameraLook({ ...f, yaw: seal.page.walk.look.yaw, pitch: seal.page.walk.look.pitch });
      eye = [cam.eye[0], cam.eye[1], cam.eye[2]]; dir = [cam.look[0], cam.look[1], cam.look[2]];
      if (roomPick(room, seal.id, dir, me.sim.seq) === h.id) { stood = at; break; }
    }
    expect(stood, 'a stand in the jail from which the room\'s pick finds hostage 0').not.toBeNull();
    // The page's own offer (`HostagePage.compute`): the issuer's console's test on sub-map 0's cells, the pick the hostage.
    const s = me.sim.walker.state;
    const offer = orderTestRefusal(4,
      { id: seal.id, alive: me.alive, spectator: false, team: PLAYER_TEAM_MASKS.seal, cell: aiCellOf(sub, s.x, s.z) },
      { id: h.id, alive: h.alive, team: HOSTAGE_TEAM_READING, cell: aiCellOf(sub, h.at[0], h.at[2]), unit: h.ai.unit, hidden: h.ai.hidden },
      { picked: h.id, blocked: [] });
    expect(offer, 'the page offers FOLLOW! (its own test, the pick found)').toBeNull();

    // The order as `NetPage.hostageOrder` sends it: at the last command SENT (the room has only queued it), the page's
    // camera eye and the unit direction of its reticle's ray.
    room.takeDrops();
    const before = log.length;
    const seq = seal.page.walk.tap ? seal.page.client.lastSeq() : -1;
    expect(seq).toBeGreaterThan(0);
    const ranBefore = me.sim.seq;
    seal.page.client.send({ type: 'hostageOrder', seq, hostage: HOSTAGE_ID_BASE, cmd: 4, eye, dir });
    const led = (): boolean => seal.page.events.some((e) => e.type === 'hostageState' && e.id === h.id && e.ai === 9 && e.leader === seal.id);
    let timedOut = false;
    try { await until(led, 2000, 'hostageState ai 9'); } catch { timedOut = true; }
    const drops = room.takeDrops();
    const dropLines = log.slice(before).filter((l) => l.msg === 'dropped');
    const why = JSON.stringify({ seqSent: seq, ranAtSend: ranBefore, ranNow: me.sim.seq, lastOrderSeq: (me as unknown as { lastOrderSeq?: number }).lastOrderSeq, pending: me.pending.length, drops, dropLines, hostage: { ai: h.ai.state, leader: h.leader, unit: h.ai.unit } });
    expect(timedOut, `the order was not taken within 2 s: ${why}`).toBe(false);
    expect([h.ai.state, h.leader], why).toEqual([9, seal.id]);
    expect(drops, 'nothing of the order dropped').toBeNull();
    // Both pages told (the other page's YES and marks follow this state); the hostage stands where it stood a second on
    // (FOLLOW_MOTION_PLACEHOLDER: the walk is HX-4b's) -- what a player sees of a taken FOLLOW on main.
    const other = seal.page === a ? b : a;
    await until(() => other.events.some((e) => e.type === 'hostageState' && e.id === h.id && e.ai === 9 && e.leader === seal.id), 2000, "the other page's hostageState");
    const stood0: V3 = [h.at[0], h.at[1], h.at[2]];
    await sleep(1000);
    expect(h.ai.state).toBe(9);
    expect(Math.hypot(h.at[0] - stood0[0], h.at[2] - stood0[2]), 'state 9 holds its point (FOLLOW_MOTION_PLACEHOLDER)').toBeLessThan(0.001);
    walks.clear();
    a.client.close(); b.client.close();
    await until(() => a.client.state === 'closed' && b.client.state === 'closed');
  });
});
