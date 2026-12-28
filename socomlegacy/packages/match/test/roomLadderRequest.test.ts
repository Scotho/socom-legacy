import { describe, expect, it } from 'vitest';
import { Button, PROTOCOL_VERSION, simClipsFromBytes, type SimClips } from '../../viewer/src/sim';
import { LADDER_REQUEST_WAIT, NO_LADDER } from '../../viewer/src/ladderRequest';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { agree, ladderPolys, roomPagePair, simMap, type Seen } from './helpers/roomPagePair';

/**
 * R4-LADDER head 2 (f): one SEAL per ladder -- r0004's ladder request asked of the host, through the REAL room (the
 * host, `FUN_005b7200`) beside the page's predictor (the guest) on the same commands (`./helpers/roomPagePair.ts`, the
 * fixtures' clips; reading, pending review; research 391 s2.9).
 *
 * The press writes the record on both sides (`FUN_005b8920` D4:L509797-509842); the room, as the host, grants while the
 * ladder's count is under 1 and its holder empty (D4:L508920-508939, D4:L508981) and tells the asker alone (`climbOk`,
 * ClimbOK `FUN_002bba20` D4:L508982-508984); the page takes it on its next command (`Command.climbTake`: the arrival
 * `FUN_005b6fe0`, then TickLadderRequest's state 3 mounts, D4:L509027-509045) and so does the room, on that command. A
 * refusal sends nothing: both wait out the countdown (150 frames, D4:L509087-509098) and clear on the same command. The
 * room holds the holder from the grant to the take or the countdown's end (the plain rule; `LADDER_HOLDER_KEPT_READING`,
 * not built) and frees it when its seat cannot take it: a death, a leave, a respawn, a round's end.
 *
 * Evidence kind: unit test on the committed fixture data and a synthetic hull; no capture. Skipped without the fixtures.
 */

const PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const noData = !PACK || !READERC;

type Pair = ReturnType<typeof roomPagePair>;
type Step = Pair['step'];

