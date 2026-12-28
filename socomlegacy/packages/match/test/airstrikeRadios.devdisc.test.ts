// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { NODE_ROOT, probeGround, readKitTable, type EffectProgram, type ThrowableRecord } from '@s2u/scene';
import { apply4 } from '../../viewer/src/doorMath';
import { loadSimMap } from '../../viewer/src/simMap';
import { fragmentDamage } from '../../viewer/src/net/damage';
import { CALL_PLACE_POSITION_READING, WorldState } from '../../viewer/src/worldState';
import { applySceneDeath, applySnapshotWorld } from '../../viewer/src/net/client';
import { NODE_REF_SEARCH_3_READING } from '../../viewer/src/mapMeta';
import {
  actionAtPick, aimPick, encodeCommands, EYE_HEIGHT, PROTOCOL_VERSION, TICK_HZ, type Command, type MapAction, type ServerEvent,
} from '../../viewer/src/sim';
import { Room, type Conn } from '../src/room';

/**
 * Lane SJ, MP61 Sujo's two air strikes in the room (research 174 sections 4 and 10; cards R1, R2, R4, R5, R8; reading,
 * pending review), read off the disc and asked for as the radio menu asks (a row picked at a radio: `{ action: <the
 * row's record>, surface: <the press's surface> }`). What each pins:
 *
 * - the menu case: one radio offers both rows (`FUN_0022ef10` D:L81181-81211, `FUN_00594350` a type test, not a reach
 *   test): the record the reticle names is a tcm record at any distance, and the row picked runs its own program;
 * - the team gate (`FUN_00592d50` D:L452003-452011): the record's mask (`team 0`, the SEALs' bit) refuses a Terrorist;
 * - the availability (`FUN_002b46f0` D:L156872-156888): refused while the row's own program runs, taken again once it
 *   ended (no once-a-round limit: MP61's records carry no `one_shot`) -- `airstrike_anim_1` ends at once, so a pick during
 *   the wait is taken; the strike it calls starts once (`FUN_00270ef0`: no copy bit), and not at all after `f18_airstrike_1`
 *   invalidated itself (LANE SJ-CARRY round 3, research 174 section 10.3) -- the capture SUJO-STRIKE-r0004 (proven) saw a
 *   pick at +5 s taken with no second strike;
 * - the strike's own steps: its rounds born at its calls' places (`CALL_PLACE_ROOT_FIRE_READING`; proven for the captured
 *   rounds by SUJO-STRIKE-r0004, `CAPTURED` below: Whiskey one at about 20 s, Foxtrot two at about 18 s and one at about
 *   20 s), and Whiskey's access2 opened by the program's own WAIT 18 -- SUJO-STRIKE-r0004: at +543 ticks of the pick, the
 *   earlier SUJO-RADIO-r0004 (as reported) 533-550;
 * - the blast's record off the disc (the capture's read agrees: damage 8.0, radius 150.0) and its owner
 *   (`CALLED_ROUND_OWNER_READING`: the caller's; `./strikeOwner.devdisc.test.ts` holds the rule);
 * - the next round: both radios and access2 back (`NODE_REF_SEARCH_3_READING`).
 *
 * The rounds the room fires are held to the capture's own numbers (within 0.01 u) and to `strikePoints`, which derives
 * them from the map's decoded programs and placements -- each `CALL_ANIMATION` with a place, reached from the row's own
 * programs, whose callee fires at its rootless -7: the place node's world position (`MapMeta.worlds`, from its origin:
 * the strikes' calls carry flags 8 or 9, so no flag-0x10 or 0x20 vector moves them; research 174 10.13) plus the
 * command's offset. The closed #848 measured the same four points (`69af599de6`).
 * The bodies case is a reading: no capture read a body's health at a strike. Not pinned, not built: the ladder out of
 * traversal after Foxtrot (card R6), a late joiner's view (R7), the PERIMETER BREACHED lines.
 */
const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? join(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => !!d && existsSync(join(d, 'RUN/MP61.ZDB')) && existsSync(join(d, 'RUN/ZWEAPON.ZAR')));

type V3 = [number, number, number];
type Live = { alive: boolean; health: { hp: number[] }; kills: number };
class Client implements Conn {
  events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* nothing */ }
  of<T extends ServerEvent['type']>(type: T): Extract<ServerEvent, { type: T }>[] { return this.events.filter((e) => e.type === type) as Extract<ServerEvent, { type: T }>[]; }
}

const ACCESS2 = 'worldmodel/access2/access2=access2';
const ACCESS2_OPEN = [`${ACCESS2}/good_parts off`, `${ACCESS2}/good_parts/di_good off`, `${ACCESS2}/whats_left on`];
const RADIO = 'worldmodel/radio_strike/radio_portable=radio_portable/radio_call';
const FOXTROT_TURNED = ['worldmodel/ladder_astrike2 off', 'worldmodel/pigeon_coop/pigeon_coop_destroyed on', 'worldmodel/pigeon_coop/pigeon_coop_healthy off'];
/**
 * The capture SUJO-STRIKE-r0004 (proven: the original running, r0004; 7 Whiskey and 2 Foxtrot runs, the ticks from the
 * pick the same in each): where each strike's rounds are born -- Whiskey one, at astrike1 (+604 ticks); Foxtrot three, at
 * astrike2_1 and the pigeon coop (+543) and astrike2_2 (+604). Its access2 falls at +543. Its numbers, as recorded.
 */
