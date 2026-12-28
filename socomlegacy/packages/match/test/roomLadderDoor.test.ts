import { describe, expect, it } from 'vitest';
import type { EffectProgram, WorldPoly } from '@s2u/scene';
import { Button, encodeCommands, quantiseCommand, simClipsFromBytes, TICK_HZ, type Command, type DoorSpec, type SimClips } from '../../viewer/src/sim';
import { MAX_BATCH } from '../src/room';
import { actionInputs, pageSources, type SourcePages } from '../../viewer/src/actionWiring';
import { LADDER_KINDS, LADDER_RELOAD_FOOT_READING, type Traversal } from '../../viewer/src/traversal';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { IDLE, ladderPolys, quad, roomPagePair, simMap } from './helpers/roomPagePair';

/**
 * R4-LADDER head 1, CanPerformAction's ladder half (r0004 `FUN_00599b40`, D4:L493559-493614; the parity ledger's row
 * r0004:0x00599b40; research 389 s4; reading, pending review). An action object of type 0 (`+0x24`), which the map's
 * `actions.rdr` names DOOR (the loader's name switch, viewer `mapActions.ts` `ACTION_TYPE_CODES`), is refused while r4
 * 0x554630(actor, 1, 1, 1) answers (D4:L493575-493576; the function D4:L455944-455974: the ladder's state 5, a posture-5
 * top, or the current blend `Climb off ladder`, `Ladderslide`, `Ladderslide land`, `Ladder -> slide`); r0001's twin
 * `FUN_00594350` answers 1 for type 0 (D:L452730-452732). The offer builder r4 0x599050 asks it before it posts the
 * action's offer (D4:L493288-493297), so a door in reach is not offered on a ladder.
 *
 * The port's ladder phases are `Traversal`'s ladder kinds (`LADDER_KINDS`). Here a door stands in reach of a ladder's foot
 * (research 86's ladder hull, the door's leaf 15 to the side): the real `Room` with the fixtures' clips loaded, the
 * commands as bytes, the door asked as the page asks it (`door`, naming its last command); beside it the page's predictor
 * on the same commands and the page's own door source (`actionWiring.ts` `pageSources` -> `actionInputs`) over the page's
 * `Traversal`. On every command of the foot's mount, the rungs, the slide and its landing, and the step-off, the room
 * drops the ask 'ladder' and the door stays shut, and the page does not offer the door; once off the ladder both take it.
 * The reticle's pick (`DoorPage.target`) is given as on the door: what is under test is the ladder's refusal, not the pick.
 *
 * Evidence kind: unit test on the committed fixture data and a synthetic hull; no capture. Skipped without the fixtures.
 */

const PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const noData = !PACK || !READERC;

/** The ladder's phases (research 86 s2.8: state 5 from the mount's push to the end of the climb-off or the step-off; the
 * slide's landing the `Ladderslide land` blend), as the port's `Traversal` names them. */
const LADDER = new Set(['ladderMount', 'ladderMountTop', 'ladder', 'ladderOffTop', 'ladderOffBottom', 'ladderSlide', 'ladderSlideLand']);

