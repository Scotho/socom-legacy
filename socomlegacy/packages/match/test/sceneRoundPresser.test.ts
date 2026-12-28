import { describe, expect, it } from 'vitest';
import { ITEM, M67, readKitTable, type EffectProgram } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { aimPick, encodeCommands, EYE_HEIGHT, PROTOCOL_VERSION, simMapFromBytes, TICK_HZ, type Command, type ServerEvent } from '../../viewer/src/sim';
import { killLine } from '../../viewer/src/netPage';
import {
  ffRefuses, Room, SCENE_ROUND_OWNER_READING, SCENE_ROUND_PRESSER_READING, SCENE_ROUND_TEAM_KILL_SCORE_READING, type Conn,
} from '../src/room';
import { forkSimMap } from '../src/server';

/**
 * LATER 1038 (research 213 §2.2): a Crossroads bridge's blast set off by a switch, in the room, on the fixture's MP72 and
 * kit table. Q14 (the capture rig on the original running, r0004, MP72, two clients, 2026-11-14; proven for the kill
 * feed's line): the SEAL `<the presser>` used `seal_callstrike_1` while the Terrorist `<the victim>` stood under
 * `seal_demo_1`'s arch (879.4, 42.5, 1489.0), and both consoles' kill feeds read "`<the presser>` fragged `<the victim>`
 * with MPBOMB". The reading behind it (reading, pending review): the switch program's context holds the presser as its
 * type-9 entry (`FUN_002b44e0`, 0x2b45a8-0x2b45bc), which `FUN_0025ccb0` makes the round's owner (D:L107285-107300) and
 * `FUN_005a0e70` credits with the death (D:L459286-459300). Was (`SCENE_ROUND_OWNER_READING` 'victim' for every scene
 * round): "<the victim> commits suicide with MPBOMB". The round's one owner word is the presser whoever it reaches, so a
 * teammate is the presser's round too; the owner is resolved when the FIRE_WEAPON runs and held as the player; a run with
 * no presser -- a program's `EXECUTE_ACTION`, a destructible's death, a `CALL_ANIMATION` without flag bit 0 (LATER 3178)
 * -- stays each victim's own.
 *
 * WM-SWITCH (research 213 §2.2): Q18 (the capture rig on the original running, r0004, MP72, three clients on a local
 * server, 2026-11-15, the room's CREATE GAME default "Friendly Fire is disabled", RulesSet 0; reads only; its files
 * `gate-runner/shadow/out/2026-11-15/q10-hitreg/q18-bridge-counters/` in the private bucket) -- case (b): the presser's
 * teammate under the arch is KILLED with friendly fire disabled, the feed "<the presser> fragged <the teammate> with
 * MPBOMB", the presser's team kills 0 -> 1 (kills, deaths and suicides 0), the teammate's deaths 0 -> 1 (suicides 0);
 * case (a): the other side's victim dead, the presser's kills 0 -> 1, the victim's deaths 0 -> 1 (suicides 0). Why the
 * gate lets it through (reading): r0004's `CZSealBody::OnWeaponHit` (0x5b2360, the twin of r0001 `FUN_005ac670`) skips
 * the friendly-fire return for a round whose flag byte `+4` has bit 4 set (r4 0x5b243c-0x5b2448; r0001 returns at
 * 0x5ac74c), and a scene program's `FIRE_WEAPON` sets that bit on its round online (`FUN_0025ccb0` -> `FUN_003c6ac0`,
 * D:L107308, D:L107322; `FUN_003c6ac0` D:L318232-318235; r4 0x25d79c, 0x25d84c). Was (LATER 1038, built on the reading
 * by the 67 ruling, pending Q18 (b)): the teammate spared with friendly fire off -- the test that said so now says the
 * capture's death.
 */

const MP72 = fixture('RUN/MP72.ZDB');
const ZWEAPON = fixture('RUN/ZWEAPON.ZAR');
const HAVE = MP72 !== null && ZWEAPON !== null;
type V3 = [number, number, number];
/** The SEAL switch's face at z 1831.6, aimed at from the south (`roomWorld.test.ts`; research 213 s4). */
const SWITCH_FACE: V3 = [1089.5, 100.27, 1831.6];
/** Where Q14's victim stood: under `seal_demo_1`'s arch (research 213 §2.2). */
const UNDER_ARCH: V3 = [879.4, 42.5, 1489.0];

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void {}
  of<T extends ServerEvent['type']>(type: T): Extract<ServerEvent, { type: T }>[] {
    return this.events.filter((e) => e.type === type) as Extract<ServerEvent, { type: T }>[];
  }
}