const CAPTURED = {
  whiskey: [[375.00, 52.00, 1413.79]] as V3[],
  foxtrot: [[906.22, 42.35, 1901.11], [914.56, 67.24, 1807.51], [984.74, 63.16, 1739.07]] as V3[],
};
/** Two points within 0.01 u on each axis: the capture records two decimals. */
const near = (a: readonly number[], b: readonly number[]): boolean => [0, 1, 2].every((k) => Math.abs(a[k]! - b[k]!) <= 0.01);
/** Each point of `got` near its own point of `want`, the two in the same order once sorted by x. */
const nearAll = (got: readonly V3[], want: readonly V3[]): boolean => {
  const sort = (l: readonly V3[]): V3[] => [...l].sort((p, q) => p[0] - q[0]);
  const g = sort(got), w = sort(want);
  return g.length === w.length && g.every((p, i) => near(p, w[i]!));
};

/** A BREACH room on map `stem` (MP61 Sujo by default; MP62 Enowapi for its strikes) with a SEAL and a Terrorist seated. */
async function sujo(stem: 'MP61' | 'MP62' = 'MP61') {
  const map = { ...await loadSimMap(new FsAssetSource(DISC!), `RUN/${stem}.ZDB`), gameType: 1 as const };
  const kits = { table: readKitTable(readFileSync(join(DISC!, 'RUN/ZWEAPON.ZAR'))), map: null };
  let now = 0;
  const room = new Room(map, null, { now: () => now, random: () => 0.5, launchCountdownS: 0, rules: 'classic', roundSeconds: 900 }, null, kits);
  // The programs the room's world starts, by name (an action's own, a call's, an executed action's): `runProgram` is the
  // one start every path takes; null, nothing started (an animation invalidated this round).
  const started = new Map<string, number>();
  const runProgram = room.world.runProgram.bind(room.world);
  room.world.runProgram = (program, ctx, action = -1) => {
    const run = runProgram(program, ctx, action);
    if (run) started.set(program.name.toLowerCase(), (started.get(program.name.toLowerCase()) ?? 0) + 1);
    return run;
  };
  const starts = (name: string): number => started.get(name.toLowerCase()) ?? 0;
  const clients = new Map<number, Client>();
  for (const id of [1, 2]) {
    const c = new Client();
    clients.set(id, c);
    room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name: `p${id}`, map: stem }, `192.0.2.${id}`);
  }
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
  step(10);
  const seal = room.player(1)!.team === 'seal' ? 1 : 2, terrorist = 3 - seal;
  expect(room.player(seal)!.team).toBe('seal');
  expect(room.player(terrorist)!.team).toBe('terrorist');
  const action = (node: string): MapAction => room.world.meta.actions.find((a) => a.node === node)!;
  const index = (a: MapAction): number => room.world.meta.actions.indexOf(a);
  /** A floor in reach of radio node `a` from which the aim at it strikes it: the feet and the struck surface. */
  const standAt = (a: MapAction): { feet: V3; surface: { path: string; point: V3 } } => {
    for (const r of [14, 18, 22, 10, 26, 6, 28]) for (let deg = 0; deg < 360; deg += 10) {
      const x = a.at[0] + r * Math.sin(deg * Math.PI / 180), z = a.at[2] + r * Math.cos(deg * Math.PI / 180);
      for (const h of probeGround(room.map.grid, x, z)) {
        if (h.normal[1] < 0.8 || Math.abs(h.y - a.at[1]) > 45) continue;
        const feet: V3 = [x, h.y, z], eye: V3 = [x, h.y + EYE_HEIGHT, z];
        const d = [a.at[0] - eye[0], a.at[1] - eye[1], a.at[2] - eye[2]], l = Math.hypot(d[0]!, d[1]!, d[2]!);
        const hit = aimPick(room.map.grid, eye, [eye[0] + (d[0]! / l) * 200, eye[1] + (d[1]! / l) * 200, eye[2] + (d[2]! / l) * 200]);
        if (!hit || !(hit.path === a.path || hit.path.startsWith(`${a.path}/`) || hit.path.startsWith(`${a.path}=`))) continue;
        const surface = { path: hit.path, point: [hit.point[0]!, hit.point[1]!, hit.point[2]!] as V3 };
        if (actionAtPick([a], surface, feet) !== null) return { feet, surface };
      }
    }
    throw new Error(`${stem} ${a.node}: no floor in reach with a line to the radio`);
  };
  /** Seat `id` put on `feet` and settled, then asks for row `row` at `surface`; the room's refusals since the last call. */
  const ask = (id: number, row: MapAction, at: { feet: V3; surface: { path: string; point: V3 } }): Record<string, number> => {
    room.takeDrops();
    const p = room.player(id)!;
    p.sim.walker.place(at.feet[0], at.feet[1], at.feet[2]);
    step(10);
    room.text(id, { type: 'action', seq: p.sim.seq, action: index(row), surface: at.surface });
    step(2);
    return room.takeDrops() ?? {};
  };
  /** Each seat's own spawn: where it is parked between asks, far from the radio. */
  const homes = new Map<number, V3>([seal, terrorist].map((id) => { const s = room.player(id)!.sim.walker.state; return [id, [s.x, s.y, s.z] as V3]; }));
  const home = (id: number): V3 => homes.get(id)!;
  const park = (id: number): void => { const at = home(id); room.player(id)!.sim.walker.place(at[0], at[1], at[2]); };
  const rounds = (): string[] => clients.get(1)!.of('sceneRound').map((r) => `${r.kind} ${r.at.map((v) => v.toFixed(1)).join(' ')}`);
  /** The rounds told so far, their points as the room sent them (unrounded), in the order they went off. */
  const roundsAt = (): V3[] => clients.get(1)!.of('sceneRound').map((r) => [r.at[0], r.at[1], r.at[2]] as V3);
  /**
   * A floor 60-90 u from radio node `a`, clear of its stands (at most 28 u) and some 950 u from every strike point: where
   * a seat waits a strike out, so no body the strike reaches ends the round under a case that is not about bodies.
   */
  const aside = (a: MapAction): V3 => {
    for (const r of [60, 70, 80, 90]) for (let deg = 0; deg < 360; deg += 15) {
      const x = a.at[0] + r * Math.sin(deg * Math.PI / 180), z = a.at[2] + r * Math.cos(deg * Math.PI / 180);
      for (const g of probeGround(room.map.grid, x, z)) if (g.normal[1] >= 0.8 && Math.abs(g.y - a.at[1]) <= 45) return [x, g.y, z];
    }
    throw new Error(`${stem} ${a.node}: no floor aside the radio`);
  };
  /** Steps the room to `seconds` after the tick `from` (a pick), or not at all when it is there already. */
  const until = (from: number, seconds: number): void => { const n = from + Math.round(seconds * TICK_HZ) - room.tick; if (n > 0) step(n); };
  // The flown debris a silent run leaves off is not the strike's state (DEBRIS_NODE_READING).
  const turned = (): string[] => room.world.states().map((s) => `${s.path} ${s.active ? 'on' : 'off'}`)
    .filter((t) => !/pigeon_coop_destroyed\/part\d/.test(t)).sort();
  const actions = (): Extract<ServerEvent, { type: 'action' }>[] => clients.get(1)!.of('action');
  const live = (id: number): Live => room.player(id)! as unknown as Live;
  const nextRound = (): void => { (room as unknown as { startRound(newMatch: boolean): void }).startRound(false); step(TICK_HZ); };
  const blastRecord = (): ThrowableRecord => {
    const r = room as unknown as { sceneWeapon(w: string): string | null; thrown(k: string): { record: ThrowableRecord } | null };
    const kind = r.sceneWeapon('exploding_fuel');
    expect(kind).not.toBeNull();
    return r.thrown(kind!)!.record;
  };
  /**
   * The rounds row `a` fires, derived from the decoded data: its programs and every program they call, each call with a
   * place whose callee fires a round at its own -7 -- the place node's world position (its one placement by name in
   * `MapMeta.worlds`, from its origin) plus the round's offset -- as the room formats a `sceneRound` (`<kind> x y z`, one
   * decimal), sorted. It asked a flag 2 (`atContext`) of the round until LANE SJ-CARRY round 4: that was this test's own
   * model of `CALL_PLACE_POSITION_READING`; the capture SUJO-STRIKE-r0004 shows the original's rounds born at these
   * places with no flag 2 on the disc's command (`CALL_PLACE_ROOT_FIRE_READING`), so the condition is dropped.
   */
  const strikePoints = (a: MapAction): string[] => {
    const meta = room.world.meta, programs = new Map<string, EffectProgram>();
    for (const p of meta.scene?.programs ?? []) if (!programs.has(p.program.name.toLowerCase())) programs.set(p.program.name.toLowerCase(), p.program);
    const kindOf = (w: string): string => (room as unknown as { sceneWeapon(w: string): string | null }).sceneWeapon(w) ?? w;
    const placeOf = (name: string): V3 => {
      const n = name.toLowerCase();
      const paths = [...(meta.worlds?.keys() ?? [])].filter((path) => { const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('=')); return path.slice(cut + 1).toLowerCase() === n; });
      expect(paths, `the place node ${name}: one placement`).toHaveLength(1);
      const p = apply4(meta.worlds!.get(paths[0]!)! as number[], 0, 0, 0);
      return [p[0], p[1], p[2]];
    };
    const out: string[] = [], seen = new Set<string>();
    const walk = (name: string): void => {
      const prog = programs.get(name.toLowerCase());
      if (!prog || seen.has(prog.name.toLowerCase())) return;
      seen.add(prog.name.toLowerCase());
      for (const seq of prog.sequences) for (const op of seq.ops) {
        // An EXECUTE_ACTION runs another record's programs (`FUN_002b4e80` by its valve): walked as well.
        if (op.op === 'executeAction') { for (const n of meta.actions.find((x) => x.valve.toLowerCase() === op.anim.toLowerCase())?.anims ?? []) walk(n); continue; }
        if (op.op !== 'call') continue;
        const callee = programs.get(op.anim.toLowerCase());
        if (op.place !== undefined && callee) {
          const placeName = prog.nodes[op.place];
          for (const cs of callee.sequences) for (const f of cs.ops) {
            if (f.op !== 'fireWeapon' || f.node !== NODE_ROOT || placeName === undefined) continue;
            const at = placeOf(placeName), off = f.offset ?? [0, 0, 0];
            out.push(`${kindOf(f.weapon)} ${[at[0] + off[0], at[1] + off[1], at[2] + off[2]].map((v) => v.toFixed(1)).join(' ')}`);
          }
        }
        walk(op.anim);
      }
    };
    for (const anim of a.anims) walk(anim);
    return out.sort();
  };
  return { room, map, step, seal, terrorist, action, index, standAt, ask, park, rounds, roundsAt, aside, until, turned, actions, live, nextRound, blastRecord, home, strikePoints, starts };
}