describe.skipIf(noData)(`R4-LADDER head 2 (f): one SEAL per ladder through the room${noData ? ` (${FIXTURES_ABSENT})` : ''}`, () => {
  let loaded: SimClips | null = null;
  const clips = (): SimClips => (loaded ??= simClipsFromBytes(PACK!, READERC));
  const pair = (at2?: readonly [number, number, number]): Pair => roomPagePair(simMap(ladderPolys()), clips(), [0, 10, 24], { ladderGuest: true, ...(at2 ? { at2 } : {}) });

  /** Seat 1 walked to the ladder's foot until its CLIMB is offered on the room and the page. */
  const toFoot = (p: Pair, c2: Parameters<Step>[1] = {}): void => {
    for (let i = 0; i < 400 && p.moves.climbPrompt()?.kind !== 'ladder'; i++) p.step({ forward: 1 }, c2);
    expect(p.moves.climbPrompt()?.kind).toBe('ladder');
    expect(p.pageMoves.climbPrompt()?.kind).toBe('ladder');
  };

  it('the grant: the press asks on both sides, the room tells the asker alone, and both mount on the command that takes it', () => {
    const p = pair();
    toFoot(p);
    const press = p.step({ buttons: Button.Action });
    expect(press.room.kind, 'no mount on the press: the ask waits').toBe('none');
    expect(press.page.kind).toBe('none');
    expect(p.moves.ladderAskState()).toMatchObject({ state: 1, ladder: 0, seq: press.seq });
    expect(p.pageMoves.ladderAskState()).toMatchObject({ state: 1, ladder: 0, seq: press.seq });
    expect(p.heard, 'climbOk to seat 1 alone, naming the ask').toEqual([{ id: 1, ladder: 0, seq: press.seq }]);
    expect(p.room.ladderHost.holder(0), 'the host holds the holder from the grant').toBe(1);
    const log: { room: Seen; page: Seen }[] = [];
    const takeCmd = p.step({});
    log.push(takeCmd);
    expect(takeCmd.room.kind, 'mounted on the command that takes the grant').toBe('ladderMount');
    expect(takeCmd.page.kind).toBe('ladderMount');
    expect(p.room.ladderHost.holder(0), 'the arrival empties the holder').toBe(NO_LADDER);
    expect(p.moves.ladderHeld()).toBe(0);
    for (let i = 0; i < 400 && p.moves.state().kind !== 'ladder'; i++) log.push(p.step({}));
    for (let i = 0; i < 60; i++) log.push(p.step({ forward: 1 }));
    agree(log);
  });

  it("one SEAL per ladder: seat 2 on the rungs -- seat 1 at the foot is offered no CLIMB on the page or in the room, its press asks nothing, its jump is taken on both (review F4)", () => {
    // R4-LADDER head 2's review F4 (R2836): every console counts the climber (the mount sent to every console,
    // FUN_002bd790 D4:L169587; counted D4:L509617-509624), so the offer refuses (FUN_005b9ff0 D4:L510524-510531). The
    // page counts the climbers it draws; the room's mirror the same snapshot of its history (`Room.seenLadders`). Was
    // (LADDER_GUEST_COUNT_READING 'own hold', contradicted at the source): CLIMB offered, the press refused by the host and
    // both waiting out 150 frames with the jump refused.
    const p = pair([0, 10, 60]);
    // Seat 2 first: to the foot, its press, its take, up the rungs.
    p.seat.sim.walker.place(60, 10, 40);
    p.page.walker.restoreState(p.seat.sim.walker.saveState());
    for (let i = 0; i < 400 && (p.other.sim.moves as typeof p.moves).climbPrompt()?.kind !== 'ladder'; i++) p.step({}, { forward: 1 });
    p.step({}, { buttons: Button.Action });
    for (let i = 0; i < 400 && (p.other.sim.moves as typeof p.moves).state().kind !== 'ladder'; i++) p.step({});
    for (let i = 0; i < 400 && p.other.sim.walker.state.y < 12; i++) p.step({}, { forward: 1 });   // on the rungs, under the climb-off's start
    expect((p.other.sim.moves as typeof p.moves).state().kind).toBe('ladder');
    expect((p.other.sim.moves as typeof p.moves).ladderHeld(), "seat 2 holds the ladder: the host's count 1").toBe(0);
    // Seat 1 back in front of the ladder, walked to its foot: no CLIMB on either side.
    const s = p.seat.sim.walker;
    s.place(0, 10, 24);
    p.page.walker.restoreState(s.saveState());
    p.heard.length = 0;
    const log: { room: Seen; page: Seen }[] = [];
    for (let i = 0; i < 120; i++) {
      log.push(p.step({ forward: 1 }));
      expect(p.moves.climbPrompt()?.kind ?? null, `command ${i}: no CLIMB in the room`).not.toBe('ladder');
      expect(p.pageMoves.climbPrompt()?.kind ?? null, `command ${i}: no CLIMB on the page`).not.toBe('ladder');
    }
    expect(p.seat.sim.walker.state.z, 'seat 1 at the foot').toBeLessThan(6);
    const press = p.step({ buttons: Button.Action });
    log.push(press);
    expect(p.moves.ladderAskState().state, 'the press asks nothing in the room').toBe(0);
    expect(p.pageMoves.ladderAskState().state, 'nor on the page').toBe(0);
    expect(p.heard, 'nothing sent').toEqual([]);
    const jump = p.step({ buttons: Button.Jump });
    log.push(jump);
    for (let i = 0; i < 30; i++) log.push(p.step({}));
    expect(log.some((e) => e.room.jumps > 0), 'the jump taken in the room').toBe(true);
    expect(log.some((e) => e.page.jumps > 0), 'and on the page').toBe(true);
    expect(p.moves.state().kind).toBe('none');
    agree(log);
  });

  it("the holder: a grant whose climbOk is lost holds the ladder for the countdown, refusing another's ask, then is freed (type 4)", () => {
    const p = pair([20, 10, 40]);
    p.lost.add(1);
    toFoot(p);
    const press = p.step({ buttons: Button.Action });
    expect(p.heard).toEqual([{ id: 1, ladder: 0, seq: press.seq }]);
    expect(p.room.ladderHost.holder(0)).toBe(1);
    let freedAt = -1;
    for (let i = 0; i < 2 * LADDER_REQUEST_WAIT + 10; i++) {
      const e = p.step({});
      if (freedAt < 0 && p.room.ladderHost.holder(0) === NO_LADDER) freedAt = e.seq;
    }
    expect(p.moves.state().kind, 'never mounted without the take').toBe('none');
    expect(p.page.walker.state.y).toBeLessThan(1);
    expect(freedAt, 'freed by the countdown\'s release').toBeGreaterThan(press.seq + 2 * LADDER_REQUEST_WAIT - 4);
  });

  it("proof (ii): a reconnect between the ask and the grant -- the new connection's page asks nothing: the room's record of the old ask is reset and its holder freed; no mount", () => {
    const p = pair([20, 10, 40]);
    p.lost.add(1);                                                   // the old page never hears the grant
    toFoot(p);
    p.step({ buttons: Button.Action });
    expect(p.room.ladderHost.holder(0)).toBe(1);
    const conn = { send: (): void => {}, close: (): void => {} };
    p.room.hello(1, conn, { type: 'hello', version: PROTOCOL_VERSION, name: 'P1', map: 'MP99', session: 'tab1'.padEnd(22, '_') });   // the same session: a takeover
    p.room.step();
    expect(p.room.ladderHost.holder(0), 'freed at the takeover').toBe(NO_LADDER);
    const seat = p.room.player(1);
    if (seat) {
      const m = seat.sim.moves as typeof p.moves;
      expect(m.ladderAskState().state, "the room's mirror asks nothing for the new page").toBe(0);
      expect(m.state().kind).toBe('none');
    }
  });

  for (const how of ['death', 'leave', 'respawn', 'round'] as const) {
    it(`proof (iii): a holder whose seat ${how === 'round' ? "round ends (the next round's spawn)" : how === 'death' ? 'dies' : how === 'leave' ? 'leaves' : 'respawns'} is freed at once`, () => {
      const p = pair([20, 10, 40]);
      p.lost.add(1);
      toFoot(p);
      p.step({ buttons: Button.Action });
      expect(p.room.ladderHost.holder(0)).toBe(1);
      const room = p.room as unknown as { spawn(q: unknown, kind: string): void; endRound(): void; startRound(newMatch: boolean): void };
      if (how === 'death') expect(p.room.devKill(1)).toBe(true);
      else if (how === 'leave') p.room.leave(1);
      else if (how === 'respawn') room.spawn(p.seat, 'respawn');
      else { room.endRound(); room.startRound(false); }             // the round's end and the next one's start (its spawns)
      p.room.step();
      expect(p.room.ladderHost.holder(0), `freed after the ${how}`).toBe(NO_LADDER);
    });
  }
});
