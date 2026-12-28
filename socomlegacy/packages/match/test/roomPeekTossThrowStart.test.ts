import { describe, expect, it } from 'vitest';
import { PISTOL_HAND_ANIMS, throwClipSeconds, type CollisionOwner, type GridParams, type SpawnSlot, type WorldPoly } from '@s2u/scene';
import { Button, holdBits, TICK_HZ } from '../../viewer/src/net/protocol';
import { encodeCommands, groundGrid, packGround, PROTOCOL_VERSION, type ServerEvent, type SimMap } from '../../viewer/src/sim';
import { Room, THROW_REPEAT_S, type Conn } from '../src/room';

/**
 * B2-19 = LATER 1484, the throw start's half in the room (the fable review's P3; reading, pending review). r0004's
 * CanStartThrow (`r0004:0x005a3350`, D4:L498360-498393) asks `IsThrowing(actor, 0)` (`0x005ad9f0`, D4:L503634-503657),
 * which holds `Pistol peek right toss` and `Pistol peek left toss` (r4 0x409cf0-0x409d08; the atlas labels, L66): no
 * throw starts while one plays. The page refuses it (`../../viewer/test/peekTossThrowStart.test.ts`). The room's
 * `takeThrowStart` refuses on the frame's `fire` (the clip's `NoFire`), `THROW_REPEAT_S` after the last start taken and
 * `THROW_TAIL_S` after the last hand opened -- not on the clip itself.
 *
 * Measured here (2026-11-28, this branch; a synthetic floor, no motion table, so the frame's `fire` is open): with the
 * pistol drawn and the peek held, a second throwStart under the `seal_toss_rlean` hold (the clip's 1.18 s, 70 room ticks)
 * is refused 'rate' to tick 38 and TAKEN at tick 39 (0.65 s: `THROW_REPEAT_S` 0.702 s less the arrival jitter), the hold
 * still playing. That is the finding, kept as the `it.todo` below (no fix here: the brief's word); the control pins the
 * part the room does refuse.
 */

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
  const slots = [0, 1, 2, 3].flatMap((i) => [slot(0, i, -400, -200 + i * 50), slot(1, i, 400, -200 + i * 50)]);
  return { stem: 'MP99', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots, respawns: [], notes: [] };
}

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* nothing */ }
}

type Seat = { weapon: number; throwStart: { seq: number } | null; sim: { seq: number; walker: { holding: { clip: string } | null; state: { yaw: number } } } };

/** Two seated; player 1 swaps to the pistol and peeks right; `step` sends a command each (player 1's `buttons` added). */
function setup() {
  let now = 0, seed = 1;
  const room = new Room(map(), null, { now: () => now, random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, launchCountdownS: 0 });
  for (const id of [1, 2]) room.hello(id, new Client(), { type: 'hello', version: PROTOCOL_VERSION, name: `P${id}`, map: 'MP99' }, `10.0.0.${id}`);
  const step = (buttons1 = 0, weapon1 = 1): void => {
    for (const id of [1, 2]) {
      const p = room.player(id)! as unknown as Seat;
      const mine = id === 1;
      room.binary(id, encodeCommands({ viewTick: room.tick, commands: [{
        seq: p.sim.seq + 1, forward: 0, right: 0, yaw: p.sim.walker.state.yaw, pitch: 0, turn: 0,
        buttons: mine ? buttons1 : 0, stance: 0, weapon: mine ? weapon1 : 0,
      }] }));
    }
    room.step();
    now += 1000 / 60;
  };
  for (let i = 0; i < 30; i++) step(0, 0);
  step(Button.Swap, 1);
  for (let i = 0; i < 90; i++) step();                       // the swap's clip run out
  for (let i = 0; i < 30; i++) step(Button.LeanRight);       // then the peek
  const p = room.player(1)! as unknown as Seat;
  expect(p.weapon, 'the pistol drawn').toBe(1);
  expect((p.sim.walker as unknown as { swapProgress(): unknown }).swapProgress(), 'the swap done').toBeNull();
  room.takeDrops();
  return { room, p, step };
}