/** A door whose leaf stands at x 15-27 on the plane z 15, in reach of the ladder's foot; central `room.test.ts`'s swing. */
function ladderDoorMap() {
  const leaf: WorldPoly = { ...quad([15, 0, 15, 27, 0, 15, 27, 24, 15, 15, 24, 15], 2), path: 'worldmodel/door_1' };
  const sweep = { minX: -27, maxX: 27, minZ: -27, maxZ: 27 };
  const quarter: [number, number, number, number] = [0, Math.SQRT1_2, 0, Math.SQRT1_2];
  const swing: EffectProgram = {
    name: 'door_1_swing', root: 0, flags: 0, nodes: ['NA'],
    sequences: [{
      name: 'NA', activation: 1, ops: [
        { op: 'if', conditions: [{ kind: 'valve', valve: 'door_1_valve', operation: 2, operand: 0 }] },
        { op: 'fromTo', node: -6, flags: 0x40, seconds: 1, from: [1, 1, 1], to: [1, 1, 1], rotation: { from: [0, 0, 0, 1], to: quarter } },
        { op: 'valve', valve: 'door_1_valve', operation: 0x0b, operand: 1 },
        { op: 'else' },
        { op: 'fromTo', node: -6, flags: 0x40, seconds: 1, from: [1, 1, 1], to: [1, 1, 1], rotation: { from: quarter, to: [0, 0, 0, 1] } },
        { op: 'valve', valve: 'door_1_valve', operation: 0x0b, operand: 0 },
        { op: 'endif' },
      ],
    }],
  };
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  return simMap(ladderPolys(), {
    leaves: [{ poly: leaf, sweep }],
    specs: (owners): DoorSpec[] => [{
      index: 0, node: 'door_1', path: 'worldmodel/door_1', valve: 'door_1_valve', range: 30, elevation: -1,
      programs: [swing], local: identity, parent: identity, owners, sweep,
    }],
  });
}

/** The page's door source over the page's own `Traversal`: the reticle on the door, the walk free and alive. */
function pageDoor(t: Traversal): () => boolean {
  const pages: SourcePages & { traversal: { hudClimb(): null; traversal(): Traversal } } = {
    walk: { mode: () => 'walk', isDead: () => false, isLocked: () => false, actionGateShut: () => false },
    doors: { target: () => 0 },
    actions: { target: () => null },
    bomb: null,
    grenade: { c4Target: () => null },
    turrets: { mounted: () => null, prompt: () => null },
    traversal: { hudClimb: () => null, traversal: () => t },
  };
  return () => actionInputs(pageSources(pages)).door === true;
}