describe.skipIf(!DISC)(`lane SJ: MP61 air strikes in the room (dev disc${DISC ? '' : ': SOCOM_DISC / SOCOM_PC_ROOT absent -- skipped'})`, () => {
  it('the disc: two tcm SWITCH records with team 0 under one radio, and exploding_fuel reads damage 8 and radius 150', async () => {
    const h = await sujo();
    const w = h.action('radio_call_1'), f = h.action('radio_call_2');
    expect(w).toMatchObject({ type: 'SWITCH', tcm: true, teams: [0], descriptor: 'AIRSTRIKE ON WHISKEY' });
    expect(f).toMatchObject({ type: 'SWITCH', tcm: true, teams: [0], descriptor: 'AIRSTRIKE ON FOXTROT' });
    expect(w.oneShot).toBeFalsy();
    expect(f.oneShot).toBeFalsy();
    expect([w.path, f.path]).toEqual([`${RADIO}/radio_call_1`, `${RADIO}/radio_call_2`]);
    // The ammo record through the kit table reader (research 174 section 6: rating 8, radius 15 m); the capture read
    // 8.0 and 150.0 at the fire.
    const rec = h.blastRecord();
    expect(rec.explosionDamage).toBe(8);
    expect(rec.explosionRadius).toBe(150);
    expect(CALL_PLACE_POSITION_READING).toBeTypeOf('string');
    expect(NODE_REF_SEARCH_3_READING).toEqual({ search: 3 });   // the constant as mapMeta.ts exports it (the review's S1)
  }, 300_000);

  it('Whiskey at radio 1: taken; access2 opens at about 18 s, its one round at astrike1 at about 20 s; re-asked at 5 s it is taken and strikes no second time; asked again after its end it is taken and changes nothing', async () => {
    const h = await sujo();
    const w = h.action('radio_call_1'), f = h.action('radio_call_2');
    const at1 = h.standAt(w);
    const at2 = h.standAt(f);                                    // found before Whiskey turns radio_call_1 off
    const aside = h.aside(w);
    h.room.player(h.terrorist)!.sim.walker.place(aside[0], aside[1], aside[2]);   // out of every blast
    expect(h.ask(h.seal, w, at1)).toEqual({});
    const pick = h.room.tick - 2;                                // the ask's text went in two steps before its return
    expect(h.actions()).toMatchObject([{ action: h.index(w), by: h.seal }]);
    h.park(h.seal);
    // At 5 s, asked at the radio by its other node (SUJO-STRIKE-r0004: offered, taken, no second strike; at +0.2 s the
    // original offered no row, its first menu still closing -- the page's menu, not the room). The row's own program,
    // `airstrike_anim_1`, has ended (a valve, its node off, one call), so `FUN_002b46f0` and `FUN_002b44e0` (the action's
    // `+0x10`, its own instance only, D:L156798, D:L156879-156881) take it and it runs again; its call of
    // `f18_airstrike_1` (0x22, no copy bit) starts nothing (`FUN_00270ef0` D:L119142-119216): one strike.
    h.until(pick, 5);
    expect(h.ask(h.seal, w, at2)).toEqual({});
    expect(h.actions()).toMatchObject([{ action: h.index(w), by: h.seal }, { action: h.index(w), by: h.seal }]);
    expect(['airstrike_anim_1', 'f18_airstrike_1', 'destroy_strike_1'].map((n) => h.starts(n))).toEqual([2, 1, 1]);
    h.park(h.seal);
    // access2 falls at about 18 s (SUJO-STRIKE-r0004: +543 ticks), with no round then.
    h.until(pick, 17.5);
    for (const t of ACCESS2_OPEN) expect(h.turned()).not.toContain(t);
    expect(h.room.world.isActive(`${ACCESS2}/good_parts`)).toBe(true);
    h.until(pick, 19.8);
    expect(h.room.world.isActive(`${ACCESS2}/good_parts`)).toBe(false);   // its collision inactive: the wall open
    expect(h.turned()).toEqual(expect.arrayContaining(ACCESS2_OPEN));
    expect(h.roundsAt()).toEqual([]);
    const opened = h.turned();
    // Its one round at about 20 s (+604), born at astrike1's own position (CALL_PLACE_ROOT_FIRE_READING); the strike's
    // points derived from the decoded calls agree; nothing in the scene changes at the round.
    h.until(pick, 20.5);
    expect(nearAll(h.roundsAt(), CAPTURED.whiskey), JSON.stringify(h.roundsAt())).toBe(true);
    expect([...h.rounds()].sort()).toEqual(h.strikePoints(w));
    expect(h.turned()).toEqual(opened);
    h.until(pick, 30);                                           // the program ended
    expect(h.room.world.actionRefusal(h.index(w))).toBeNull();
    const after = h.turned();
    expect(after).toContain(`${RADIO}/radio_call_1 off`);
    // Again, at radio_call_2 (radio_call_1 is off): taken -- no once-a-round limit -- and harmless: `f18_airstrike_1`
    // invalidated itself 5 s after its start (INVALIDATE_ANIMATION_READING), so the call starts nothing this round.
    expect(h.ask(h.seal, w, at2)).toEqual({});
    expect(h.actions()).toHaveLength(3);
    h.park(h.seal);
    h.step(24 * TICK_HZ);
    expect(h.turned()).toEqual(after);
    expect(['f18_airstrike_1', 'destroy_strike_1'].map((n) => h.starts(n))).toEqual([1, 1]);
    expect(h.roundsAt()).toHaveLength(1);
  }, 300_000);

  it('Foxtrot asked at radio 1 (the menu case): taken; its three rounds at its three places, two at about 18 s and one at about 20 s; what it wrecks', async () => {
    const h = await sujo();
    const w = h.action('radio_call_1'), f = h.action('radio_call_2');
    const aside = h.aside(w);
    h.room.player(h.terrorist)!.sim.walker.place(aside[0], aside[1], aside[2]);   // out of every blast
    expect(h.ask(h.seal, f, h.standAt(w))).toEqual({});
    const pick = h.room.tick - 2;
    expect(h.actions()).toMatchObject([{ action: h.index(f), by: h.seal }]);
    h.park(h.seal);
    expect(h.rounds()).toEqual([]);
    // SUJO-STRIKE-r0004: two rounds at +543 (astrike2_1, the pigeon coop), one at +604 (astrike2_2).
    h.until(pick, 17.5);
    expect(h.roundsAt()).toEqual([]);
    h.until(pick, 19.5);
    expect(nearAll(h.roundsAt(), CAPTURED.foxtrot.slice(0, 2)), JSON.stringify(h.roundsAt())).toBe(true);
    h.until(pick, 24);
    expect(nearAll(h.roundsAt(), CAPTURED.foxtrot), JSON.stringify(h.roundsAt())).toBe(true);
    expect([...h.rounds()].sort()).toEqual(h.strikePoints(f));   // derived from the decoded calls: the same points
    expect(h.turned()).toEqual([...FOXTROT_TURNED, `${RADIO}/radio_call_2 off`].sort());
  }, 300_000);

  it('a seat that cannot see the radio asking for either row is refused walled, however far; a Terrorist at the radio is refused team', async () => {
    const h = await sujo();
    const w = h.action('radio_call_1'), f = h.action('radio_call_2');
    const at = h.standAt(w);
    const spawn = h.home(h.seal);
    expect(Math.hypot(spawn[0] - w.at[0], spawn[2] - w.at[2])).toBeGreaterThan(w.range);
    const far = { feet: spawn, surface: at.surface };
    for (const row of [w, f]) expect(h.ask(h.seal, row, far)).toEqual({ 'action: walled': 1 });
    h.park(h.seal);
    // The disc's mask (team 0: the SEALs' bit 0) shares no bit with the Terrorist's word 0x80000100. The capture has not
    // yet shown a Terrorist at this radio (research 174 section 10.3): this pins the DISC.
    for (const row of [w, f]) expect(h.ask(h.terrorist, row, at)).toEqual({ 'action: team': 1 });
    h.step(2 * TICK_HZ);
    expect(h.actions()).toEqual([]);
    expect(h.turned()).toEqual([]);
  }, 300_000);

  it('bodies at the Whiskey blast point: hurt at the centre, spared past the radius; the death the presser\'s kill', async () => {
    // A READING, not captured: SUJO-STRIKE-r0004 read where the round was born, not the health of any body near it. The
    // room's own damage for the round, with the numbers the code has (the ammo record's damage and radius through
    // `fragmentDamage`), at the place the capture proves; J2-SUJO-1 (r0004) since read a body there killed, the caller's kill.
    const h = await sujo();
    const w = h.action('radio_call_1');
    const rec = h.blastRecord();
    // The falloff of the record's own numbers (`fragmentDamage`): full to half the radius, nothing from the radius on.
    expect(fragmentDamage(rec.explosionDamage, rec.explosionRadius, 0)).toBeGreaterThan(0);
    expect(fragmentDamage(rec.explosionDamage, rec.explosionRadius, rec.explosionRadius / 2)).toBe(fragmentDamage(rec.explosionDamage, rec.explosionRadius, 0));
    expect(fragmentDamage(rec.explosionDamage, rec.explosionRadius, rec.explosionRadius)).toBe(0);
    const at = h.standAt(w);
    expect(h.ask(h.seal, w, at)).toEqual({});
    // The Whiskey blast point as the decoded calls give it (`strikePoints`): the capture's one round at astrike1.
    const points = h.strikePoints(w);
    expect(points).toHaveLength(1);
    const point = points[0]!.split(' ').slice(1).map(Number) as V3;
    /** The highest floor under (x, z) a body stands on at or below the blast point's height, or null with none. */
    const floorAt = (x: number, z: number): V3 | null => {
      const ys = probeGround(h.room.map.grid, x, z).filter((g) => g.normal[1] >= 0.8 && g.y <= point[1] + 2).map((g) => g.y);
      return ys.length ? [x, Math.max(...ys), z] : null;
    };
    const ground = (x: number, z: number): V3 => {
      const f = floorAt(x, z);
      expect(f, `a floor under (${x.toFixed(1)}, ${z.toFixed(1)})`).not.toBeNull();
      return f!;
    };
    /**
     * LANE SJ-CARRY round 5 (a test rig, the box's red): the spared body's place, PROBED -- the fixed point 20 u past the
     * radius along +x, (545.0, 1413.8), has no floor. The nearest point past the radius that has one: rings around the
     * strike point from the radius + 20 u outward by 10 u, each walked by angle from +x in 15-degree steps (a fixed order,
     * so the first ring's first angle is the old point).
     */
    const sparedAt = (): V3 => {
      for (let r = rec.explosionRadius + 20; r <= rec.explosionRadius + 200; r += 10) for (let deg = 0; deg < 360; deg += 15) {
        const f = floorAt(point[0] + r * Math.cos(deg * Math.PI / 180), point[2] + r * Math.sin(deg * Math.PI / 180));
        if (f) return f;
      }
      throw new Error(`MP61: no floor from ${rec.explosionRadius + 20} u to ${rec.explosionRadius + 200} u around the Whiskey blast point`);
    };
    const centre = ground(point[0], point[2]), beyond = sparedAt();
    const beyondAt = `the spared body at (${beyond.map((v) => v.toFixed(1)).join(', ')}), ${Math.hypot(beyond[0] - point[0], beyond[1] - point[1], beyond[2] - point[2]).toFixed(1)} u from the blast point`;
    expect(Math.hypot(beyond[0] - point[0], beyond[1] - point[1], beyond[2] - point[2]), beyondAt).toBeGreaterThan(rec.explosionRadius);
    h.room.player(h.terrorist)!.sim.walker.place(centre[0], centre[1], centre[2]);
    h.park(h.seal);
    const sealPlace = h.room.player(h.seal)!.sim.walker.state;
    expect(Math.hypot(sealPlace.x - point[0], sealPlace.z - point[2])).toBeGreaterThan(rec.explosionRadius);
    const full = h.live(h.terrorist).health.hp.reduce((a, b) => a + b, 0);
    const kills = h.live(h.seal).kills;
    h.step(21 * TICK_HZ);                                        // the round at about 20 s (SUJO-STRIKE-r0004: +604)
    expect(h.rounds()).toEqual(points);
    expect(h.live(h.terrorist).health.hp.reduce((a, b) => a + b, 0)).toBeLessThan(full);
    // LATER 3178 (CALLED_ROUND_OWNER_READING; J2-SUJO-1): every call on Whiskey's way copies the presser. Was: no one's.
    expect(h.live(h.seal).kills).toBe(kills + 1);
    // A second body, past the radius, in a fresh room.
    const h2 = await sujo();
    h2.ask(h2.seal, h2.action('radio_call_1'), h2.standAt(h2.action('radio_call_1')));
    h2.room.player(h2.terrorist)!.sim.walker.place(beyond[0], beyond[1], beyond[2]);
    h2.park(h2.seal);
    const full2 = h2.live(h2.terrorist).health.hp.reduce((a, b) => a + b, 0);
    h2.step(21 * TICK_HZ);
    expect(h2.rounds()).toEqual(points);
    expect(h2.live(h2.terrorist).health.hp.reduce((a, b) => a + b, 0), beyondAt).toBe(full2);
  }, 600_000);

  it('the next round: access2 shut again, both radios back, and both strikes callable', async () => {
    const h = await sujo();
    const w = h.action('radio_call_1'), f = h.action('radio_call_2');
    const at1 = h.standAt(w), at2 = h.standAt(f);
    const aside = h.aside(w);
    h.room.player(h.terrorist)!.sim.walker.place(aside[0], aside[1], aside[2]);   // out of every blast
    expect(h.ask(h.seal, w, at1)).toEqual({});
    expect(h.ask(h.seal, f, at2)).toEqual({});
    h.park(h.seal);
    h.step(30 * TICK_HZ);
    expect(h.turned()).toEqual(expect.arrayContaining([...ACCESS2_OPEN, ...FOXTROT_TURNED, `${RADIO}/radio_call_1 off`, `${RADIO}/radio_call_2 off`]));
    h.nextRound();
    expect(h.turned()).toEqual([]);
    expect(h.room.world.isActive(`${ACCESS2}/good_parts`)).toBe(true);
    for (const a of [w, f]) {
      expect(h.room.world.isActive(a.path)).toBe(true);
      expect(h.room.world.actionRefusal(h.index(a))).toBeNull();
    }
    expect(h.ask(h.seal, w, at1)).toEqual({});
    expect(h.ask(h.seal, f, at2)).toEqual({});
  }, 300_000);

  it('a late joiner after both strikes: its welcome laid on a fresh page world shows access2 open, the coop wrecked, the ladder and both radios gone, as the room has them', async () => {
    // LANE SUJO-FINISH item (e) (lane SJ card R7; SIMULATION track, the wire's join; a reading, pending review): a page
    // that joins after a strike takes the room's world whole from its welcome (`env`, NET-WIRE: `WorldState.wireAll`) and
    // the round's spent destructibles (`sceneDead`, V13-3c), laid silently (`JOIN_SILENT_READING`: the original replays
    // every non-zero valve to a joiner, `FUN_002b4440` D:L156767, research 92 s1) -- `../../viewer/src/net/client`
    // `applySnapshotWorld` and `applySceneDeath`, as the page's join does. Its world must then be the room's: the strike's
    // end state, not its flight (a past round is not replayed). Held at agent/next 752917403e when written.
    const h = await sujo();
    const w = h.action('radio_call_1'), f = h.action('radio_call_2');
    const at1 = h.standAt(w), at2 = h.standAt(f);
    const aside = h.aside(w);
    h.room.player(h.terrorist)!.sim.walker.place(aside[0], aside[1], aside[2]);   // out of every blast
    expect(h.ask(h.seal, w, at1)).toEqual({});
    expect(h.ask(h.seal, f, at2)).toEqual({});
    h.park(h.seal);
    h.step(30 * TICK_HZ);
    expect(h.turned()).toEqual(expect.arrayContaining([...ACCESS2_OPEN, ...FOXTROT_TURNED, `${RADIO}/radio_call_1 off`, `${RADIO}/radio_call_2 off`]));
    const late = new Client();
    h.room.hello(3, late, { type: 'hello', version: PROTOCOL_VERSION, name: 'p3', map: 'MP61' }, '192.0.2.3');
    const welcome = late.of('welcome')[0];
    expect(welcome, 'the joiner is welcomed').toBeDefined();
    const { env: joinEnv, sceneDead } = welcome!;
    // Built as the page builds its match world (`../../viewer/src/matchWorld.ts`): the autostart programs on (AS-1), then
    // the opening (`applyInitial`: the bit-31 nodes made inactive, the saved states taken).
    const page = new WorldState(h.map.meta!, h.map.ground, h.map.grid);
    page.runAutostartPrograms = true;
    page.applyInitial();
    expect(applySnapshotWorld({ env: joinEnv }, page, true)).toBe(true);
    for (const id of sceneDead ?? []) applySceneDeath({ id }, page, true);
    const states = (world: WorldState): string[] => world.states().map((s) => `${s.path} ${s.active ? 'on' : 'off'}`).sort();
    expect(states(page)).toEqual(states(h.room.world));
    for (const path of [`${ACCESS2}/good_parts`, 'worldmodel/ladder_astrike2', 'worldmodel/pigeon_coop/pigeon_coop_healthy', w.path, f.path]) {
      expect(page.isActive(path), path).toBe(false);
    }
    expect(page.isActive(`${ACCESS2}/whats_left`)).toBe(true);
    expect(page.isActive('worldmodel/pigeon_coop/pigeon_coop_destroyed')).toBe(true);
  }, 300_000);
});

