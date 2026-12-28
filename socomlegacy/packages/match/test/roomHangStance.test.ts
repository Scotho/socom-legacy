import { describe, expect, it } from 'vitest';
import { Button, groundPolygons, MoverSim, readMotionTable, simClipsFromBytes, Traversal, Walker, type SimClips } from '../../viewer/src/sim';
import { WEAPON_LINE_BOTS_READING } from '../../viewer/src/weaponLine';
import { GATE_MOTION_RECORDS } from '../../viewer/test/helpers/gateTable';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { BotClimbDrive, type BotClimbLink } from '../src/bots/climbDrive';
import { agree, box, floor, roomPagePair, simMap, type Seen } from './helpers/roomPagePair';

/**
 * HS-093 (reading, pending review): the hang's buttons through the real room beside the page's predictor, command for
 * command (`./helpers/roomPagePair`). A stance press writes the request alone (r0004 D4:L494250-494367) and the hang reads
 * the stick alone (`FUN_00589990` D4:L484444-484497); viewer `hangStance.test.ts` holds the rule case by case.
 *
 * Evidence kind: unit test on synthetic hulls, with the port's fallback clip shapes and, where the committed fixtures are
 * present, their clips; no disc, no capture.
 */

const PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const noData = !PACK || !READERC;
const FALLBACK: SimClips = { clips: [], table: readMotionTable(GATE_MOTION_RECORDS), roots: new Map() };
let loaded: SimClips | null = null;

const LEDGE = 30;
const map = () => simMap([floor(-1200, -1200, 1200, 1200, 0), ...box(-10, -30, 10, 0, LEDGE, 1)]);

function pair(clips: SimClips) {
  const p = roomPagePair(map(), clips, [0, 10, 24]);
  const log: { room: Seen; page: Seen }[] = [];
  const words = () => {
    const room = p.seat.sim.walker, page = p.page.walker;
    return { room: [room.stance, room.pendingStance], page: [page.stance, page.pendingStance] };
  };
  /** One command on both, the stance and the request the same on both after it. */
  const step = (c: Parameters<typeof p.step>[0] = {}): Seen => {
    const e = p.step(c);
    log.push(e);
    const w = words();
    expect(w.page, `command ${log.length - 1}: the stance and the request, the page against the room`).toEqual(w.room);
    return e.room;
  };
  for (let i = 0; i < 200 && p.moves.climbPrompt()?.kind !== 'high'; i++) step({ forward: 1 });
  expect(p.moves.climbPrompt()?.kind).toBe('high');
  let at = step({ buttons: Button.Action });
  for (let i = 0; i < 600 && at.kind !== 'hang'; i++) at = step();
  expect(at.kind).toBe('hang');
  return { step, log, word: () => words().room, feet: () => p.seat.sim.walker.state };
}

const CROUCH = { buttons: Button.Stance, stance: 1 }, STAND = { buttons: Button.Stance, stance: 0 };

describe.each([
  { name: 'the fallback shapes', skip: false, clips: (): SimClips => FALLBACK },
  { name: `the fixtures' clips${noData ? ` (${FIXTURES_ABSENT})` : ''}`, skip: noData, clips: (): SimClips => (loaded ??= simClipsFromBytes(PACK!, READERC!)) },
])('HS-093: the hang on the wire, $name', ({ skip, clips }) => {
  it.skipIf(skip)('a crouch, a stand and a crouch asked: hanging on both throughout, then up and crouched on both', () => {
    const k = pair(clips());
    for (const [press, pending] of [[CROUCH, 'crouch'], [STAND, null], [CROUCH, 'crouch']] as const) {
      expect(step20(k, press)).toEqual(['hang']);
      expect(k.word()).toEqual(['stand', pending]);
    }
    let at = k.step({ forward: 1 });
    expect(at.kind).toBe('hangUp');
    for (let i = 0; i < 600 && at.kind !== 'none'; i++) at = k.step();
    expect(k.word()).toEqual(['stand', 'crouch']);
    k.step();
    expect(k.word()).toEqual(['crouch', null]);
    expect(k.feet().y).toBeCloseTo(LEDGE, 3);
    agree(k.log);
  });

  it.skipIf(skip)('a crouch asked, then the stick back: standing with it pending on every command in the air, on both', () => {
    const k = pair(clips());
    k.step(CROUCH);
    expect(k.word()).toEqual(['stand', 'crouch']);
    let at = k.step({ forward: -1 });
    expect(at.kind).toBe('hangDown');
    let fell = false;
    for (let i = 0; i < 600 && !(fell && !at.airborne); i++) {
      expect(k.word(), `command ${i} after the let-go`).toEqual(['stand', 'crouch']);
      at = k.step();
      fell ||= at.airborne;
    }
    expect(fell && !at.airborne, 'fell and landed').toBe(true);
    for (let i = 0; i < 60; i++) k.step();                       // the landing and the gate's answer, the same on both
    expect(k.feet().y).toBeCloseTo(0, 3);
    agree(k.log);
  });

  it.skipIf(skip)('the Action pressed, held and let go: hanging on both', () => {
    const k = pair(clips());
    const kinds = new Set([k.step({ buttons: Button.Action | Button.ActionHeld }).kind]);
    for (let i = 0; i < 30; i++) kinds.add(k.step({ buttons: Button.ActionHeld }).kind);
    for (let i = 0; i < 30; i++) kinds.add(k.step().kind);
    expect([...kinds]).toEqual(['hang']);
    agree(k.log);
  });
});

