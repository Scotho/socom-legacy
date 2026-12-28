// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { parseAnimSets, ZCMD } from '@s2u/scene';
import { apply4 } from '../../viewer/src/doorMath';
import { simMapFromBytes } from '../../viewer/src/simMap';
import { TICK_HZ } from '../../viewer/src/sim';
import { CALLED_ROUND_OWNER_READING } from '../src/room';
import { DISC, HAVE, NONE, rig, SKIPPED } from './strikeRig';

/**
 * LATER 3178 (research 174 section 10.15): whose an air strike's round is. A `CALL_ANIMATION` whose flag word (+4) has bit
 * 0 copies every entry of the running context to the program it calls (`FUN_0025d5c0` D:L107577-107593), the press's type
 * 9 with it; the launch reads that entry (`FUN_0025ccb0` D:L107284-107300) and the round is the caller's. Without the bit
 * the called program has no type 9 and the round is the console's own player's: each victim his own.
 *
 * Proven for MP61's Whiskey, an enemy killed: the capture J2-SUJO-1 (the original running, r0004, two consoles,
 * 2026-12-22, n = 1; tar sha256 0d2b82dd5e21): the joined SEAL called AIRSTRIKE ON WHISKEY, the Terrorist host stood at
 * the blast point; both feeds "PERIMETER BREACHED", then "2 fragged 1 with Explosion"; the caller 1 kill, the victim 1
 * death and no suicide, on both consoles; the round's owner word the caller's id. A team-mate's death and the caller's own
 * are measured too (three consoles, six strikes; below), that record's review pending. The rest is a reading, pending
 * review: MP61's Foxtrot, MP62, MP82.
 */
/** Each program's calls of a program that fires a round, off the disc's bytes (not through the effect decoder): `caller > callee`, the flag word, the place's index. */
function roundCalls(stem: string): [string, number, number][] {
  const b = new Uint8Array(readFileSync(join(DISC!, `RUN/${stem}.ZDB`)));
  const out: [string, number, number][] = [];
  for (const set of parseAnimSets(Zar.parse(zdbMember(b, parseZdb(b), 'MZANIM.ZAR'))).sets) for (const a of set.anims) for (const q of a.sequences) for (const c of q.commands) {
    if (c.set !== 0 || c.cmd !== ZCMD.CALL_ANIMATION) continue;
    const callee = a.names[c.bytes[7]!]!;
    if (/^(f18_airstrike|destroy_strike|destroy_ladderhit|knockdown_everything)/.test(callee)) out.push([`${a.name} > ${callee}`, c.bytes[4]! | (c.bytes[5]! << 8), c.bytes[10]!]);
  }
  return out;
}

