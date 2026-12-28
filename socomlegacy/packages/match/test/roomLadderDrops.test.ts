import { describe, expect, it } from 'vitest';
import { Button, encodeCommands, quantiseCommand, simClipsFromBytes, TICK_HZ, throttleFrameEnds, type Command, type SimClips } from '../../viewer/src/sim';
import { LADDER_REQUEST_WAIT, NO_LADDER } from '../../viewer/src/ladderRequest';
import { GAP_WAIT, MAX_BATCH } from '../src/room';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { IDLE, ladderPolys, roomPagePair, simMap } from './helpers/roomPagePair';

/**
 * R4-LADDER head 2's review F3: the room's drop paths must not part the page and the room over a ladder request. The page
 * ran every command it sent; the room lays a dropped stretch without its ticks (`dropStretch`: the backlog's and the
 * intake's cut, LATER 123 and 136) and goes on past a number that never came (the gap path, which an 'ahead' or a
 * discarded flood leaves too). So the grant's take (`Command.climbTake`, which rides the view byte, not a press button)
 * is laid from a dropped command as its presses are, and the request's countdown (TickLadderRequest's, once a game frame,
 * D4:L509087-509098) runs for every command the page ran and the room did not -- dropped or lost -- so the two clear it
 * on the same command. Through the REAL room beside the page's predictor (`./helpers/roomPagePair.ts`). Evidence kind:
 * unit test on the committed fixture data and a synthetic hull. Skipped without the fixtures.
 */

const PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const noData = !PACK || !READERC;

