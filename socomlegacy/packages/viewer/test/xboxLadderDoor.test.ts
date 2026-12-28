import { describe, expect, it, vi } from 'vitest';
import type { CollisionOwner, WorldPoly } from '@s2u/scene';
import { noInput } from '../src/gamepad';
import type { ActionEntry } from '../src/hud';
import { Button, type ClientEvent, type Command, type ServerEvent } from '../src/net/protocol';
import { MoverSim } from '../src/net/moverSim';
import { groundGrid, packGround, Walker, type GroundData, type TraversalHooks, type WalkMode } from '../src/walk';
import { onLadder, type Traversal } from '../src/traversal';
import { walkingObjectives, type WalkingObjectivesDeps } from '../src/xboxPrototype/walkingObjectives';
import { walkingWorld, type WalkingWorldDeps } from '../src/xboxPrototype/walkingWorld';
import { DoorPage } from '../src/doorPage';
import { GATE_PARAMS } from './helpers/gateTable';

/**
 * R4-LADDER head 1's review F1 (reads/review-r4-ladder-head1-55847b34c2.md; research 389 s4; reading, pending review): the
 * Xbox Lite page's own door sources refuse a door on a ladder, as the main page's (`../src/actionWiring` `pageSources`)
 * and the room ('door: ladder', match `room.ts`) do -- r0004's CanPerformAction refuses a type-0 action object, a DOOR,
 * while r4 0x554630(actor, 1, 1, 1) answers (`FUN_00599b40` D4:L493575-493576), the port's ladder phases
 * (`../src/traversal` `LADDER_KINDS`). Without it a Lite player on a ladder is offered the door, the release sends the ask
 * and predicts the swing, and the room's snapshot shuts it again.
 *
 * Through the Lite page's own modules: `walkingObjectives` (its action pick, the HUD's list and the press's fire) over
 * the real `TraversalPage` -> `Traversal` on a real `Walker`, the body taken up a ladder by commands through `MoverSim`
 * (the path the page's predictor and the room run); and `walkingWorld`'s door-only pick over the same walk. The door is
 * in reach on every command (its `target` given, as `roomLadderDoor.test.ts` gives the reticle's pick): what is under test
 * is the ladder's refusal, not the pick. Evidence kind: unit test, a synthetic hull; no game data.
 */

const quad = (pts: number[], ditype: number, appflags = 0, path = 'worldmodel/q'): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, appflags, points: Float32Array.from(pts),
});
const floor = (x0: number, z0: number, x1: number, z1: number, y: number): WorldPoly => quad([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0], 3);

/** `ladderWord.test.ts`'s ladder ground: a 40-high wall at z 0, a ladder 0..40 on it, its head quad 40..50. */
function ladderGround(): GroundData {
  const polys = [
    floor(-100, 0, 100, 100, 0),
    floor(-100, -100, 100, 0, 40),
    quad([-100, 0, 0, 100, 0, 0, 100, 40, 0, -100, 40, 0], 2),
    quad([-3, 0, 0.2, 3, 0, 0.2, 3, 40, 0.2, -3, 40, 0.2], 2, 2, 'worldmodel/lad/ladder'),
    quad([3, 40, 0.2, -3, 40, 0.2, -3, 50, 0.2, 3, 50, 0.2], 2, 2, 'worldmodel/lad/ladder'),
  ];
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  return packGround(GATE_PARAMS, polys, owners) as GroundData;
}

/** The Lite page's two door sources over one walk: the real walker and traversal, a door always under the reticle. */
function lite() {
  const ground = ladderGround();
  const walker = new Walker(groundGrid(ground));
  expect(walker.place(0, 0, 20)).toBe(true);
  walker.state.yaw = 0;                                            // facing -z, the ladder
  let moves: Traversal | null = null, filter: (() => boolean) | null = null;
  const sent: ClientEvent[] = [];
  const walk = {
    useTraversal(factory: ((w: Walker, g: GroundData) => TraversalHooks) | null) { moves = factory?.(walker, ground) as Traversal | undefined ?? null; walker.driver = moves; },
    traversal: () => moves, mode: () => 'walk', isLocked: () => false, isDead: () => false,
    actionGateShut: () => false, lean: vi.fn(), feet: () => [walker.state.x, walker.state.y, walker.state.z], drawnFeet: () => [0, 0, 0], lookAim: () => null,
    posture: () => 'stand', hold: vi.fn(() => true), pickupClaimed: vi.fn(), cancelAction: () => moves?.holdAction?.(false),
    setActionFilter: (next: typeof filter) => { filter = next; }, action: () => { if (filter?.()) return true; moves?.action(); return true; },
    setNetTap: () => {},
    gridOfGround: () => null, grid: () => walker.grid, fireAim: () => null,
  } as unknown as WalkMode;
  const client = { id: 7, team: 'seal', role: 'player', state: 'open', serverTick: () => 0, lastSeq: () => 42,
    send: (event: ClientEvent) => sent.push(event), on: (_cb: (event: ServerEvent) => void) => () => {}, setWorld: () => {} };
  const hud = { setExtraMarks: vi.fn(), setDefuseTimer: vi.fn(), setHoldBar: vi.fn(), setBombCarrier: vi.fn(),
    postMessage: vi.fn(), setAction: vi.fn(), setClimbPrompt: vi.fn(), setNearbyAction: vi.fn() };
  const doors = { target: () => 0, action: vi.fn(() => true) };
  const helper = walkingObjectives({ walk, client: () => client, enabled: () => true, respawnInputActive: () => false,
    world: { world: () => null, doors, gates: { press: () => false }, supportsSwitch: () => true, setActionPressure: () => {} },
    hands: { start: vi.fn() }, pistol: () => false, sound: () => null, hud,
    setGearVisible: vi.fn(), teamOf: () => 'seal', bodyAt: () => [0, 0, 0], clips: null,
  } as unknown as WalkingObjectivesDeps);
  helper.follow();
  // `walkingWorld`'s own door-only pick over the same walk: its map has no doors, so the door in reach is laid on its
  // `DoorPage`'s reticle pick (`target`, as above).
  vi.spyOn(DoorPage.prototype, 'target').mockReturnValue(0);
  const world = walkingWorld({ map: { ground: null, meta: null, doors: [], gates: [] }, walk, client: () => null, enabled: () => true,
    sound: () => null } as unknown as WalkingWorldDeps);
  const sim = new MoverSim(walker, moves);
  let seq = 0;
  const step = (over: Partial<Command> = {}): string => {
    sim.apply({ seq: ++seq, forward: 0, right: 0, yaw: walker.state.yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0, ...over });
    return moves!.state().kind;
  };
  /** The door offered by the Lite page's HUD list (its `frame`), by its action pick, and by the world helper's pick. */
  const offered = (): { hud: boolean; pick: boolean; world: boolean } => {
    helper.frame();
    const entries = (hud.setNearbyAction.mock.lastCall?.[0] ?? null) as ActionEntry[] | null;
    return { hud: (entries ?? []).some((e) => e.prompt === 'door'), pick: helper.report().context === 'door', world: world.prompt() === 'door' };
  };
  return { walker, moves: () => moves!, helper, world, doors, sent, step, offered };
}