describe.skipIf(!DISC)(`LATER 3178: an air strike's round is its caller's, by the call's flag (dev disc${SKIPPED})`, () => {
  it("the disc: every call from the radio's program to the round carries bit 0, but Foxtrot's first two (0x8) on MP61", () => {
    expect(CALLED_ROUND_OWNER_READING).toEqual({ copied: 'presser', notCopied: 'victim' });
    expect(roundCalls('MP61')).toEqual([
      ['airstrike_anim_1 > f18_airstrike_1', 1, 0], ['airstrike_anim_2 > f18_airstrike_2', 1, 0],
      ['f18_airstrike_1 > destroy_strike_1', 1, 0], ['f18_airstrike_2 > destroy_strike_2', 1, 0],
      ['destroy_strike_1 > knockdown_everything', 9, 1],
      ['destroy_strike_2 > knockdown_everything', 8, 2], ['destroy_strike_2 > knockdown_everything', 8, 3], ['destroy_strike_2 > knockdown_everything', 9, 4],
    ]);
    for (const stem of ['MP62', 'MP82'].filter(HAVE)) {
      const calls = roundCalls(stem);
      expect(calls.length).toBe(stem === 'MP62' ? 7 : 3);
      expect(calls.every(([, flags]) => (flags & 1) === 1), stem).toBe(true);
    }
  });

  it('the census: on every multiplayer map, the calls on the way from a pressed action to a round; only Foxtrot has any without bit 0', () => {
    const MAPS = 'MP1 MP2 MP5 MP6 MP7 MP8 MP9 MP10 MP11 MP12 MP51 MP52 MP53 MP61 MP62 MP64 MP71 MP72 MP73 MP81 MP82 MP83'.split(' ').filter(HAVE);
    const reached: string[] = [], without: string[] = [];
    for (const stem of MAPS) {
      const b = new Uint8Array(readFileSync(join(DISC!, `RUN/${stem}.ZDB`)));
      const anims = new Map<string, { calls: { callee: string; flags: number }[]; fires: boolean }>();
      for (const set of parseAnimSets(Zar.parse(zdbMember(b, parseZdb(b), 'MZANIM.ZAR'))).sets) for (const a of set.anims) {
        if (anims.has(a.name.toLowerCase())) continue;
        const cmds = a.sequences.flatMap((q) => q.commands).filter((c) => c.set === 0);
        anims.set(a.name.toLowerCase(), {
          calls: cmds.filter((c) => c.cmd === ZCMD.CALL_ANIMATION).map((c) => ({ callee: (a.names[c.bytes[7]!] ?? '').toLowerCase(), flags: c.bytes[4]! | (c.bytes[5]! << 8) })),
          fires: cmds.some((c) => c.cmd === ZCMD.FIRE_WEAPON),
        });
      }
      const fires = (n: string, seen = new Set<string>()): boolean => {
        const a = anims.get(n);
        if (!a || seen.has(n)) return false;
        seen.add(n);
        return a.fires || a.calls.some((c) => fires(c.callee, seen));
      };
      const pressed = simMapFromBytes(b, `RUN/${stem}.ZDB`).meta!.actions.flatMap((a) => a.anims.map((n) => n.toLowerCase()));
      const seen = new Set<string>(), queue = [...pressed];
      for (let n = queue.shift(); n !== undefined; n = queue.shift()) {
        if (seen.has(n)) continue;
        seen.add(n);
        for (const c of anims.get(n)?.calls ?? []) {
          if (!fires(c.callee)) continue;
          if (!reached.includes(stem)) reached.push(stem);
          if ((c.flags & 1) === 0) without.push(`${stem} ${n} > ${c.callee} 0x${c.flags.toString(16)}`);
          queue.push(c.callee);
        }
      }
    }
    console.log(`STRIKE-CALLS ${JSON.stringify({ maps: MAPS.length, reached, without })}`);
    expect(reached).toEqual(['MP61', 'MP62', 'MP73', 'MP82'].filter(HAVE));
    expect(without).toEqual(['MP61 destroy_strike_2 > knockdown_everything 0x8', 'MP61 destroy_strike_2 > knockdown_everything 0x8']);
  }, 600_000);

  for (const [who, sides, caller, victim] of [
    ['the joined SEAL calls and the host dies (J2-SUJO-1)', ['terrorist', 'seal'], 2, 1],
    ['the host calls and the joined player dies', ['seal', 'terrorist'], 1, 2],
  ] as const) {
    it(`Whiskey, ${who}: the caller's kill with Explosion, in the feed, the counters, the round's results, the match record and the replay; access2 is open first`, async () => {
      const h = await rig('MP61', [...sides]);
      h.call(caller, 'AIRSTRIKE ON WHISKEY');
      h.stand(victim, h.nodeAt('astrike1'));
      const wall = 'worldmodel/access2/access2=access2/good_parts';
      let opened = -1;
      for (let i = 0; i < 25 * TICK_HZ && h.room.player(victim)!.alive; i++) { if (opened < 0 && !h.room.world.isActive(wall)) opened = h.room.tick; h.step(); }
      expect(h.room.player(victim)!.alive).toBe(false);
      // The breach before the kill: the wall's nodes, which the page's PERIMETER BREACHED watcher reads, turned over a second earlier.
      expect(opened).toBeGreaterThan(0);
      expect(h.room.tick - opened).toBeGreaterThan(TICK_HZ);
      for (const page of [1, 2]) {
        expect(h.kills(page)).toHaveLength(1);
        expect(h.kills(page)[0]).toMatchObject({ killer: caller, victim, weapon: 'Explosion', how: 'weapon' });
        expect(h.line(page)).toBe(`p${caller} fragged p${victim} with Explosion`);
      }
      expect(h.counts(caller)).toEqual({ ...NONE, kills: 1 });
      expect(h.counts(victim)).toEqual({ ...NONE, deaths: 1 });
      for (let i = 0; i < 60 * TICK_HZ && !h.reports.length; i++) h.step();
      expect(h.clients.get(1)!.of('eliminated')).toEqual([expect.objectContaining({ winner: 'seal' })]);   // the last man: the round ends on it
      const seat = (id: number) => h.reports[0]!.seats.find((s) => s.id === id)!;
      expect(seat(caller)).toMatchObject({ kills: 1, roundKills: 1, deaths: 0, stats: { suicides: 0, teamKills: 0 } });
      expect(seat(victim)).toMatchObject({ kills: 0, roundKills: 0, deaths: 1, stats: { suicides: 0 } });
      // J2-SUJO-1's scores: the joined caller 8 (2 + 5 + 1), the dead Terrorist host 1, the breach's. A host who calls has both.
      expect([seat(caller).score, seat(victim).score]).toEqual(caller === 1 ? [9, 0] : [8, 1]);
      expect(h.reports[0]!.wins).toEqual({ seal: 1, terrorist: 0 });
      const rows = h.record.round(1).events.filter((e) => e.kind === 'kill');
      expect(rows).toEqual([expect.objectContaining({ killer: String(100 + caller), victim: String(100 + victim), weapon: 'Explosion', how: 'weapon' })]);
      const told = h.replayed().flatMap((r) => (r.kind === 'event' && r.event.type === 'kill' ? [r.event] : []));
      expect(told).toEqual([expect.objectContaining({ killer: caller, victim, weapon: 'Explosion', how: 'weapon' })]);
    }, 300_000);
  }

  it('the caller under his own Whiskey: his suicide, one death, no kill, 2 points lost', async () => {
    const h = await rig('MP61', ['terrorist', 'seal']);
    h.call(2, 'AIRSTRIKE ON WHISKEY');
    h.stand(2, h.nodeAt('astrike1'));
    const score = h.room.player(2)!.score;
    h.untilDead(2);
    expect(h.room.player(2)!.score - score).toBe(-2);
    expect(h.kills()[0]).toMatchObject({ victim: 2, weapon: 'Explosion', how: 'suicide' });
    for (const page of [1, 2]) expect(h.line(page)).toBe('p2 commits suicide with Explosion');
    expect(h.record.round(1).events.filter((e) => e.kind === 'kill')).toEqual([expect.objectContaining({ victim: '102', weapon: 'Explosion', how: 'suicide' })]);
    expect(h.counts(2)).toEqual({ ...NONE, deaths: 1, suicides: 1 });
    expect(h.counts(1)).toEqual(NONE);
  }, 300_000);

  // The owner, 2026-12-22: "An airstrike that hits the caller's own team: yes, do whatever the original game does."
  // Measured on it (r0004, three consoles, MP61 Breach, respawn off, 2026-12-22; `agent/spc-teammate-strike` 16242f4452,
  // docs/records/spc-teammate-strike; research 174 section 10.15): six strikes, three with friendly fire off and three on,
  // the same counters either way. The caller hosted and stood at the radio (or under it), his team-mate and the Terrorist
  // 10.07 units from the burst, where that record put them. How far the blast reaches is not in it, and not tested here.
  const BURST = [375, 1413.8] as const;
  for (const friendlyFire of [false, true]) for (const under of [false, true]) {
    it(`measured: Whiskey on the caller's team-mate and an enemy${under ? ' and the caller himself' : ''}, friendly fire ${friendlyFire ? 'on' : 'off'}: all die, a kill and a team kill to the caller${under ? ', and his own suicide' : ''}`, async () => {
      const h = await rig('MP61', ['seal', 'seal', 'terrorist'], friendlyFire);
      const picked = h.room.tick;
      h.call(1, 'AIRSTRIKE ON WHISKEY');
      const put = (id: number, x: number, z: number): void => { h.room.player(id)!.sim.walker.place(x, 50.8, z); };
      put(2, BURST[0] - 10, BURST[1]); put(3, BURST[0] + 10, BURST[1]);
      if (under) put(1, BURST[0], BURST[1] + 10);
      const wall = 'worldmodel/access2/access2=access2/good_parts';
      const score = [1, 2, 3].map((id) => h.room.player(id)!.score);
      const got = (id: number): number => h.room.player(id)!.score - score[id - 1]!;
      let opened = -1;
      for (let i = 0; i < 25 * TICK_HZ && h.kills().length === 0; i++) { h.step(); if (opened < 0 && !h.room.world.isActive(wall)) opened = h.room.tick; }
      const died = h.room.tick;
      h.step(2);                                                     // the original's deaths land within two 0.25 s reads
      expect(h.kills()).toHaveLength(under ? 3 : 2);
      for (const page of [1, 2, 3]) {
        expect(h.kills(page).find((k) => k.victim === 2)).toMatchObject({ killer: 1, weapon: 'Explosion', how: 'teamkill' });
        expect(h.kills(page).find((k) => k.victim === 3)).toMatchObject({ killer: 1, weapon: 'Explosion', how: 'weapon' });
        if (under) expect(h.kills(page).find((k) => k.victim === 1)).toMatchObject({ weapon: 'Explosion', how: 'suicide' });
      }
      expect(h.counts(1)).toEqual({ kills: 1, deaths: under ? 1 : 0, suicides: under ? 1 : 0, teamKills: 1 });
      expect(h.counts(2)).toEqual({ ...NONE, deaths: 1 });
      expect(h.counts(3)).toEqual({ ...NONE, deaths: 1 });
      // +1 at the breach, which is the HOST's own player's (here the caller: section 10.15, "The breach's point"), +2 the
      // enemy, -2 the team-mate, -2 his own death.
      expect([got(1), got(2), got(3)]).toEqual([under ? -1 : 1, 0, 0]);
      // The breach to the deaths: 2.05 to 2.31 s between reads 0.25 s apart. The pick to the deaths: 19.7 to 20.3 s.
      expect(opened).toBeGreaterThan(0);
      expect((died - opened) / TICK_HZ).toBeGreaterThan(1.8);
      expect((died - opened) / TICK_HZ).toBeLessThan(2.6);
      expect((died - picked) / TICK_HZ).toBeGreaterThan(19.4);
      expect((died - picked) / TICK_HZ).toBeLessThan(20.8);
      if (under) return;                                             // both sides dead: who wins is another rule's
      for (let i = 0; i < 60 * TICK_HZ && !h.reports.length; i++) h.step();
      expect(h.reports[0]!.wins).toEqual({ seal: 1, terrorist: 0 });
      // With the round's end: 6 more for the caller (won, alive), 5 for the dead team-mate, none for the loser, as recorded.
      const seat = (id: number) => h.reports[0]!.seats.find((r) => r.id === id)!;
      expect([1, 2, 3].map((id) => seat(id).score - score[id - 1]!)).toEqual([7, 5, 0]);
    }, 300_000);
  }

  it('NOT CAPTURED: a caller dead before the round still owns it; one who left before it owns nothing, the victim his own (the lookup at the launch, FUN_0029e4e0 D:L107287-107297)', async () => {
    const dead = await rig('MP61', ['terrorist', 'seal', 'seal']);
    dead.call(2, 'AIRSTRIKE ON WHISKEY');
    dead.stand(1, dead.nodeAt('astrike1'));
    (dead.room as unknown as { kill(v: unknown, k: unknown, w: string, how: string, cause: number): void }).kill(dead.room.player(2), dead.room.player(2), 'x', 'fall', 0);
    dead.untilDead(1);
    expect(dead.kills().at(-1)).toMatchObject({ killer: 2, victim: 1, how: 'weapon' });
    const left = await rig('MP61', ['terrorist', 'seal', 'seal']);
    left.call(2, 'AIRSTRIKE ON WHISKEY');
    left.stand(1, left.nodeAt('astrike1'));
    left.room.leave(2);
    left.clients.delete(2);
    left.untilDead(1);
    expect(left.kills().at(-1)).toMatchObject({ victim: 1, how: 'suicide', weapon: 'Explosion' });
  }, 300_000);

  it("Foxtrot: a death at astrike2_1 is the victim's own, that call having no bit 0; one the last round alone reaches is the caller's", async () => {
    const own = await rig('MP61', ['terrorist', 'seal']);
    own.call(2, 'AIRSTRIKE ON FOXTROT');
    own.stand(1, own.nodeAt('astrike2_1'));
    own.untilDead(1);
    expect(own.kills()[0]).toMatchObject({ victim: 1, weapon: 'Explosion', how: 'suicide' });
    expect(own.counts(2)).toEqual(NONE);
    const his = await rig('MP61', ['terrorist', 'seal']);
    his.call(2, 'AIRSTRIKE ON FOXTROT');
    // Out of the first two rounds' reach until they have gone off, then at the third's place.
    for (let i = 0; i < 25 * TICK_HZ && his.clients.get(1)!.of('sceneRound').length < 2; i++) his.step();
    his.stand(1, his.nodeAt('astrike2_2'));
    his.untilDead(1);
    expect(his.clients.get(1)!.of('sceneRound')).toHaveLength(3);
    expect(his.kills()[0]).toMatchObject({ killer: 2, victim: 1, weapon: 'Explosion', how: 'weapon' });
    expect(his.counts(2)).toEqual({ ...NONE, kills: 1 });
  }, 300_000);

  it.skipIf(!HAVE('MP62'))("a reading, no capture: MP62 Enowapi's Delta and both of Echo's rounds are the caller's", async () => {
    for (const [name, node] of [['AIRSTRIKE ON DELTA', 'astrike1'], ['AIRSTRIKE ON ECHO', 'astrike2_1'], ['AIRSTRIKE ON ECHO', 'astrike2_2']] as const) {
      const h = await rig('MP62', ['terrorist', 'seal']);
      h.call(2, name);
      h.stand(1, h.nodeAt(node));
      h.untilDead(1);
      expect(h.kills()[0], `${name} ${node}`).toMatchObject({ killer: 2, victim: 1, weapon: 'Explosion', how: 'weapon' });
    }
  }, 300_000);

  it.skipIf(!HAVE('MP82'))("a reading, no capture: MP82's Whiskey, whose four rounds stand at the called program's own nodes, is the caller's", async () => {
    const h = await rig('MP82', ['terrorist', 'seal']);
    h.call(2, 'AIRSTRIKE ON WHISKEY');
    const program = h.room.world.meta.scene!.programs.find((p) => p.program.name === 'knockdown_everything')!.program;
    const node = program.sequences.flatMap((s) => s.ops).find((o) => o.op === 'fireWeapon')!;
    const path = [...h.room.world.meta.fireNodes!.keys()].find((k) => k.split(/[/=]/).at(-1)!.toLowerCase() === program.nodes[(node as { node: number }).node]!.toLowerCase())!;
    h.stand(1, apply4(h.room.world.meta.fireNodes!.get(path)! as number[], 0, 0, 0));
    h.untilDead(1);
    expect(h.kills()[0]).toMatchObject({ killer: 2, victim: 1, weapon: 'Explosion', how: 'weapon' });
  }, 300_000);
});