describe.skipIf(noData)(`R4-LADDER head 2 F3: the room's drop paths and the ladder request${noData ? ` (${FIXTURES_ABSENT})` : ''}`, () => {
  let loaded: SimClips | null = null;
  const clips = (): SimClips => (loaded ??= simClipsFromBytes(PACK!, READERC));

  /** The pair at a ladder's foot, CLIMB offered on both; seat 2 sends its idle commands as `other`. */
  function rig() {
    const p = roomPagePair(simMap(ladderPolys()), clips(), [0, 10, 24]);
    for (let i = 0; i < 400 && p.moves.climbPrompt()?.kind !== 'ladder'; i++) p.step({ forward: 1 });
    expect(p.moves.climbPrompt()?.kind).toBe('ladder');
    const other = (): void => {
      p.room.binary(2, encodeCommands({ viewTick: p.room.tick, commands: [quantiseCommand({ ...IDLE, seq: p.room.player(2)!.sim.seq + 1 })] }));
      p.room.step();
    };
    /** Seat 1's next command, made and run on the page alone (what the room does with it is the test's). */
    let seq = (): number => p.page.seq + 1;
    const pageRuns = (c: Partial<Command> = {}): Command => { const cmd = quantiseCommand({ ...IDLE, ...c, seq: seq() }); p.page.apply(cmd); return cmd; };
    const toRoom = (cmds: readonly Command[]): void => {
      for (let i = 0; i < cmds.length; i += MAX_BATCH) p.room.binary(1, encodeCommands({ viewTick: p.room.tick, commands: cmds.slice(i, i + MAX_BATCH) }));
    };
    return { ...p, other, pageRuns, toRoom, nextSeq: () => seq() };
  }

  it("the cut (an 11 s stall, the oldest commands cut at intake): a take inside the dropped stretch is laid -- the room mounts on its next run command; its holder emptied", () => {
    const r = rig();
    const press = r.step({ buttons: Button.Action });
    expect(r.heard).toEqual([{ id: 1, ladder: 0, seq: press.seq }]);
    // The stall: the page runs on alone -- its take on the first command after the grant, then the mount and the rungs.
    const held: Command[] = [];
    for (let t = 0; t < 11 * TICK_HZ; t++) {
      held.push(r.pageRuns(t === 0 ? { climbTake: true } : t > 60 && t <= 120 ? { forward: 1 } : {}));   // up a little, then held
      r.other();
    }
    expect(r.pageMoves.state().kind, 'the page mounted on its take and holds the rungs').toBe('ladder');
    r.room.takeDrops();
    r.toRoom(held);
    const cut = (r.room.player(1) as unknown as { cut: Command[] }).cut;
    expect(cut.some((c) => c.climbTake === true), 'the take is in the cut stretch').toBe(true);
    r.other();                                                       // the next step: the cut dropped at its top
    expect((r.room.takeDrops() ?? {})['command: cut'] ?? 0).toBeGreaterThan(0);
    for (let i = 0; i < 4; i++) r.other();
    expect(r.moves.ladderAskState().state, "the room's record no longer asks").toBe(0);
    expect(r.moves.ladderHeld(), 'the room took the hold').toBe(0);
    expect(r.room.ladderHost.holder(0), 'the arrival emptied the holder').toBe(NO_LADDER);
    expect(r.moves.state().kind === 'none', 'the room mounted').toBe(false);
  });

  it('the cut over a wait whose grant was lost: the countdown runs on the dropped commands -- once the room has caught up, its record is the page\'s, both cleared, the holder freed, and a Jump after is taken on both', () => {
    const r = rig();
    r.lost.add(1);
    r.step({ buttons: Button.Action });
    expect(r.moves.climbAsked()).toBe(true);
    const held: Command[] = [], pageAt = new Map<number, string>();
    const rec = (a: { state: number; wait: number }): string => `${a.state}/${a.wait}`;
    for (let t = 0; t < 11 * TICK_HZ; t++) { const c = r.pageRuns(); held.push(c); pageAt.set(c.seq, rec(r.pageMoves.ladderAskState())); r.other(); }
    expect(r.pageMoves.climbAsked(), "the page's countdown ran out during the stall").toBe(false);
    r.toRoom(held);
    const last = held[held.length - 1]!.seq, parted: number[] = [];
    // The room catches up a few commands a step; at the last command each step ran, its record against the page's there.
    for (let i = 0; i < 3000 && r.room.player(1)!.sim.seq < last; i++) {
      r.other();
      const at = r.room.player(1)!.sim.seq;
      if (pageAt.has(at) && rec(r.moves.ladderAskState()) !== pageAt.get(at)) parted.push(at);
    }
    expect(r.room.player(1)!.sim.seq, 'the room has caught up').toBe(last);
    expect(parted, "commands at which the room's record and the page's differed").toEqual([]);
    expect(r.room.ladderHost.holder(0), 'the holder freed').toBe(NO_LADDER);
    const jumps = [r.room.player(1)!.sim.jumps, r.page.jumps];
    const e = r.step({ buttons: Button.Jump });
    for (let i = 0; i < 3; i++) r.step({});
    expect([e.room.jumps - jumps[0]!, e.page.jumps - jumps[1]!], 'the Jump taken on both').toEqual([1, 1]);
  });

  it("the gap path (a number lost past the redundancy, as an 'ahead' or a discarded flood leaves): the countdown runs for the lost command too -- once the room goes on, its record is the page's on every command after", () => {
    const r = rig();
    r.lost.add(1);
    r.step({ buttons: Button.Action });
    let seq = r.page.seq;
    const both = (): Command => { const cmd = quantiseCommand({ ...IDLE, seq: ++seq }); r.page.apply(cmd); r.toRoom([cmd]); r.other(); return cmd; };
    for (let i = 0; i < 20; i++) both();
    while (!throttleFrameEnds(seq)) both();                         // the next command a game frame's first
    r.page.apply(quantiseCommand({ ...IDLE, seq: ++seq }));         // the page ran it; the room never hears it
    for (let i = 0; i < GAP_WAIT + 4; i++) both();                  // the room waits for it, then goes on without it
    for (let i = 0; i < 20 && r.room.player(1)!.sim.seq < seq; i++) r.other();
    expect(r.room.player(1)!.sim.seq, 'the room went on past the lost number').toBe(seq);
    const parted: number[] = [];
    for (let i = 0; i < 2 * LADDER_REQUEST_WAIT; i++) {
      both();
      const room = r.moves.ladderAskState(), page = r.pageMoves.ladderAskState();
      if (room.state !== page.state || room.wait !== page.wait) parted.push(seq);
    }
    expect(r.moves.ladderAskState().state, 'the wait ran out').toBe(0);
    expect(parted, 'commands on which the room\'s record and the page\'s differed').toEqual([]);
  });
});