describe("R4-LADDER head 1 F1: the Xbox Lite page offers no door on a ladder (r0004 FUN_00599b40's type 0)", () => {
  it('off the ladder the door is offered by all three; on every command of the foot mount and the rungs none is, and no press fires it', () => {
    const h = lite();
    for (let i = 0; i < 10; i++) h.step();
    for (let i = 0; i < 400 && h.moves().climbPrompt()?.kind !== 'ladder'; i++) h.step({ forward: 1 });
    expect(h.moves().climbPrompt()?.kind).toBe('ladder');
    // The control: off the ladder, at its foot, the door is in the HUD's list and the world helper's pick; the action
    // pick's head is the ladder's CLIMB (`traversal`, ahead of the door in `ACTION_CONTEXT_ORDER`).
    expect(h.offered(), 'the control: off the ladder, at its foot, the door is offered').toEqual({ hud: true, pick: false, world: true });
    expect(h.helper.report().context).toBe('traversal');

    const kinds = new Set<string>();
    let on = 0;
    const seen: { hud: number; pick: number; world: number } = { hud: 0, pick: 0, world: 0 };
    const ride = (over: Partial<Command> = {}): string => {
      const kind = h.step(over);
      if (!onLadder(kind)) return kind;
      kinds.add(kind); on++;
      const o = h.offered();
      if (o.hud) seen.hud++;
      if (o.pick) seen.pick++;
      if (o.world) seen.world++;
      return kind;
    };
    expect(ride({ buttons: Button.Action })).toBe('ladderMount');
    // A press and its release on the Lite page's own input while the mount runs: the door is not fired.
    h.helper.input({ ...noInput(), action: true }, 0);
    h.helper.input(noInput(), 0);
    for (let i = 0; i < 400 && h.moves().state().kind !== 'ladder'; i++) ride();
    for (let i = 0; i < 60; i++) ride({ forward: 1 });
    expect(kinds.has('ladderMount') && kinds.has('ladder'), `crossed ${[...kinds].join(', ')}`).toBe(true);
    expect(on).toBeGreaterThan(30);
    expect(seen, 'commands on a ladder the Lite page offered the door on').toEqual({ hud: 0, pick: 0, world: 0 });
    expect(h.doors.action).not.toHaveBeenCalled();
    expect(h.sent.filter((e) => e.type === 'door')).toEqual([]);
  });

  it("R4-LADDER head 2's second review FB2: while a guest's ladder request waits, the Lite page offers no door (FUN_00599b40 D4:L493577); once cleared it does", () => {
    // The room refuses the door's ask while the request waits ('door: climb asked', match room.ts) and so does the main
    // page's door source (`../src/actionWiring` `pageSources`); the Lite page's two door sources must too.
    const h = lite();
    h.moves().setLadderNet({ id: 0, selfGrant: false, send: () => false });   // the room's guest, as `WalkMode` wires it in a room
    for (let i = 0; i < 10; i++) h.step();
    for (let i = 0; i < 400 && h.moves().climbPrompt()?.kind !== 'ladder'; i++) h.step({ forward: 1 });
    expect(h.offered(), 'the control: at the foot, no ask, the door is offered').toEqual({ hud: true, pick: false, world: true });
    h.step({ buttons: Button.Action });
    expect(h.moves().climbAsked(), 'the press asked the room').toBe(true);
    expect(h.moves().state().kind, 'no grant: no mount').toBe('none');
    let asked = 0;
    const seen: { hud: number; pick: number; world: number } = { hud: 0, pick: 0, world: 0 };
    while (h.moves().climbAsked() && asked < 400) {
      const o = h.offered();
      if (o.hud) seen.hud++;
      if (o.pick) seen.pick++;
      if (o.world) seen.world++;
      h.helper.input({ ...noInput(), action: true }, 0);
      h.helper.input(noInput(), 0);
      asked++;
      h.step();
    }
    expect(asked, 'the countdown ran').toBeGreaterThan(250);
    expect(seen, 'commands asked the Lite page offered the door on').toEqual({ hud: 0, pick: 0, world: 0 });
    expect(h.doors.action).not.toHaveBeenCalled();
    expect(h.sent.filter((e) => e.type === 'door')).toEqual([]);
    expect(h.offered().world, 'cleared: the door again').toBe(true);
  });
});
