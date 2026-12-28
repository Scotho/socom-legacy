import { describe, expect, it } from 'vitest';
import type { Grid } from '@s2u/scene';
import { cameraLook, centreClaim, encodeCommands, faceToward, MoverSim, quantiseCommand, Walker, type Command, type ServerEvent } from '../../viewer/src/sim';
import { clipsFromPack, motionTableFromArchive } from '../../viewer/src/motionTable';
import { simSkeletonsFromBytes } from '../../viewer/src/simMap';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { hitPoseRoom, PAGE_CLIPS, type V3 } from './helpers/hitPoseRoom';
import { usePlantState } from './helpers/plantStates';

/**
 * A guard for the room's order: the frame a command's round is judged on has the shooter's feet AFTER that command's step.
 * The room steps the body, then lays the command's aim frame on it (`../src/room.ts`: `sim.apply`, then `aim`). The foot
 * plant is walking his feet meanwhile (the turn-step clips loaded, as on a live server; the rifle lowered, the stick at
 * rest, the look turning), so the feet before the step and after it differ. One tick of the plant is under 0.2 u, inside
 * the claim's tolerances: the round alone cannot show it, and the frame is compared.
 *
 * What it is not: a player's shot. An honest page sends no such round -- it refuses every bullet until the rifle is fully
 * up (`../../viewer/src/matchFirearm.ts`, `raiseRefused`), and the plant stops once the rifle starts to rise
 * (`../../viewer/src/footPlant.ts`, `FootPlant.tick`: `raiseWeight() !== 0`). The feet it expects come from a stand-in, a
 * second `MoverSim` given the same commands and never told the room's body: the mover the room runs, not the page's own
 * tick (`WalkMode`). So it says nothing of whether page and room agree. Evidence kind: unit test, on the fixture disc's MP2
 * skeleton and clips over the rig's flat floor.
 */
const MP2 = fixture('RUN/MP2.ZDB'), PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const HAVE = !!MP2 && !!PACK && !!READERC;
/** Degrees a command: under the look gate's full rate, so each command's look is laid as given. */
const TURN = 3.2;
/** Commands of the turn before the look comes to the target; it goes on past him. */
const LEAD = 20;

describe.skipIf(!HAVE)(`the room's order, a lowered rifle's round as the plant moves the shooter's feet (no honest page sends it)${HAVE ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  usePlantState(true);
  for (const way of [1, -1] as const) it(`turning ${way > 0 ? 'left' : 'right'}: the judged frame has the feet after the command's step, and the round strikes the man the look is on`, () => {
    const t = hitPoseRoom(simSkeletonsFromBytes(MP2!, READERC!, PACK!).seal[0]!, clipsFromPack(PACK!, PAGE_CLIPS), motionTableFromArchive(READERC!));
    const a = t.room.player(1)!, from = a.sim.walker.state;
    // the stand-in, a second mover: placed as the rig places seat 1, its thirty still commands run, its look then
    // laid at once
    const page = new MoverSim(new Walker((t.room as unknown as { map: { grid: Grid } }).map.grid), null);
    page.walker.state.yaw = from.yaw;
    page.walker.place(0, 20, 0);
    const base: Omit<Command, 'seq'> = { forward: 0, right: 0, yaw: from.yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
    for (let seq = a.sim.seq - 29; seq <= a.sim.seq; seq++) page.apply(quantiseCommand({ ...base, seq }));
    page.allowSnap();
    const B = t.drawn('spinehi');
    const at = faceToward({ feet: [0, 0, 0], posture: 'stand' }, B);
    let last: V3 = [0, 0, 0], moved = 0;
    /** One command of the turn on both movers, the target still; the stand-in's feet after it. */
    const turn = (yaw: number): V3 => {
      const cmd = quantiseCommand({ ...base, seq: a.sim.seq + 1, yaw: ((yaw % 360) + 360) % 360, pitch: at.pitch });
      page.apply(cmd);
      t.room.binary(1, encodeCommands({ viewTick: t.room.tick, commands: [cmd] }));
      t.room.binary(2, encodeCommands({ viewTick: t.room.tick, commands: [{ ...base, seq: t.room.player(2)!.sim.seq + 1, yaw: 90 }] }));
      t.room.step();
      const s = page.walker.state, feet: V3 = [s.x, s.y, s.z];
      moved = Math.hypot(feet[0] - last[0], feet[2] - last[2]);
      last = feet;
      return feet;
    };
    turn(at.yaw - way * TURN * LEAD);
    for (let i = LEAD - 1; i > 0; i--) turn(at.yaw - way * TURN * i);
    // the command that brings the look onto him from where the feet have been walked to, still turning
    const s = page.walker.state, look = faceToward({ feet: [s.x, s.y, s.z], posture: 'stand' }, B).yaw;
    const feet = turn(s.yaw + Math.max(-TURN, Math.min(TURN, ((look - s.yaw + 540) % 360) - 180)));
    expect(moved, "the plant moved the shooter's feet on the command he fires on").toBeGreaterThan(0.03);

    const seq = a.sim.seq, view = { feet, yaw: page.walker.state.yaw, pitch: page.walker.state.pitch, posture: page.walker.posture };
    const { eye } = cameraLook(view);
    const claim = centreClaim(view, [feet[0], feet[1] + 15.4, feet[2]], Math.hypot(B[0] - eye[0], B[1] - eye[1], B[2] - eye[2]));
    const judged = [...a.cone.frame(seq)!.feet];
    t.room.text(1, { type: 'fire', seq, ...claim, weapon: 0, viewTick: t.room.tick });
    turn(page.walker.state.yaw + way * TURN);
    judged.forEach((v, i) => expect(v, `the judged frame's feet ${i} are those after the command's step`).toBeCloseTo(feet[i]!, 6));
    const hit = t.events(1).filter((e): e is Extract<ServerEvent, { type: 'impact' }> => e.type === 'impact').at(-1);   // the shooter's own word of it
    expect(hit?.body, 'the round is taken and strikes him').toBe(2);
  });
});