describe.skipIf(noData)(`r0004 CanPerformAction type 0 (a DOOR) refused on a ladder, room and page on the same commands${noData ? ` (${FIXTURES_ABSENT})` : ''}`, () => {
  let loaded: SimClips | null = null;
  const clips = (): SimClips => (loaded ??= simClipsFromBytes(PACK!, READERC));

  it('the foot mount, the rungs, the slide, its landing: the door asked on each command is dropped "ladder" and the page offers none; off, both take it', () => {
    const { room, step, moves, pageMoves } = pair();
    const door = pageDoor(pageMoves);
    for (let i = 0; i < 400 && moves.climbPrompt()?.kind !== 'ladder'; i++) step({ forward: 1 });
    expect(moves.climbPrompt()?.kind).toBe('ladder');
    expect(door(), 'the control: at the foot, off the ladder, the page offers the door').toBe(true);
    room.takeDrops();
    const kinds = new Set<string>();
    let asked = 0, offered = 0;
    /** One command; on a ladder after it, the door asked naming it (the page's ask) and the page's offer read. */
    const ride = (c: Parameters<typeof step>[0]): string => {
      const e = step(c);
      expect(e.page.kind, 'the page and the room in the same move').toBe(e.room.kind);
      if (!LADDER.has(e.room.kind)) return e.room.kind;
      kinds.add(e.room.kind);
      if (door()) offered++;
      room.text(1, { type: 'door', seq: e.seq, door: 0 }); asked++;
      return e.room.kind;
    };
    expect(ride({ buttons: Button.Action })).toBe('none');         // the press asks the room (R4-LADDER head 2)
    expect(ride({})).toBe('ladderMount');                           // the next command takes its grant and mounts
    for (let i = 0; i < 400 && moves.state().kind !== 'ladder'; i++) ride({});
    for (let i = 0; i < 800 && room.player(1)!.sim.walker.state.y <= 14; i++) ride({ forward: 1 });
    ride({ buttons: Button.Action });                               // the slide from the rungs
    for (let i = 0; i < 800 && moves.state().kind !== 'none'; i++) ride({});
    expect(moves.state().kind).toBe('none');
    // Head 1's review F4: each phase shown to have run, the slide's landing among them (`Ladderslide land`, r4 0x554630's
    // blend term).
    for (const k of ['ladderMount', 'ladder', 'ladderSlide', 'ladderSlideLand']) expect(kinds.has(k), `${k} was crossed (saw ${[...kinds].join(', ')})`).toBe(true);
    for (let i = 0; i < 4; i++) step({});
    expect(asked).toBeGreaterThan(100);
    expect(offered, 'commands on a ladder the page offered the door on').toBe(0);
    expect((room.takeDrops() ?? {})['door: ladder'] ?? 0, 'asks the room dropped as on a ladder').toBe(asked);
    expect(room.doors.state(0).valve, 'the door stayed shut').toBe(0);
    // Off the ladder: the page offers it and the room takes it.
    expect(door()).toBe(true);
    const e = step({});
    room.text(1, { type: 'door', seq: e.seq, door: 0 });
    for (let i = 0; i < 80; i++) step({});
    expect(room.doors.state(0).valve).toBe(1);
  });

  it("the head (review F4): the head's mount (0x2e reversed), the rungs and the climb-off at the head (0x2e, `Climb off ladder`): refused on each command, on both", () => {
    const { room, step, moves, pageMoves } = roomPagePair(ladderDoorMap(), clips(), [0, 60, -20]);   // on the deck, its back to the ladder
    const door = pageDoor(pageMoves);
    for (let i = 0; i < 400 && moves.climbPrompt()?.kind !== 'ladder'; i++) step({ forward: -1 });
    expect(moves.climbPrompt()?.kind, "the head's CLIMB offered, backing onto its short quad").toBe('ladder');
    room.takeDrops();
    const kinds = new Set<string>();
    let asked = 0, offered = 0;
    const ride = (c: Parameters<ReturnType<typeof pair>['step']>[0]): string => {
      const e = step(c);
      expect(e.page.kind, 'the page and the room in the same move').toBe(e.room.kind);
      if (!LADDER.has(e.room.kind)) return e.room.kind;
      kinds.add(e.room.kind);
      if (door()) offered++;
      room.text(1, { type: 'door', seq: e.seq, door: 0 }); asked++;
      return e.room.kind;
    };
    expect(ride({ forward: -1, buttons: Button.Action })).toBe('none');   // the press asks the room (R4-LADDER head 2)
    expect(ride({})).toBe('ladderMountTop');                        // the take: backing onto it, no "180"
    for (let i = 0; i < 400 && moves.state().kind !== 'ladder'; i++) ride({});
    for (let i = 0; i < 2000 && moves.state().kind !== 'none'; i++) ride({ forward: 1 });   // up, off at the head
    expect(moves.state().kind).toBe('none');
    for (const k of ['ladderMountTop', 'ladder', 'ladderOffTop']) expect(kinds.has(k), `${k} was crossed (saw ${[...kinds].join(', ')})`).toBe(true);
    for (let i = 0; i < 4; i++) step({});
    expect(asked).toBeGreaterThan(20);
    expect(offered, 'commands on a ladder the page offered the door on').toBe(0);
    expect((room.takeDrops() ?? {})['door: ladder'] ?? 0, 'asks the room dropped as on a ladder').toBe(asked);
    expect(room.doors.state(0).valve, 'the door stayed shut').toBe(0);
  });

  it("an ask named at a command the room dropped (review F2; LATER 136's flood cut): no frame, judged by the body now, on the rungs: dropped 'ladder'", () => {
    const { room, step, moves } = pair();
    for (let i = 0; i < 400 && moves.climbPrompt()?.kind !== 'ladder'; i++) step({ forward: 1 });
    step({ buttons: Button.Action });
    for (let i = 0; i < 400 && moves.state().kind !== 'ladder'; i++) step({});
    for (let i = 0; i < 10; i++) step({});
    expect(moves.state().kind).toBe('ladder');
    // An 11 s stall (another test's rig): page 1 sends nothing while the room goes on; a door asked
    // naming one of its held commands, then the held commands at once, past QUEUE_MAX: the oldest cut at intake and
    // dropped at the next step's top, the ask decided at its dropped command (`asksAt`), which never ran: no frame.
    const other = (): void => {
      room.binary(2, encodeCommands({ viewTick: room.tick, commands: [quantiseCommand({ ...IDLE, seq: room.player(2)!.sim.seq + 1 })] }));
      room.step();
    };
    let seq = room.player(1)!.sim.seq;
    const held: Command[] = [];
    for (let t = 0; t < 11 * TICK_HZ; t++) { held.push(quantiseCommand({ ...IDLE, seq: ++seq })); other(); }
    room.takeDrops();
    for (let i = 0; i < held.length; i += MAX_BATCH) room.binary(1, encodeCommands({ viewTick: room.tick, commands: held.slice(i, i + MAX_BATCH) }));
    const cut = (room.player(1) as unknown as { cut: Command[] }).cut;
    expect(cut.length, 'the oldest kept aside to be cut').toBeGreaterThan(30);
    const named = held[30]!.seq;
    room.text(1, { type: 'door', seq: named, door: 0 });
    other();                                                         // the next step: the cut, then the asks at it
    const d = room.takeDrops() ?? {};
    expect(d['command: cut'] ?? 0, 'the stretch dropped').toBeGreaterThan(0);
    expect(room.player(1)!.cone.frame(named), 'the named command never ran: no frame').toBeUndefined();
    expect(moves.state().kind, 'the body the drop leaves: on the rungs').toBe('ladder');
    expect(d['door: ladder'] ?? 0, "the door's ask dropped 'ladder' at the dropped command").toBe(1);
    for (let i = 0; i < 80; i++) other();
    expect(room.doors.state(0).valve, 'the door stayed shut').toBe(0);
  });

  it("the step-off at the foot (0x2c played backwards, state 5 until it ends): refused on each command of it, on both", () => {
    const { room, step, moves, pageMoves } = pair();
    const door = pageDoor(pageMoves);
    for (let i = 0; i < 400 && moves.climbPrompt()?.kind !== 'ladder'; i++) step({ forward: 1 });
    let e = step({ buttons: Button.Action });
    for (let i = 0; i < 400 && moves.state().kind !== 'ladder'; i++) e = step({});
    for (let i = 0; i < 400 && room.player(1)!.sim.walker.state.y <= 10; i++) e = step({ forward: 1 });
    for (let i = 0; i < 800 && moves.state().kind !== 'ladderOffBottom'; i++) e = step({ forward: -1 });
    expect(moves.state().kind).toBe('ladderOffBottom');
    room.takeDrops();
    let asked = 0, offered = 0;
    for (let i = 0; i < 400 && moves.state().kind === 'ladderOffBottom'; i++) {
      expect(e.page.kind).toBe(e.room.kind);
      if (door()) offered++;
      room.text(1, { type: 'door', seq: e.seq, door: 0 }); asked++;
      e = step({});
    }
    for (let i = 0; i < 4; i++) step({});
    expect(asked).toBeGreaterThan(0);
    expect(offered).toBe(0);
    expect((room.takeDrops() ?? {})['door: ladder'] ?? 0).toBe(asked);
    expect(room.doors.state(0).valve).toBe(0);
  });

  function pair() {
    return roomPagePair(ladderDoorMap(), clips(), [0, 10, 24]);
  }
});

// Head 1's review F5: the step-off's door refusal rests on the same inference as LADDER_RELOAD_FOOT_READING (state 5 held
// through the one-shot 0x2c played backwards; viewer `traversal.ts`), so `LADDER_KINDS` carries `ladderOffBottom` exactly
// when that reading refuses -- a flipped reading cannot leave the door's refusal over the step-off stale unnoticed.
it("LADDER_KINDS carries the step-off at the foot exactly when LADDER_RELOAD_FOOT_READING refuses (review F5)", () => {
  expect(LADDER_KINDS.has('ladderOffBottom')).toBe(LADDER_RELOAD_FOOT_READING === 'refused');
});
