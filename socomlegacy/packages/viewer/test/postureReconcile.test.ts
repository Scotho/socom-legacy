// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { FlyCamera } from '../src/camera';
import { groundPolygons, packGround, POSTURE_RECONCILE_ADAPTATION, WalkMode } from '../src/walk';
import { Traversal } from '../src/traversal';
import { ownPostureOf, type Command, type OwnPosture } from '../src/net/protocol';

/**
 * lane-stance PART 3 (page prediction; `POSTURE_RECONCILE_ADAPTATION`, a browser adaptation of the port's own netcode): the
 * page adopts the room's own posture report (`WalkMode.reconcilePosture`) with every guard the design's review names --
 * its changes 1-4 and 7 and its section 5.2 -- each held here on the real `WalkMode` (its real `Traversal`, its kept
 * commands made by its own net tap), the room's report fed by hand. The harness holds the same against the real room
 * (`stanceTwin.test.ts`).
 */

const dt = 1 / 60;
const ground = packGround(
  { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
  [{ modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-200, 0, 200, 200, 0, 200, 200, 0, -200, -200, 0, -200]) }],
  [{ modelName: 'worldmodel', path: 'worldmodel/floor', first: 0, count: 1 }],
);
const made: WalkMode[] = [];
afterEach(() => { for (const m of made.splice(0)) m.unbindKey(); });

type Kept = { seq: number; stance: string; pending: string | null; clip: boolean; moving: boolean };
function rig() {
  const canvas = document.createElement('canvas');
  canvas.setPointerCapture = () => {}; canvas.releasePointerCapture = () => {}; canvas.hasPointerCapture = () => false;
  const fly = new FlyCamera(canvas), walk = new WalkMode(fly);
  made.push(walk);
  walk.setGround(ground, [0, 0, 0]);
  walk.useTraversal((w, g) => new Traversal(w.grid, groundPolygons(g)));
  fly.setPose({ x: 5, y: 40, z: 6, yaw: 0, pitch: 0 });
  let forward = 0;
  fly.groundWish = () => ({ forward, right: 0, boost: false });
  const sent: Command[] = [];
  walk.setNetTap((cmd) => { sent.push({ ...cmd, seq: sent.length + 1 }); });
  walk.setMode('walk');
  const frames = (n: number): void => { for (let i = 0; i < n; i++) walk.frame(dt); };
  frames(20);
  const kept = (): Kept[] => (walk as unknown as { kept: Kept[] }).kept;
  const at = (seq: number): Kept => kept().find((k) => k.seq === seq)!;
  const live = (): { stance: string; pending: string | null } => {
    const w = (walk as unknown as { walker: { stance: string; pendingStance: string | null } }).walker;
    return { stance: w.stance, pending: w.pendingStance };
  };
  const report = (seq: number, stance: OwnPosture['stance'], extra: Partial<OwnPosture> = {}): string => walk.reconcilePosture({ seq, stance, pending: null, clip: false, ...extra });
  return { walk, fly, frames, sent, kept, at, live, report, taps: () => walk.nextCommand() - 1, setForward: (f: number) => { forward = f; } };
}