/**
 * LANE SUJO-FINISH, items (a) and (b) (LATER 1861; SIMULATION track; a reading, pending review): MP62 Enowapi's two air
 * strikes in the room, the MP61 rules above on Enowapi's own records -- one radio, two tcm SWITCH rows (AIRSTRIKE ON
 * DELTA, AIRSTRIKE ON ECHO), the team mask, each row's own program, its rounds at its calls' places
 * (`CALL_PLACE_ROOT_FIRE_READING`, proven on MP61 by SUJO-STRIKE-r0004; on MP62 NOT captured), the next round giving all
 * back (`NODE_REF_SEARCH_3_READING`). No test held Enowapi's strike at agent/next: only Sujo's. The rounds are held to the
 * decoded calls (`strikePoints`) and, as a second derivation, to the numbers the closed #848's own room measured
 * (69af599de6's table, carried here with its cases' shape; its author's measurement, by its own mechanism
 * `CALL_PLACE_INSTANCE_READING`, a rootless callee run at the place node -- not carried, superseded by
 * `CALL_PLACE_ROOT_FIRE_READING`; the two agree at the captured MP61 points). What a body takes is the room's reading
 * (the ammo record's damage and radius), the owner `CALLED_ROUND_OWNER_READING`, as on MP61. Not offered: MP62 is not
 * in the release list. What would settle it: a capture of Enowapi's Delta and Echo on the original (where each round is
 * born, its tick from the pick, and what `wall_strike` does), as SUJO-STRIKE-r0004 did for Sujo.
 */