describe('B2-19 (L66): a second throw start under a pistol peek toss, in the room (r0004 CanStartThrow -> IsThrowing(actor, 0))', () => {
  it('control: the peek toss laid and its throwStart taken; a second within THROW_REPEAT_S of it is refused rate, the hold playing', () => {
    const { room, p, step } = setup();
    step(Button.LeanRight | holdBits('seal_toss_rlean'));
    room.text(1, { type: 'throwStart', seq: p.sim.seq, kind: 'M67' });
    expect(p.throwStart?.seq, 'the first start taken').toBe(p.sim.seq);
    expect(room.takeDrops()).toBeNull();
    const first = p.throwStart!.seq;
    // `takeThrowStart`'s window: `THROW_REPEAT_S` less a tick and the arrival jitter (`FIRE_ARRIVAL_JITTER_TICKS`); 30
    // ticks (0.5 s) sits inside it.
    expect(30).toBeLessThan(THROW_REPEAT_S * TICK_HZ - 1 - 2);
    for (let i = 1; i <= 30; i++) {
      step(Button.LeanRight);
      expect(p.sim.walker.holding?.clip, `${i}: the toss's hold playing`).toBe('seal_toss_rlean');
      room.text(1, { type: 'throwStart', seq: p.sim.seq, kind: 'M67' });
      expect(room.takeDrops(), `${i}: refused`).toEqual({ 'throwStart: rate': 1 });
      expect(p.throwStart, `${i}: the request refused clears it (takeThrowStart: a refused one clears it)`).toBeNull();
    }
    expect(first).toBeGreaterThan(0);
    // the clip outlasts the window: the gap the todo below names
    expect(throwClipSeconds(PISTOL_HAND_ANIMS.seal_toss_rlean!)).toBeGreaterThan(THROW_REPEAT_S);
  });

  // FINDING (the fable review's P3; not fixed here): measured, the room TAKES a second throwStart 39 ticks in, the hold
  // still playing to tick 70 (the header). The original refuses through the whole clip (CanStartThrow's IsThrowing(actor,
  // 0)); a page that honours it never sends one (the page's pin), so only a page that does not reaches the gap.
  // LATER 2576 (the main controller's hold, 2026-12-14; Codex C82 (3), (4)): the refusal is HELD -- `takeThrowStart` keeps
  // the code (`Room.THROW_START_PEEK_TOSS_HOLD_READING` 'held') and the match dispatch admits the throw as the release
  // branch does: a second start taken 39 ticks into the 70-tick hold, none refused 'throwing'.
  it("HELD (LATER 2576): through the match's dispatch a throwStart under the pistol peek toss is taken past THROW_REPEAT_S, as at the release branch -- 39 ticks into the hold, never refused 'throwing'", () => {
    expect((Room as unknown as { THROW_START_PEEK_TOSS_HOLD_READING: string }).THROW_START_PEEK_TOSS_HOLD_READING).toBe('held');
    const { room, p, step } = setup();
    step(Button.LeanRight | holdBits('seal_toss_rlean'));
    room.text(1, { type: 'throwStart', seq: p.sim.seq, kind: 'M67' });
    expect(p.throwStart?.seq, 'the first start taken').toBe(p.sim.seq);
    room.takeDrops();
    let takenAt: number | null = null, throwing = 0;
    for (let i = 1; i <= 69 && takenAt === null; i++) {
      step(Button.LeanRight);
      expect(p.sim.walker.holding?.clip, `${i}: the toss's hold playing`).toBe('seal_toss_rlean');
      room.text(1, { type: 'throwStart', seq: p.sim.seq, kind: 'M67' });
      if (room.takeDrops()?.['throwStart: throwing']) throwing++;
      if (p.throwStart?.seq === p.sim.seq) takenAt = i;
    }
    expect(throwing, "none refused 'throwing'").toBe(0);
    expect(takenAt, 'taken 39 ticks in, the hold still playing (the release branch)').toBe(39);
  });

  it.todo("LATER 2576 (applied, not for this release; Codex C82): refuse a throwStart under a throw clip on the command the request rides, not the one before -- the page stamps the request with its last sent command and queues the new hold for the NEXT (throwWire.ts, walk.ts), so seq - 1 can refuse the first clear frame after a toss and a missing predecessor admits one during it; and the predicate is IsThrowing's whole list on the top action (FUN_005a3350 D4:L498370-498386 -> FUN_005ad9f0 D4:L503643-503651: the grenade throws and both hands' peek tosses), not two clip names beside rate delays that a longer standing throw outlasts");
});