/**
 * LATER 3536, HS-093 with HS-064 part 4: the hit alone writes the request (`FUN_005a5d20` D4:L499802-499804, the stance word
 * stand up there), the pop of `Stand -> Hang` none. The page's side is `WalkMode.setFlinchPose`'s two calls, made by hand:
 * the pair's page is a `MoverSim`.
 */
describe('a hit in Stand -> Hang with a crouch asked', () => {
  it('he falls, lands standing and stays so, nothing pending, on both', () => {
    const p = roomPagePair(map(), FALLBACK, [0, 10, 24]);
    const words = () => [p.seat.sim.walker, p.page.walker].map((w) => [w.stance, w.pendingStance]);
    for (let i = 0; i < 200 && p.moves.climbPrompt()?.kind !== 'high'; i++) p.step({ forward: 1 });
    p.step({ buttons: Button.Action });
    for (let i = 0; i < 5; i++) p.step({});
    let at = p.step(CROUCH);
    expect(at.room.kind, 'on the way up to the ledge').toBe('climb');
    expect(words()).toEqual([['stand', 'crouch'], ['stand', 'crouch']]);
    (p.room as unknown as { flinch(victim: unknown, part: number, was: number): void }).flinch(p.seat, 0, 1e9);
    expect(p.pageMoves.flinchPop(p.page.walker)).toBe(true);
    p.page.walker.layHitStance('stand', true);
    expect(p.moves.state().kind, 'the room popped the climb').toBe('none');
    expect(words(), 'written over by the hit').toEqual([['stand', null], ['stand', null]]);
    for (let i = 0; i < 240; i++) {
      at = p.step({});
      expect(words(), `command ${i} after the hit`).toEqual([['stand', null], ['stand', null]]);
    }
    expect([at.room.airborne, at.page.airborne]).toEqual([false, false]);
  });
});

/** The press, then 20 commands at rest: the moves seen. */
function step20(k: ReturnType<typeof pair>, press: Parameters<ReturnType<typeof pair>['step']>[0]): string[] {
  const kinds = new Set([k.step(press).kind]);
  for (let i = 0; i < 20; i++) kinds.add(k.step().kind);
  return [...kinds];
}

describe("HS-093: a bot's climb needs neither button in a hang", () => {
  it('the climb drive sends no stance and no Action while he hangs, and tops the ledge', () => {
    const m = map(), w = new Walker(m.grid), t = new Traversal(m.grid, groundPolygons(m.ground));
    w.actionRoots = FALLBACK.roots;
    t.setClips(FALLBACK.clips, FALLBACK.table);
    w.weaponLineCast = WEAPON_LINE_BOTS_READING === 'cast';
    w.place(0, 0, 12);
    w.state.yaw = 0;
    const sim = new MoverSim(w, t);
    sim.ai = true;
    const link: BotClimbLink = { entry: [0, 0, 12], exit: [0, LEDGE, -10], yaw: 0, path: 'worldmodel/q', kind: 'high' };
    const drive = new BotClimbDrive(link, 0, () => true);
    let hung = false, result: ReturnType<BotClimbDrive['step']> | null = null;
    for (let tick = 0; tick < 1200 && !result?.done; tick++) {
      const inHang = ['hang', 'hangUp'].includes(t.state().kind);
      result = drive.step(sim, tick);
      if (inHang) {
        hung = true;
        expect((result.command?.buttons ?? 0) & (Button.Stance | Button.Action | Button.ActionHeld), `tick ${tick}`).toBe(0);
      }
      if (result.command) sim.apply(result.command);
    }
    expect(hung).toBe(true);
    expect(result).toMatchObject({ done: true, failed: false });
    expect(w.state.y).toBeCloseTo(LEDGE, 1);
  });
});
