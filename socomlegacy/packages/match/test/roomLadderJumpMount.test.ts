import { describe, expect, it } from 'vitest';
import { Button, simClipsFromBytes, type SimClips } from '../../viewer/src/sim';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { agree, box, floor, ladderPolys, roomPagePair, simMap, type Seen } from './helpers/roomPagePair';

/**
 * R4-LADDER head 1, the refusals the page and the room each compute, held through the REAL room beside the page's
 * predictor on the same commands (`./helpers/roomPagePair.ts`: the fixtures' clips loaded, the commands as bytes).
 *
 * TryJump (r0004 `FUN_00583490`, D4:L481329-481426; r0001 `FUN_0057e1b0`, D:L440776-440867; the parity ledger's row
 * r0004:0x00583490; research 385 s5): no jump while r4 0x554630(actor, 1, 1, 1) answers (D4:L481364; r0001's twin
 * `FUN_0054f6e0` at D:L440809, unchanged) or, new in r0004 (P6), while r4 0x5ad5b0 (`FUN_005a78d0`'s twin, D:L462447-462466:
 * `Climb crate`, `Climb medium`, `Stand -> Hang`, `Climb over`, `Step up`, `Stand -> Ladder`) answers (D4:L481366). The port
 * carries both by the mover a move holds: `MoverSim.jump` hands a press under a move (`Traversal.busy`) to
 * `Traversal.jump`, which acts only in the hang (its let-go, `FUN_00581dc0` D:L418136-418138) -- so the walker's jump is
 * never asked mid-clip.
 *
 * CanMountLadderFromTop / FromFoot (r0004 `FUN_00584cf0` D4:L482126-482173, `FUN_00584f20` D4:L482219-482266; r0001
 * `FUN_0057f7d0` D:L441495-441530, `FUN_0057f9c0` D:L441576-441607; rows r0004:0x00584cf0 / 0x00584f20; research 391
 * s2.4): r0004 adds IsChangingWeapons(actor, 1) (r4 0x5ad660, D4:L482145) and type 0x2c `Stand -> Ladder` on top
 * (D4:L482152; FromFoot's D4:L482245). The swap is the offer's own refusal in the port (`climbOffered` ->
 * `Walker.swapping`, LATER 1787); the 0x2c half is the order of `Traversal.step` (the ladder's own moves take the tick
 * before the ladder is offered).
 *
 * In every case the room and the page agree on every command (the move, the clip, the jumps, the air, the feet), and
 * the refused press is taken on the same command on both once the move or the swap is over.
 *
 * Evidence kind: unit test on the committed fixture data and synthetic hulls; no capture. Skipped without the fixtures.
 */

const PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const noData = !PACK || !READERC;

type Step = ReturnType<typeof roomPagePair>['step'];
type Log = { room: Seen; page: Seen; seq: number }[];

/** `press` on every command until `until` (at most `max`), logged. */
function hold(step: Step, press: Parameters<Step>[0], until: (e: Log[number]) => boolean, max = 800): Log {
  const log: Log = [];
  for (let i = 0; i < max; i++) {
    const e = step(press);
    log.push(e);
    if (until(e)) break;
  }
  return log;
}

