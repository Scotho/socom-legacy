import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_RIFLE, type CollisionOwner, type GridParams, type SpawnSlot, type WorldPoly } from '@s2u/scene';
import {
  Button, encodeCommands, groundGrid, packGround, PROTOCOL_VERSION, STANCE_CODES, TICK_HZ, type Command, type ServerEvent, type SimMap,
} from '../../viewer/src/sim';
import { deathClip, deathStanceOf } from '../../viewer/src/net/deaths';
import { PART } from '../../viewer/src/net/damage';
import { Room, type Conn } from '../src/room';

/**
 * LATER 980, CROUCH-RUN-DEATH (research 421 s14; simulation track, reading, pending review): the original's death pick
 * takes its posture from `FUN_005a0700` (handed to `FUN_005a0950` as its third argument, D:L458893), which starts from
 * `FUN_0058a720(actor, 0)` (D:L458846) -- with 0, the actor's RAW stance word `+0x174` (D:L446840-446842): crouched for
 * a crouch-runner. The size class, `FUN_0058a720(actor, 1)` (stand for a crouched word with the crouch-run flag `+0x21c`
 * bit 2, D:L446867-446868), is not what the pick reads. In the port the raw word is the walker's `stance` and the size
 * class its `posture` (viewer `mover.ts`: `stand` while a crouch runs at full stick, `FUN_00584c60`).
 *
 * So a player killed crouch-running by a bullet draws from the CROUCHED lists (`damanim.rdr`'s, as viewer
 * `net/deaths.ts` holds them), for every draw of the room's random; a crouch-walker, a standing and a prone player draw
 * as they did. Out of this test, named apart: the stance transitions' phase rule (D:L458862-458891, LATER 984) and the
 * `+0x1060` forced prone (D:L458859-458861, LATER 985).
 */

/** The players' lists (viewer `net/deaths.ts` `HEAD` / `BODY`, `damanim.rdr`'s `HEAD_DEATH_ANIMATIONS` / `BODY_...`). */
const HEAD_LIST = {
  stand: ['death_stand_head01', 'death_stand_head02', 'death_stand_head03', 'death_stand_head04'],
  crouch: ['death_crouch_head01', 'death_crouch_chest01'],
  prone: ['death_prone_chest01'],
} as const;
const BODY_LIST = {
  stand: [
    'death_stand_chest01', 'death_stand_chest02', 'death_stand_chest03', 'death_stand_rarm01', 'death_stand_larm01',
    'death_stand_larm02', 'death_stand_groin02', 'death_stand_groin01',
  ],
  crouch: ['death_crouch_back01', 'death_crouch_chest01', 'death_crouch_chest02'],
  prone: ['death_prone_chest01'],
} as const;
/** Every index of every list (8 at most): the draw's centre of each eighth. */
const DRAWS = Array.from({ length: 8 }, (_, i) => (i + 0.5) / 8);

type V3 = [number, number, number];
type Stance = 'stand' | 'crouch' | 'prone';
const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
const FLOOR: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
};
function map(): SimMap {
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
  const ground = packGround(PARAMS, [FLOOR], owners);
  const slot = (side: 0 | 1, index: number, x: number, z: number): SpawnSlot => ({
    side, index, position: [x, 0, z], onFloor: true, step: side === 0 ? 2 : 6, facing: side === 0 ? [1, 0] : [-1, 0], loc: { map: 0, x: 0, z: 0 },
  });
  const slots = [0, 1].flatMap((i) => [slot(0, i, -400, -200 + i * 50), slot(1, i, 400, -200 + i * 50)]);
  return { stem: 'MP99', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots, respawns: [], notes: [] };
}

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* not used */ }
}
const tok = (tab: number): string => `tab${tab}`.padEnd(22, '_');

type Inner = {
  bulletHit(p: unknown, victimId: number, part: number, struck: { distance: number; point: readonly number[] }, record: unknown, volley: boolean,
    from: readonly number[], report: { request: 'fire'; weapon: number; direction: readonly number[] }): void;
};

/**
 * Players 1 (T, the shooter) and 2 (S, the victim) on a flat floor, the room's random seeded until `draw` is set; the
 * victim asked `stance` (`Button.Stance`, `Command.stance`), let settle, then held at `stick` forward for half a second.
 */