describe('PART 3: the page adopts the room\'s posture report (POSTURE_RECONCILE_ADAPTATION)', () => {
  it('a labelled adaptation: a debounce of two reports, a cap of four adoptions a second', () => {
    expect(POSTURE_RECONCILE_ADAPTATION).toEqual({ reports: 2, perSecond: 4 });
  });

  it('(7) two differing reports with increasing numbers: the first waits, the second adopts -- the kept command and the live body take the room\'s stance', () => {
    const r = rig();
    const a = r.taps() - 6;
    expect(r.report(a, 'crouch')).toBe('debounce');
    expect(r.live().stance, 'one report moves nothing').toBe('stand');
    expect(r.report(a, 'crouch'), 'the same number again: still one').toBe('debounce');
    expect(r.report(a + 1, 'crouch')).toBe('adopted');
    expect(r.at(a + 1).stance).toBe('crouch');
    expect(r.live().stance).toBe('crouch');
    expect(r.at(r.taps()).stance, 'every command since re-run on the room\'s posture').toBe('crouch');
  });

  it('a press made after the reported command, still in flight, is applied again by the re-run -- never undone', () => {
    const r = rig();
    const a = r.taps() - 3;
    r.walk.setStance('prone');                                      // the page's press, riding its next command
    r.frames(2);
    const press = r.sent.find((c) => c.seq > a && (c.stance === 2))?.seq;
    expect(press, 'the prone press rode a command after the report\'s').toBeGreaterThan(a + 1);
    expect(r.report(a, 'crouch')).toBe('debounce');
    expect(r.report(a + 1, 'crouch')).toBe('adopted');
    expect(r.at(a + 1).stance).toBe('crouch');
    expect(r.live().stance, 'the press re-run on the room\'s posture: prone, not crouch').toBe('prone');
  });

  it('(2) the skip test is a kept command for the reported number -- none (an old numbering, pruned): nothing; many grounded ticks since (a new body mark each) do not stop it', () => {
    const r = rig();
    expect(r.report(r.taps() + 50, 'crouch')).toBe('no kept entry');
    r.walk.setNetTap(() => undefined, 9000);                       // a new numbering: nothing kept
    expect(r.report(r.taps(), 'crouch')).toBe('no kept entry');
    const r2 = rig();
    r2.frames(40);                                                 // forty grounded ticks: the body mark moved forty times
    const a = r2.taps() - 30;
    expect(r2.report(a, 'crouch')).toBe('debounce');
    expect(r2.report(a + 1, 'crouch')).toBe('adopted');
  });

  it('(3) the stance word decides; the request is compared only when neither body holds a clip; a room clip is waited out, never ended', () => {
    const r = rig();
    const a = r.taps() - 4;
    expect(r.report(a, 'stand', { pending: 'prone', clip: true }), 'a clip on the room: the request not compared').toBe('agree');
    expect(r.report(a, 'stand', { pending: 'prone' }), 'no clip either side: the request differs').toBe('debounce');
    const r2 = rig();
    const b = r2.taps() - 4;
    expect(r2.report(b, 'crouch', { clip: true })).toBe('room clip');
    expect(r2.report(b + 1, 'crouch', { clip: true })).toBe('room clip');
    expect(r2.live().stance, 'nothing laid while the room\'s clip plays').toBe('stand');
  });

  it('(4) an adoption survives a later rewind from below it: the re-run lays it again, and the kept command holds it', () => {
    const r = rig();
    const a = r.taps() - 4;
    r.report(a - 1, 'crouch');
    expect(r.report(a, 'crouch')).toBe('adopted');
    const rerun = (r.walk as unknown as { rerunFrom(from: number, between: () => void, stopAfter: null, replayed: undefined, told: 'redone', o: object): boolean });
    expect(rerun.rerunFrom.call(r.walk, a - 3, () => undefined, null, undefined, 'redone', { relog: true }), 'a rewind from below the adoption').toBe(true);
    expect(r.at(a).stance).toBe('crouch');
    expect(r.live().stance).toBe('crouch');
  });

  it('(5) a turret take whose command M follows the reported one: no adoption until it is past', () => {
    const r = rig();
    const a = r.taps() - 4;
    r.walk.mountTake(r.taps() + 1);
    r.report(a - 1, 'crouch');
    expect(r.report(a, 'crouch')).toBe('take in flight');
  });

  it('(6) dead (the live flag): no adoption, and the debounce forgotten', () => {
    const r = rig();
    const a = r.taps() - 4;
    r.report(a - 1, 'crouch');
    r.walk.setDead(true);
    expect(r.report(a, 'crouch')).toBe('dead');
    r.walk.setDead(false);
    expect(r.report(a + 1, 'crouch'), 'a fresh first report after the death').toBe('debounce');
  });

  it('(1) a traversal move under way -- the dive -- or one a kept command since held: no rewind (it would drop the move for good)', () => {
    const r = rig();
    r.setForward(1);
    r.frames(60);                                                  // running
    r.walk.setStance('prone');                                     // the running prone: the dive
    r.frames(2);
    expect(r.walk.traversal()?.busy(), 'the dive runs').toBe(true);
    const a = r.taps() - 1;
    r.report(a - 1, 'crouch');
    expect(r.report(a, 'crouch')).toBe('moving');
    expect(r.kept().filter((k) => k.seq >= a).some((k) => k.moving), 'the kept commands know the move').toBe(true);
  });

  // The guard no seed of the twin's report generator meets by chance since C103-1 (`stanceTwin.test.ts`, the guards'
  // coverage): a knock laid on the body as it stands (no `after`) after the reported command -- no kept state before it
  // holds the knock, so a rewind from A would erase it: 'no replay', nothing laid, the debounce untouched.
  it('(no replay) a knock laid as it stands since the reported command: no rewind through it, nothing laid', () => {
    const r = rig();
    const a = r.taps() - 4;
    expect(r.walk.knock({ velocity: [0, 0, 0], fall: 'fallForward' }), 'laid as it stands').toBe(true);
    expect(r.report(a, 'crouch')).toBe('no replay');
    expect(r.at(a).stance, 'nothing laid at A').toBe('stand');
  });

  it('(7) the cap: at most four adoptions in a second; the fifth waits', () => {
    const r = rig();
    // Ten kept commands, all after the first (the hub's run of 2026-12-15: `taps - 20` was command 0, kept by none, so the
    // first pair never adopted and the cap was never reached -- the test's fault, not the walk's).
    let a = r.taps() - 12;
    const outcomes: string[] = [];
    for (let n = 0; n < 5; n++) {
      const want = n % 2 === 0 ? 'crouch' : 'stand';
      r.report(a, want); a++;
      outcomes.push(r.report(a, want)); a++;
    }
    expect(outcomes).toEqual(['adopted', 'adopted', 'adopted', 'adopted', 'capped']);
  });

  // The review of record of 8eb8652866, finding 1 (BEFORE LANDING): on next a press acts on the walker at once, between ticks,
  // and rides the next command; an adoption read before that tick re-runs only SENT commands and so erased the press on the
  // page while the room applied it. A press acted and not yet sent holds the adoption ('press waiting'); the debounce keeps
  // its count, and the next report, after the press is sent, adopts with the press among the commands re-run.
  it('(1) a press acted at once and not yet sent: no adoption ("press waiting"); the next report, after its tick, adopts and the press stands', () => {
    const r = rig();
    const a = r.taps() - 4;
    expect(r.report(a, 'crouch')).toBe('debounce');                 // the debounce's first report, before the press
    r.walk.setStance('prone');                                      // at once on next, its bit waiting for the tick
    expect(r.report(a + 1, 'crouch')).toBe('press waiting');
    expect(r.live().stance, 'the press kept').toBe('prone');
    r.frames(1);                                                    // its tick: the press sent
    expect(r.report(a + 2, 'crouch'), 'the debounce kept its count').toBe('adopted');
    expect(r.live().stance, 'the sent press re-run on the room\'s posture').toBe('prone');
  });

  it('(1) a swap acted at once and not yet sent: no adoption; the hand stays the swapped one', () => {
    const r = rig();
    const a = r.taps() - 4;
    expect(r.walk.swapWeapon('pistol')).not.toBeNull();
    const hand = r.walk.hand();
    r.report(a, 'crouch');
    expect(r.report(a + 1, 'crouch')).toBe('press waiting');
    expect(r.walk.hand(), 'the swap kept').toBe(hand);
  });

  it('(1) a hold and a jump acted at once and not yet sent: no adoption', () => {
    const r = rig();
    r.walk.setStance('crouch');
    r.frames(60);                                                   // crouched, the transition over
    const a = r.taps() - 4;
    expect(r.walk.hold('seal_crouch_reload', 1.9), 'the crouched reload held').toBe(true);
    r.report(a, 'prone');
    expect(r.report(a + 1, 'prone')).toBe('press waiting');
    const r2 = rig();
    const b = r2.taps() - 4;
    expect(r2.walk.jump(), 'the jump taken').toBe(true);
    r2.report(b, 'crouch');
    expect(r2.report(b + 1, 'crouch')).toBe('press waiting');
  });

  // C103-1 (the third reader of db1cb9e471, FIX BEFORE LANDING): a report naming the page's LATEST command -- a link faster
  // than a tick, the report heard before the page's next tick -- has no command after it to re-run, and the look record a
  // re-run starts from is the NEXT command's (`canReplay`'s `LookLog.after`), not made until that tick. It answered 'no
  // replay' before the debounce, so on such a link no report could ever correct a split. It counts, and adopts on the live
  // body: nothing to re-run.
  it('C103-1: a report naming the latest command counts in the debounce and adopts on the live body (nothing to re-run)', () => {
    const r = rig();
    const first = r.taps();
    expect(r.report(first, 'crouch'), 'the latest command: the debounce\'s first').toBe('debounce');
    while (r.taps() === first) r.frames(1);
    const second = r.taps();
    expect(r.report(second, 'crouch'), 'the latest command again, one tick on: adopted').toBe('adopted');
    expect(r.at(second).stance, 'the kept command holds the room\'s posture').toBe('crouch');
    expect(r.live().stance, 'the live body takes it').toBe('crouch');
    r.frames(3);
    expect(r.at(r.taps()).stance, 'the commands after it run from the room\'s posture').toBe('crouch');
    expect(r.report(r.taps(), 'crouch'), 'and the next report agrees').toBe('agree');
  });

  // C103-3 (the third reader of db1cb9e471, FIX BEFORE LANDING): the kept command's clip is compared with the room's report
  // for the SAME command, and the room captures it right after that command's apply, before its pops (`room.ts` `run`:
  // `ownPostureOf` with the one-shot slot on `sim.seq`, then `watchCut`). The page kept it at send time, after the tick's
  // pops, by `oneShotOnTop` -- which asks the NEXT command (`taps + 1`). At a window's last command the two parted.
  it('C103-3: each kept command\'s clip is the one-shot slot on that command -- a flinch window [s, s+5): s..s+4 held, s+5 not', () => {
    const r = rig();
    const s = r.taps() + 1;
    r.walk.setFlinchPose(() => ({ clip: 'seal_flinch_rarm', frame: 3, loop: false, rootY: null }), { start: s, until: s + 5 });
    while (r.taps() < s + 7) r.frames(1);
    const seqs = [s - 1, s, s + 1, s + 2, s + 3, s + 4, s + 5, s + 6];
    expect(seqs.map((q) => `${q - s}: ${r.at(q).clip}`)).toEqual(['-1: false', '0: true', '1: true', '2: true', '3: true', '4: true', '5: false', '6: false']);
  });

  // The review's finding 4: the report's `clip` is the stance gate's own waiting test -- any full-body owner on the body
  // (`Walker.bodyOwner`: an action, a hold, the dance, a move's clip) or the one-shot slot (`oneShotOnTop`) -- not three
  // transition names, so a hold on one side never lets an adoption lay a request the other side would take at once.
  it('(3) the capture counts a full-body hold as a clip, as the stance gate holds a request under it', () => {
    const r = rig();
    r.walk.setStance('crouch');
    r.frames(60);
    expect(r.walk.hold('seal_crouch_reload', 1.9)).toBe(true);
    r.frames(2);
    const w = (r.walk as unknown as { walker: Parameters<typeof ownPostureOf>[0] }).walker;
    expect(ownPostureOf(w, r.taps()).clip).toBe(true);
  });
});