function setUp(seats: number, allowFriendlyFire = false) {
  const map = forkSimMap(simMapFromBytes(MP72!, 'RUN/MP72.ZDB'));
  const kits = { table: readKitTable(ZWEAPON!), map: null };
  let now = 0;
  const room = new Room(map, null, { now: () => now, random: () => 0.5, launchCountdownS: 0, roundSeconds: 600, allowFriendlyFire }, null, kits);
  const clients = new Map<number, Client>();
  const join = (id: number, name: string): Client => {
    const c = new Client();
    clients.set(id, c);
    room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name, map: 'MP72' }, `10.0.0.${id}`);
    return c;
  };
  for (let id = 1; id <= seats; id++) join(id, `p${id}`);
  room.step();
  const seqs = new Map<number, number>();
  const step = (n = 1): void => {
    for (let i = 0; i < n; i++) {
      for (const id of clients.keys()) {
        const p = room.player(id);
        if (!p) continue;
        const seq = Math.max(seqs.get(id) ?? 0, p.sim.seq) + 1;
        seqs.set(id, seq);
        const c: Command = { seq, forward: 0, right: 0, yaw: p.sim.walker.state.yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
        room.binary(id, encodeCommands({ viewTick: room.tick, commands: [c] }));
      }
      now += 1000 / TICK_HZ;
      room.step();
    }
  };
  const ids = [...clients.keys()];
  const seal = ids.filter((id) => room.player(id)!.team === 'seal');
  const terrorist = ids.filter((id) => room.player(id)!.team === 'terrorist');
  const stand = (id: number, at: V3): V3 => {
    room.player(id)!.sim.walker.place(at[0], at[1], at[2]);
    return at;
  };
  /** Player `id` presses `seal_callstrike_1` from 20 u south of its face, the page's aim naming the struck point. */
  const press = (id: number): void => {
    const p = room.player(id)!;
    p.sim.walker.place(1089.5, 95, 1851.4);
    step(10);
    const s = p.sim.walker.state;
    const eye: V3 = [s.x, s.y + EYE_HEIGHT, s.z];
    const d = [SWITCH_FACE[0] - eye[0], SWITCH_FACE[1] - eye[1], SWITCH_FACE[2] - eye[2]], l = Math.hypot(d[0]!, d[1]!, d[2]!);
    const far: V3 = [eye[0] + (d[0]! / l) * 200, eye[1] + (d[1]! / l) * 200, eye[2] + (d[2]! / l) * 200];
    const hit = aimPick(room.map.grid, eye, far)!;
    expect(hit.path).toBe('worldmodel/seal_callstrike_1');
    room.takeDrops();
    const action = room.world.meta.actions.findIndex((x) => x.node === 'seal_callstrike_1');
    room.text(id, { type: 'action', seq: p.sim.seq, action, surface: { path: hit.path, point: hit.point as V3 } });
    expect(room.takeDrops()).toBeNull();
  };
  const name = (id: number): string => `p${id}`;
  /** The kill feed's line a page prints for `room`'s last kill (`killLine`, research 91 §10). */
  const line = (c: Client): string => {
    const k = c.of('kill').at(-1)!;
    return killLine(k.how, k.how === 'orphan' ? k.killerName ?? null : k.killer === null ? null : name(k.killer), name(k.victim), k.weapon);
  };
  /** The room's own counters of a seat (the scoreboard's and the round block's, PF-26). */
  const counts = (id: number) => {
    const p = room.player(id)! as unknown as { score: number; roundScore: number; kills: number; deaths: number; suicides: number; teamKills: number };
    return { score: p.score, roundScore: p.roundScore, kills: p.kills, deaths: p.deaths, suicides: p.suicides, teamKills: p.teamKills };
  };
  return { room, step, stand, press, seal, terrorist, client: (id: number) => clients.get(id)!, line, name, counts, join };
}