function victimAt(stance: Stance, stick: number, settleTicks = Math.round(2.5 * TICK_HZ)) {
  let seed = 1, draw: number | null = null;
  const random = (): number => {
    if (draw !== null) return draw;
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const room = new Room(map(), null, { now: () => 0, random }, null, null);
  const clients = [new Client(), new Client()];
  [1, 2].forEach((id) => room.hello(id, clients[id - 1]!, { type: 'hello', version: PROTOCOL_VERSION, name: `P${id}`, map: 'MP99', session: tok(id) }, `10.0.0.${id}`));
  room.step();
  const at: V3[] = [[-300, 0, 600], [0, 0, 600]];
  at.forEach((p, i) => room.player(i + 1)!.sim.walker.place(p[0], p[1] + 20, p[2]));
  for (let i = 0; i < 30; i++) room.step();
  const drive = (ticks: number, forward: number, ask: Stance | null): void => {
    for (let i = 0; i < ticks; i++) {
      const p = room.player(2)!;
      const first = ask !== null && i === 0;
      const cmd: Command = {
        seq: p.sim.seq + 1, forward, right: 0, yaw: p.sim.walker.state.yaw, pitch: 0, turn: 0,
        buttons: first ? Button.Stance : 0, stance: first ? STANCE_CODES.indexOf(ask) : 0, weapon: 0,
      };
      room.binary(2, encodeCommands({ viewTick: room.tick, commands: [cmd] }));
      room.step();
    }
  };
  if (stance !== 'stand') drive(1, 0, stance);
  drive(settleTicks, 0, null);                                  // the stance clip done (or not: LATER 1747)
  if (stick !== 0) drive(Math.round(0.5 * TICK_HZ), stick, null);
  const victim = room.player(2)!;
  const kill = (part: number, r: number): string | null => {
    const w = victim.sim.walker.state;
    victim.health.hp[part] = 0.5; victim.health.armour[part] = 0;   // the one round is lethal
    draw = r;
    (room as unknown as Inner).bulletHit(room.player(1)!, 2, part, { distance: 100, point: [w.x, w.y + 20, w.z] }, DEFAULT_RIFLE, false,
      [w.x - 100, w.y + 20, w.z], { request: 'fire', weapon: 0, direction: [1, 0, 0] });
    draw = null;
    expect(victim.alive).toBe(false);
    return (victim as unknown as { deathClip: string | null }).deathClip;   // the room's Player (`room.ts` `deathClip`)
  };
  /** A round that does not kill (full health): the room's flinch (`Room.flinch`), then `ticks` idle commands. */
  const wound = (part: number, ticks: number): void => {
    const w = victim.sim.walker.state;
    victim.health.hp[part] = 100; victim.health.armour[part] = 0;
    (room as unknown as Inner).bulletHit(room.player(1)!, 2, part, { distance: 100, point: [w.x, w.y + 20, w.z] }, DEFAULT_RIFLE, false,
      [w.x - 100, w.y + 20, w.z], { request: 'fire', weapon: 0, direction: [1, 0, 0] });
    expect(victim.alive).toBe(true);
    drive(ticks, 0, null);
  };
  const flinched = (): boolean => clients[0]!.events.some((e) => e.type === 'flinch' && (e as { id?: number }).id === 2);
  /** One command `skip` seqs past the last run (the ones between LOST), then room steps past GAP_WAIT so it runs. */
  const sendAfterGap = (skip: number, steps: number): void => {
    const p = room.player(2)!;
    const cmd: Command = { seq: p.sim.seq + 1 + skip, forward: 0, right: 0, yaw: p.sim.walker.state.yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
    room.binary(2, encodeCommands({ viewTick: room.tick, commands: [cmd] }));
    for (let i = 0; i < steps; i++) room.step();
  };
  return { walker: victim.sim.walker, kill, wound, flinched, drive, sendAfterGap, seq: (): number => room.player(2)!.sim.seq };
}

/**
 * LATER 1747 DEATH-CLIP-TRANSITION-ARM (reading, pending review: a Fable read, agent-mail pilot/movement/READ-1747-1758-fable.md).
 * r0004's death pick `FUN_005a61b0` (D4:L499853-499917) takes the raw stance word's row (D4:L499868) -- except while a
 * stance change plays in its first half (the current clip 0x11 / 0x13 / 0x19 under phase 0.5, or over it played reversed),
 * when the row is the posture being LEFT (D4:L499884-499914): shot just after pressing crouch from standing, the original
 * plays a STAND death. The port took the raw word, the destination at once on the press (`Walker.changeStance`). r0001 the
 * same (D:L458846-458893). Not built, named: the forced-prone bit +0x1060 0x10 (D4:L499881-499883), set only by the
 * offline blast knock (FUN_00583ad0 under DAT_0045d481 == 0) -- no port counterpart. RED before the fix.
 */
describe("LATER 1747: a death in a stance change's first half reads the posture being left (FUN_005a61b0's arm)", () => {
  it('the rig: a crouch pressed from standing, two ticks on, is in standToCrouch under half, the stance word already crouch', () => {
    const v = victimAt('crouch', 0, 2);
    expect(v.walker.action?.name).toBe('standToCrouch');
    const a = v.walker.action!;
    expect(a.seconds && a.t / a.seconds).toBeLessThan(0.5);
    expect(v.walker.stance).toBe('crouch');
    expect(deathStanceOf(v.walker)).toBe('stand');
  });

  it('shot two ticks after pressing crouch from standing: a STAND death, as r0004, for every draw (RED: a crouch one)', () => {
    for (const r of DRAWS) {
      const v = victimAt('crouch', 0, 2);
      const clip = v.kill(PART.BODY, r);
      expect(BODY_LIST.stand, `draw ${r}`).toContain(clip);
    }
  });

  it('the control: shot after the change has played out, the crouch list (the raw word)', () => {
    for (const r of DRAWS) expect(BODY_LIST.crouch).toContain(victimAt('crouch', 0).kill(PART.BODY, r));
  });

  // The Codex second read cx-1747 (FAIL high): the original tests the CURRENT play (`FUN_0057d220`, D4:L478054-478067)
  // before the arm, and an accepted flinch REPLACES the play (`FUN_005a2690` D:L460018-460025; the stack cleared,
  // `FUN_0058a4d0`), so a death after a flinch taken during the change's first half no longer sees the transition: the
  // raw word's row. HS-064 part 4: the flinch ends the change on the mover too (`Walker.layHitStance`; *was* kept through it).
  it("a non-lethal hit (a flinch) in the change's first half, then a lethal one: the RAW word's row, crouch -- the flinch replaced the transition (RED: stand)", () => {
    for (const r of DRAWS) {
      const v = victimAt('crouch', 0, 1);
      v.wound(PART.LARM, 0);
      expect(v.flinched(), 'the flinch taken (the room told it)').toBe(true);
      expect([v.walker.action, v.walker.stance, v.walker.pendingStance], 'the change ended, the way back asked for').toEqual([null, 'crouch', 'stand']);
      const clip = v.kill(PART.BODY, r);
      expect(BODY_LIST.crouch, `draw ${r}`).toContain(clip);
    }
  });

  // Built for LATER 1747's "a flinch since the action began", which had to follow the action's identity over commands lost
  // past GAP_WAIT. Since HS-064 part 4 the flinch ends the change, so that arm decides nothing here: over the same gap the
  // way back has begun, and the row is the posture IT leaves (the transition arm, not the raw word, which is stand by now).
  it("a flinch in the change's first half, LOST commands (a gap past GAP_WAIT), then a lethal hit as the way back begins: the posture it leaves, crouch", () => {
    for (const r of DRAWS) {
      const v = victimAt('crouch', 0, 1);
      v.wound(PART.LARM, 0);
      expect(v.flinched()).toBe(true);
      const before = v.seq();
      v.sendAfterGap(3, 10);
      expect(v.seq(), 'the gap ran: three commands lost').toBe(before + 4);
      // This room holds no clips, so its flinch holds no window: the way back has just begun.
      const back = v.walker.action!;
      expect([back.name, back.reversed, v.walker.stance]).toEqual(['standToCrouch', true, 'stand']);
      expect(back.t / back.seconds!, 'in its first half').toBeLessThan(0.5);
      expect([deathStanceOf(v.walker), deathStanceOf(v.walker, true)], 'the posture left; the raw word would be stand').toEqual(['crouch', 'stand']);
      expect(BODY_LIST.crouch, `draw ${r}`).toContain(v.kill(PART.BODY, r));
    }
  });

  it("a flinch taken BEFORE the change, then crouch pressed, then a lethal hit in its first half: the arm stands, the STAND row (RED: crouch)", () => {
    for (const r of DRAWS) {
      const v = victimAt('stand', 0, 30);
      v.wound(PART.LARM, 0);
      expect(v.flinched()).toBe(true);
      v.drive(1, 0, 'crouch');
      const a = v.walker.action;
      expect(a?.name, 'the change began after the flinch').toBe('standToCrouch');
      expect(BODY_LIST.stand, `draw ${r}`).toContain(v.kill(PART.BODY, r));
    }
  });

  // The Fable re-check's N1: the case that needs the IDENTITY (a recorded flinch on an older action must not disarm a newer
  // change) -- the flinch-before case passes on the record's -1 alone. A flinch in X's second half (HS-064 part 4: in the
  // first the body would go back to where X began), X ended by it, a new
  // change Y pressed, a lethal hit in Y's first half: the posture Y leaves (the arm re-armed by Y's new serial).
  it("a flinch in change X's second half, X ended by it, then change Y: a death in Y's first half reads the posture Y leaves (crouch)", () => {
    for (const r of DRAWS) {
      const v = victimAt('crouch', 0, 24);                          // X: stand -> crouch, 0.4 s of 0.6 in
      expect(v.walker.action?.name).toBe('standToCrouch');
      v.wound(PART.LARM, 0);
      expect(v.flinched()).toBe(true);
      v.drive(Math.round(2.5 * TICK_HZ), 0, null);                  // X played out
      expect(v.walker.action?.name ?? null, 'X is over').not.toBe('standToCrouch');
      v.drive(1, 0, 'prone');                                       // Y: crouch -> prone
      const a = v.walker.action;
      expect(a?.name, 'Y began').toBe('crouchToProne');
      expect(a!.seconds !== null && a!.t / a!.seconds! < 0.5, "in Y's first half").toBe(true);
      expect(BODY_LIST.crouch, `draw ${r}`).toContain(v.kill(PART.BODY, r));
    }
  });
});