describe.skipIf(noData)(`r0004 TryJump and the ladder mounts: refused mid-blend, the room and the page on the same commands${noData ? ` (${FIXTURES_ABSENT})` : ''}`, () => {
  let loaded: SimClips | null = null;
  const clips = (): SimClips => (loaded ??= simClipsFromBytes(PACK!, READERC));

  // A floor with a crate 12 high (the low climb, `Climb crate`), 27 (the medium), a step 8 (the automatic `Step up`), a
  // wall 10 to climb over, and a ledge 30 (`Stand -> Hang`), each one's near face at z 0, at x = 0.
  it.each([
    ['Climb crate (0x2a)', box(-10, -30, 10, 0, 12, 4), 'low', 'seal_climbcrate'],
    ['Climb medium (r4 0x409e60)', box(-10, -30, 10, 0, 27, 1), 'med', 'seal_climb_medium'],
    ['Climb over (r4 0x409e70)', box(-10, -2, 10, 0, 10, 5, false), 'over', 'seal_climb_over'],
    ['Stand -> Hang (0x21)', box(-10, -30, 10, 0, 30, 1), 'high', 'seal_stand2hang'],
    ['Step up (r4 0x409e50, the automatic one)', box(-10, -30, 10, 0, 8, 4), null, 'seal_step_up'],
  ] as const)('%s: a Jump pressed on every command of the clip is refused on both; the first after it jumps on the same command', (_name, polys, kind, clip) => {
    const { step, moves, seat } = roomPagePair(simMap([floor(-1200, -1200, 1200, 1200, 0), ...polys]), clips(), [0, 10, 24]);
    let log: Log;
    if (kind !== null) {
      for (let i = 0; i < 200 && moves.climbPrompt()?.kind !== kind; i++) step({ forward: 1 });
      expect(moves.climbPrompt()?.kind).toBe(kind);
      log = [step({ buttons: Button.Action })];
    } else {
      // The walk's hit stores the contact; the step-up pushes with the stick at rest (NU-1c B12, viewer peekClimbBlends).
      log = hold(step, { forward: 1 }, (e) => e.room.kind === 'climb' || seat.sim.walker.storedContact() !== null, 200);
      if (log.at(-1)!.room.kind !== 'climb') log.push(step({}));
    }
    expect(log.at(-1)!.room.kind).toBe('climb');
    const jumps = log.at(-1)!.room.jumps;
    // The Jump on every command while the climb's clip plays (for the ledge, until the hang: there the Jump is its let-go).
    log.push(...hold(step, { buttons: Button.Jump }, (e) => e.room.kind !== 'climb'));
    const onClip = log.filter((e) => e.room.clip === clip);
    expect(onClip.length, `${clip} played (the loaded clip)`).toBeGreaterThan(0);
    expect(log.every((e) => e.room.jumps === jumps && !e.room.airborne), 'no jump taken mid-clip in the room').toBe(true);
    if (kind === 'high') {
      expect(log.at(-1)!.room.kind).toBe('hang');
      agree(log);
      return;
    }
    log.push(...hold(step, {}, (e) => e.room.kind === 'none', 600));
    expect(log.at(-1)!.room.kind).toBe('none');
    const after = step({ buttons: Button.Jump });
    log.push(after);
    agree(log);
    expect(after.room.jumps, 'the first Jump after the climb jumps').toBe(jumps + 1);
    expect(after.page.jumps, 'on the same command on the page').toBe(jumps + 1);
  });

  it('the ladder: a Jump on every command of the foot mount (0x2c) and the rungs (state 5) is refused on both', () => {
    const { step, moves } = roomPagePair(simMap(ladderPolys()), clips(), [0, 10, 24]);
    for (let i = 0; i < 400 && moves.climbPrompt()?.kind !== 'ladder'; i++) step({ forward: 1 });
    // R4-LADDER head 2: the press asks the room; the next command takes its grant and mounts (a Jump on it refused too).
    const log: Log = [step({ buttons: Button.Action }), step({ buttons: Button.Jump })];
    expect(log[0]!.room.kind).toBe('none');
    expect(log[1]!.room.kind).toBe('ladderMount');
    const jumps = log[0]!.room.jumps;
    log.push(...hold(step, { buttons: Button.Jump }, (e) => e.room.kind === 'ladder'));
    log.push(...hold(step, { forward: 1, buttons: Button.Jump }, () => false, 60));
    agree(log);
    expect(log.some((e) => e.room.clip === 'seal_stand2ladder')).toBe(true);
    expect(log.some((e) => e.room.clip === 'seal_climbladder')).toBe(true);
    expect(log.slice(1).every((e) => e.room.jumps === jumps && (e.room.kind === 'ladderMount' || e.room.kind === 'ladder'))).toBe(true);
  });

  it('Stand -> Ladder (0x2c) on top -- the foot mount and the step-off: an Action press on every command mounts nothing more; off, the press mounts on the same command on both', () => {
    const { step, moves } = roomPagePair(simMap(ladderPolys()), clips(), [0, 10, 24]);
    for (let i = 0; i < 400 && moves.climbPrompt()?.kind !== 'ladder'; i++) step({ forward: 1 });
    const log: Log = [step({ buttons: Button.Action }), step({ buttons: Button.Action })];   // R4-LADDER head 2: the ask, then the take
    expect(log[0]!.room.kind).toBe('none');
    expect(log[1]!.room.kind).toBe('ladderMount');
    log.push(...hold(step, { buttons: Button.Action }, (e) => e.room.kind !== 'ladderMount'));
    expect(log.at(-1)!.room.kind, 'the mount ran to the rungs, the presses on its clip taking nothing').toBe('ladder');
    log.push(...hold(step, { forward: 1 }, (e) => e.room.feet[1] > 10, 400));
    log.push(...hold(step, { forward: -1 }, (e) => e.room.kind === 'ladderOffBottom'));
    expect(log.at(-1)!.room.clip).toBe('seal_stand2ladder');
    log.push(...hold(step, { buttons: Button.Action }, (e) => e.room.kind !== 'ladderOffBottom'));
    expect(log.at(-1)!.room.kind, 'the step-off ran out, the presses on its clip taking nothing').toBe('none');
    const offered = hold(step, { forward: 1 }, () => moves.climbPrompt()?.kind === 'ladder', 400);
    log.push(...offered);
    expect(moves.climbPrompt()?.kind).toBe('ladder');
    const again = step({ buttons: Button.Action });
    log.push(again);
    expect([again.room.kind, again.page.kind], 'the press asks on both (R4-LADDER head 2)').toEqual(['none', 'none']);
    const took = step({});
    log.push(took);
    agree(log);
    expect([took.room.kind, took.page.kind], 'the take mounts on the same command on both').toEqual(['ladderMount', 'ladderMount']);
  });

  it('IsChangingWeapons, the moving swap (the overlay `Moving rifle -> Pistol`, r4 0x409e38 in 0x5ad660\'s slot test): the stick into the ladder, a press each command mounts nothing on either side until it ends', () => {
    const { step, moves, seat, page } = roomPagePair(simMap(ladderPolys()), clips(), [0, 10, 24]);
    for (let i = 0; i < 400 && moves.climbPrompt()?.kind !== 'ladder'; i++) step({ forward: 1 });
    expect(moves.climbPrompt()?.kind).toBe('ladder');
    const log: Log = [step({ forward: 1, buttons: Button.Swap, weapon: 1 })];
    expect(seat.sim.walker.overlay, 'the room swaps on the move (the overlay)').not.toBeNull();
    expect(page.walker.overlay, 'the page too').not.toBeNull();
    let refused = 0;
    for (let i = 0; i < 400 && seat.sim.walker.swapping(); i++) {
      const e = step({ forward: 1, buttons: Button.Action, weapon: 1 });
      log.push(e);
      if (seat.sim.walker.swapping()) { expect([e.room.kind, e.page.kind]).toEqual(['none', 'none']); refused++; }
    }
    expect(refused, 'presses refused while the overlay played').toBeGreaterThan(10);
    const after = log.at(-1)!.room.kind === 'ladderMount' ? [] : hold(step, { forward: 1, buttons: Button.Action, weapon: 1 }, (e) => e.room.kind === 'ladderMount', 10);
    log.push(...after);
    agree(log);
    expect(log.at(-1)!.room.kind).toBe('ladderMount');
  });

  it('IsChangingWeapons (r4 0x5ad660, D4:L482145), the standing swap: a press at the foot during it mounts nothing on either side; after it, on the same command on both', () => {
    const { step, moves, seat, page } = roomPagePair(simMap(ladderPolys()), clips(), [0, 10, 24]);
    for (let i = 0; i < 400 && moves.climbPrompt()?.kind !== 'ladder'; i++) step({ forward: 1 });
    for (let i = 0; i < 30; i++) step({});                          // still at the foot: the swap is the full-body one
    expect(moves.climbPrompt()?.kind, 'still offered, standing (the still cast, LDR-1)').toBe('ladder');
    const log: Log = [step({ buttons: Button.Swap, weapon: 1 })];
    expect(seat.sim.walker.action?.name, 'the room swaps standing').toBe('swapStand');
    expect(page.walker.action?.name, 'the page too').toBe('swapStand');
    let refused = 0;
    for (let i = 0; i < 400 && seat.sim.walker.swapping(); i++) {
      const e = step({ buttons: Button.Action, weapon: 1 });
      log.push(e);
      // A press on a command the swap plays through (still swapping after it) mounts nothing, in the room or on the page.
      if (seat.sim.walker.swapping()) { expect([e.room.kind, e.page.kind]).toEqual(['none', 'none']); refused++; }
    }
    expect(refused, 'presses refused while the swap played').toBeGreaterThan(10);
    const after = log.at(-1)!.room.kind === 'ladderMount' ? [] : hold(step, { buttons: Button.Action, weapon: 1 }, (e) => e.room.kind === 'ladderMount', 10);
    log.push(...after);
    agree(log);
    expect(log.at(-1)!.room.kind).toBe('ladderMount');
    expect(after.length, 'the mount within two presses after the swap ends').toBeLessThanOrEqual(2);
  });
});