describe(`LATER 1038: a switch's scene round is its presser's${HAVE ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it.skipIf(!HAVE)("RED (Q14): a SEAL's press of seal_callstrike_1 kills a Terrorist under seal_demo_1's arch, and every page's feed reads '<the presser> fragged <the victim> with MPBOMB'", () => {
    const s = setUp(2);
    const [S] = s.seal, [T] = s.terrorist;
    expect([S, T].every((x) => x !== undefined)).toBe(true);
    s.stand(T!, UNDER_ARCH);
    const victimBefore = s.counts(T!);
    s.press(S!);
    const before = s.counts(S!);                                  // after the press's own points (the record's 2, PF-14)
    s.step(Math.ceil(0.3 * TICK_HZ));
    expect(s.room.player(T!)!.alive).toBe(false);
    expect(s.room.player(S!)!.alive).toBe(true);
    // WM-SWITCH, Q18 case (a) (proven for the counts: the presser's kills +1, the victim's deaths +1, no suicide). The
    // score is the port's ordinary kill award, +2 (`FUN_00545290` D:L411489-411491, +0xc and +0x3c): Q18 read the
    // presser's round score 0 -> 3, but its round ended on this kill, so the 3 holds whatever the round's end awarded and
    // cannot be separated from the kill's own points (the rig's caveat); it is not pinned.
    expect(s.counts(S!)).toEqual({ ...before, kills: before.kills + 1, score: before.score + 2, roundScore: before.roundScore + 2 });
    expect(s.counts(T!)).toEqual({ ...victimBefore, deaths: victimBefore.deaths + 1 });
    for (const id of [S!, T!]) {
      const kills = s.client(id).of('kill');
      expect(kills).toHaveLength(1);
      expect(kills[0]).toMatchObject({ killer: S, victim: T, weapon: 'MPBOMB' });
      expect(s.line(s.client(id))).toBe(`${s.name(S!)} fragged ${s.name(T!)} with MPBOMB`);
    }
    expect(SCENE_ROUND_PRESSER_READING.enemy).toBe('presser');
  });

  /**
   * A press's program as the switch's (`seal_demo_site1`'s two MPBOMB rounds at the arch's `damage_point2` and
   * `damage_point`), its rounds on a 0.5 s fuse, run for the presser `by` (the context `executeAction` gives a press):
   * the owner is resolved now, at the commands, and the rounds go off 0.5 s on.
   */
  const fused = (s: ReturnType<typeof setUp>, by: number): void => {
    const node = (end: string): string => [...s.room.world.meta.fireNodes!.keys()].find((k) => k.endsWith(`seal_demo_1/arch=arch/${end}`))!;
    const round = (n: number) => ({ op: 'fireWeapon' as const, weapon: 'MPBOMB', ammo: 'MPBOMB Ammo', node: n, f1: 0.5, f2: 0.01 });
    const prog: EffectProgram = { name: 'fused', root: 0, flags: 0, nodes: ['NA', 'NA', 'NA'], sequences: [{ name: 'NA', activation: 1, ops: [round(1), round(2)] }] };
    const a = s.room.world.meta.actions.find((x) => x.node === 'seal_callstrike_1')!;
    expect(s.room.world.runProgram(prog, { root: a.path, nodes: [a.path, node('damage_point2'), node('damage_point')], caller: a.path, valve: a.valve, silent: true, by })).not.toBeNull();
    expect(s.client(by).of('sceneRound')).toEqual([]);           // on their fuse
  };

  /** Three seats: two of a side (the presser `P` and his teammate `M` under the arch), the third by the other arch. */
  const teammates = (ff: boolean) => {
    const s = setUp(3, ff);
    expect(s.seal.length === 2 || s.terrorist.length === 2).toBe(true);
    const side = s.seal.length === 2 ? s.seal : s.terrorist;
    const [P, M] = side as [number, number];
    const other = (s.seal.length === 2 ? s.terrorist : s.seal)[0]!;
    s.stand(other, [1700, 60, 1300]);
    s.stand(M, UNDER_ARCH);
    return { s, P, M };
  };

  it.skipIf(!HAVE)("RED (WM-SWITCH, Q18 case (b)): friendly fire off (the room's default), the presser's teammate under the arch is KILLED -- the presser's team kill: '<the presser> fragged <the teammate> with MPBOMB', the presser's team kills +1 (kills and suicides unchanged), the teammate's deaths +1 (no suicide)", () => {
    const { s, P, M } = teammates(false);
    const mateBefore = s.counts(M);
    const pressed = s.counts(P);                                  // before the press
    s.press(P);
    const before = s.counts(P);                                   // after the press's own points (the record's 2 scored 1: LATER 1038)
    // LATER 1038 (r0004 D4:L169427-169431; reading, pending review): the record's 2 is awarded as 1. Was + 2 -- the room one
    // point over Q18 (b)'s measured -1 (the press, then the team kill's -2).
    expect(before.roundScore).toBe(pressed.roundScore + 1);
    s.step(Math.ceil(0.3 * TICK_HZ));
    expect(s.room.player(M)!.alive).toBe(false);
    expect(s.room.player(P)!.alive).toBe(true);
    for (const id of [P, M]) {
      expect(s.client(id).of('kill')).toHaveLength(1);
      expect(s.client(id).of('kill')[0]).toMatchObject({ killer: P, victim: M, weapon: 'MPBOMB', how: 'teamkill' });
      expect(s.line(s.client(id))).toBe(`${s.name(P)} fragged ${s.name(M)} with MPBOMB`);
    }
    // The kill's own score is the port's ordinary team kill, -2 (`FUN_00545c10` D:L411864-411865; the r0004 twin
    // 0x54a630, its -2 at 0x54a684): Q18 read the presser's round score 0 -> -1 over the press and the kill, where the
    // port books +2 (the press) - 2 = 0 -- the difference is SCENE_ROUND_TEAM_KILL_SCORE_READING's (research 213 §2.2).
    expect(SCENE_ROUND_TEAM_KILL_SCORE_READING).toBe(-2);
    expect(s.counts(P)).toEqual({
      ...before, teamKills: before.teamKills + 1,
      score: before.score + SCENE_ROUND_TEAM_KILL_SCORE_READING, roundScore: before.roundScore + SCENE_ROUND_TEAM_KILL_SCORE_READING,
    });
    expect(s.counts(M)).toEqual({ ...mateBefore, deaths: mateBefore.deaths + 1 });
    expect(SCENE_ROUND_PRESSER_READING.teammate).toBe('presser');
  });

  it("RED (WM-SWITCH): the friendly-fire gate passes a scene round (its +4 bit 4, r4 0x5b243c-0x5b2448) and nothing else: a grenade's teammate is still refused, the backblast's own side and a spectator still are", () => {
    type Side = { readonly team: 'seal' | 'terrorist' };            // one body type, so `ffRefuses`' B takes either side
    const t: Side = { team: 'seal' }, mate: Side = { team: 'seal' }, enemy: Side = { team: 'terrorist' };
    expect(ffRefuses(t, mate, M67.id, false, false, true)).toBeNull();          // a scene round's teammate, friendly fire off
    expect(ffRefuses(t, mate, M67.id, true, false, true)).toBeNull();
    expect(ffRefuses(t, enemy, M67.id, false, false, true)).toBeNull();
    expect(ffRefuses(t, t, M67.id, false, false, true)).toBeNull();
    expect(ffRefuses(t, mate, M67.id, false)).toBe('friendly fire');           // the ordinary blast: unchanged
    expect(ffRefuses(t, mate, M67.id, false, false, false)).toBe('friendly fire');
    expect(ffRefuses(t, mate, ITEM.BACKBLAST, false, false, true)).toBe('backblast');   // r4 0x5b25b0-0x5b25fc, after the gate
    expect(ffRefuses(t, mate, M67.id, false, true, true)).toBe('spectator');    // FUN_002c2fd0, before the gate
  });

  it.skipIf(!HAVE)("with friendly fire on (Q18-b2, the original running: the same team kill, n = 2), the teammate under the arch is the presser's team kill as with it off: '<the presser> fragged <the teammate> with MPBOMB', the presser charged a team kill and -2, the teammate no suicide", () => {
    const { s, P, M } = teammates(true);
    s.press(P);
    const before = s.counts(P);                                   // after the press's own points (the record's 2, PF-14)
    s.step(Math.ceil(0.3 * TICK_HZ));
    expect(s.room.player(M)!.alive).toBe(false);
    expect(s.client(M).of('kill').at(-1)).toMatchObject({ killer: P, victim: M, weapon: 'MPBOMB', how: 'teamkill' });
    expect(s.line(s.client(M))).toBe(`${s.name(P)} fragged ${s.name(M)} with MPBOMB`);
    expect(s.counts(P)).toEqual({ ...before, score: before.score - 2, roundScore: before.roundScore - 2, teamKills: before.teamKills + 1 });
    expect(s.counts(M).suicides).toBe(0);
  });

  it.skipIf(!HAVE)("a run with no presser (a program's EXECUTE_ACTION; the room's world starting the action itself) stays each victim's own: '<the victim> commits suicide with MPBOMB'", () => {
    const s = setUp(2);
    const [S] = s.seal, [T] = s.terrorist;
    s.stand(S!, [1700, 60, 1300]);
    s.stand(T!, UNDER_ARCH);
    s.step(10);
    expect(s.room.world.executeAction('seal_strike1')).toBe(true);
    s.step(Math.ceil(0.3 * TICK_HZ));
    expect(s.room.player(T!)!.alive).toBe(false);
    expect(s.client(S!).of('kill').at(-1)).toMatchObject({ killer: T, victim: T, how: 'suicide' });
    expect(SCENE_ROUND_OWNER_READING).toBe('victim');
  });

  it.skipIf(!HAVE)("RED: a presser who leaves between the command and the blast takes his rounds with him (FUN_005998b0 D:L455516-455519, FUN_003cceb0; r0004 D4:L496536-496538): no blast, nobody hurt, whoever takes his seat number next (SCENE_ROUND_PRESSER_READING.departed)", () => {
    for (const newcomer of [false, true]) {
      const s = setUp(2);
      const [S] = s.seal, [T] = s.terrorist;
      s.stand(S!, [1700, 60, 1300]);
      s.stand(T!, UNDER_ARCH);
      s.step(10);
      fused(s, S!);
      s.room.leave(S!);
      if (newcomer) s.join(S!, 'later');
      s.step(TICK_HZ);
      expect(s.client(T!).of('sceneRound')).toEqual([]);
      expect(s.client(T!).of('kill')).toEqual([]);
      if (newcomer) {
        expect(s.room.player(T!)!.alive).toBe(true);
        expect(s.counts(S!)).toMatchObject({ kills: 0, teamKills: 0, score: 0 });
      }
    }
    expect(SCENE_ROUND_PRESSER_READING.departed).toBe('freed');
  });

  it.skipIf(!HAVE)("a CALL_ANIMATION's callee has the presser when the call's flag bit 0 copies the context (LATER 3178: FUN_0025d5c0 D:L107577-107593), and not without it: a press's program that calls seal_demo_site1", () => {
    for (const inherits of [false, true]) {
      const s = setUp(2);
      const [S] = s.seal, [T] = s.terrorist;
      s.stand(S!, [1700, 60, 1300]);
      s.stand(T!, UNDER_ARCH);
      s.step(10);
      const a = s.room.world.meta.actions.find((x) => x.node === 'seal_callstrike_1')!;
      const call = { op: 'call' as const, anim: 'seal_demo_site1', ...(inherits ? { inherits: true as const } : {}) };
      const caller: EffectProgram = { name: 'caller', root: 0, flags: 0, nodes: ['NA'], sequences: [{ name: 'NA', activation: 1, ops: [call] }] };
      expect(s.room.world.runProgram(caller, { root: a.path, nodes: [a.path], caller: a.path, valve: a.valve, silent: true, by: S! })).not.toBeNull();
      s.step(Math.ceil(0.3 * TICK_HZ));
      expect(s.client(S!).of('sceneRound').map((e) => e.kind)).toEqual(['MPBOMB', 'MPBOMB']);
      expect(s.room.player(T!)!.alive).toBe(false);
      expect(s.client(S!).of('kill').at(-1)).toMatchObject(inherits ? { killer: S, victim: T, how: 'weapon' } : { killer: T, victim: T, how: 'suicide' });
    }
  });
});