const DISC62 = DISC && existsSync(join(DISC, 'RUN/MP62.ZDB')) ? DISC : undefined;
/** The closed #848's room's rounds on Enowapi (69af599de6's table), one decimal as the room's `sceneRound` is formatted. */
const PR848_MP62 = {
  delta: ['exploding_fuel 1329.6 278.6 1394.7'],
  echo: ['exploding_fuel 1667.8 277.7 1890.5', 'exploding_fuel 1920.0 225.5 1779.7'],
};

describe.skipIf(!DISC62)(`lane SUJO-FINISH: MP62 Enowapi air strikes in the room (dev disc${DISC62 ? '' : ': RUN/MP62.ZDB absent -- skipped'})`, () => {
  it('the disc: two tcm SWITCH records with team 0 under one radio, AIRSTRIKE ON DELTA and ON ECHO, no one_shot', async () => {
    const h = await sujo('MP62');
    const d = h.action('radio_call_1'), e = h.action('radio_call_2');
    expect(d).toMatchObject({ type: 'SWITCH', tcm: true, teams: [0], descriptor: 'AIRSTRIKE ON DELTA' });
    expect(e).toMatchObject({ type: 'SWITCH', tcm: true, teams: [0], descriptor: 'AIRSTRIKE ON ECHO' });
    expect(d.oneShot).toBeFalsy();
    expect(e.oneShot).toBeFalsy();
    expect([d.path, e.path]).toEqual([`${RADIO}/radio_call_1`, `${RADIO}/radio_call_2`]);
    expect(h.blastRecord()).toMatchObject({ explosionDamage: 8, explosionRadius: 150 });
  }, 300_000);

  it('Delta: a Terrorist is refused team; the SEAL\'s ask is taken; its one round where the decoded calls put it (as #848 measured); a body at it is killed, the presser\'s kill', async () => {
    const h = await sujo('MP62');
    const d = h.action('radio_call_1');
    const at = h.standAt(d);
    expect(h.ask(h.terrorist, d, at)).toEqual({ 'action: team': 1 });
    h.park(h.terrorist);
    expect(h.actions()).toEqual([]);
    const points = h.strikePoints(d);
    expect(points).toEqual(PR848_MP62.delta);
    expect(h.ask(h.seal, d, at)).toEqual({});
    expect(h.actions()).toMatchObject([{ action: h.index(d), by: h.seal }]);
    h.park(h.seal);
    // The Terrorist stood on the floor under the round's point (the highest at or below it), the SEAL at his spawn.
    const point = points[0]!.split(' ').slice(1).map(Number) as V3;
    const ys = probeGround(h.room.map.grid, point[0], point[2]).filter((g) => g.normal[1] >= 0.8 && g.y <= point[1] + 2).map((g) => g.y);
    expect(ys.length, 'a floor under the Delta point').toBeGreaterThan(0);
    h.room.player(h.terrorist)!.sim.walker.place(point[0], Math.max(...ys), point[2]);
    const full = h.live(h.terrorist).health.hp.reduce((a, b) => a + b, 0);
    const kills = h.live(h.seal).kills;
    h.step(30 * TICK_HZ);
    expect(h.rounds()).toEqual(points);
    expect(h.turned()).toEqual([`${RADIO}/radio_call_1 off`]);
    expect(h.live(h.terrorist).health.hp.reduce((a, b) => a + b, 0)).toBeLessThan(full);
    expect(h.live(h.seal).kills).toBe(kills + 1);          // LATER 3178, CALLED_ROUND_OWNER_READING (a reading here: no capture)
  }, 300_000);

  it('Echo: its two rounds where the decoded calls put them (as #848 measured), wall_strike off; the next round gives all back and both rows are taken again', async () => {
    const h = await sujo('MP62');
    const d = h.action('radio_call_1'), e = h.action('radio_call_2');
    const at1 = h.standAt(d), at2 = h.standAt(e);
    const aside = h.aside(e);
    h.room.player(h.terrorist)!.sim.walker.place(aside[0], aside[1], aside[2]);
    const points = h.strikePoints(e);
    expect(points).toEqual(PR848_MP62.echo);
    expect(h.ask(h.seal, e, at2)).toEqual({});
    h.park(h.seal);
    h.step(30 * TICK_HZ);
    expect([...h.rounds()].sort()).toEqual(points);
    expect(h.turned()).toEqual([`${RADIO}/radio_call_2 off`, 'worldmodel/wall_strike off']);
    h.nextRound();
    expect(h.turned()).toEqual([]);
    for (const a of [d, e]) {
      expect(h.room.world.isActive(a.path)).toBe(true);
      expect(h.room.world.actionRefusal(h.index(a))).toBeNull();
    }
    expect(h.ask(h.seal, d, at1)).toEqual({});
    expect(h.ask(h.seal, e, at2)).toEqual({});
  }, 300_000);
});
