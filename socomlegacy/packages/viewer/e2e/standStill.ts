/**
 * A menu page's body at rest before a spec aims from it (LATER 2494, #1091; a test instrument, product track): the menu
 * hook's feet read once per RENDERED frame until they have not moved over `frames` frames running, and -- `moveEnded` --
 * no traversal move runs (a climb holds the facing until its end: `Traversal.yaw`, written over the camera's yaw by
 * `WalkMode.look`, so a turn made inside the move is undone). Self-contained (no closure), so a spec hands it to
 * `page.evaluate` and a unit test runs it over a real `WalkMode` (`test/e2eStandStill.test.ts`).
 */

/** The menu hook's reads this needs (`MatchWindowHook` `feet`, `traversal`), as plain shapes. */
interface StillHook {
  feet(): [number, number, number] | null;
  traversal?(): { kind: string } | null;
}

export interface StillOptions {
  /** Consecutive rendered frames the feet must stay within `eps` of the frame before. */
  frames: number;
  /** Units on the ground plane between two frames' feet. */
  eps: number;
  /** Wait for any traversal move to end first (its hold on the facing let go). */
  moveEnded: boolean;
  /** Give up after this many frames (a failure, said with what was read). */
  maxFrames: number;
  /** And after this many milliseconds of the page's clock, should the page draw no frame at all. */
  maxMs: number;
}

export interface StillRead {
  still: boolean;
  /** The feet at the last frame read (null with no body). */
  feet: [number, number, number] | null;
  /** Frames read, and the run of unmoved frames at the end. */
  frames: number;
  run: number;
  /** The traversal's kind at the last frame read ('none' with no move). */
  move: string;
  ms: number;
}

/**
 * The spec's settles: twelve frames (a fifth of a second at 60 frames a second, and twelve frames of the page's game
 * clock however slowly it draws), a hundredth of a unit a frame, at most 600 frames or 30 s. A spec's own choice.
 */
export const STILL: StillOptions = { frames: 12, eps: 0.01, moveEnded: false, maxFrames: 600, maxMs: 30_000 };

/**
 * Counted in rendered frames, not wall time: `MenuWalker.walkRoute`'s own settle (`./menuMatch`) is two reads 300 ms of
 * wall clock apart, which a page that draws no frame in that window passes whatever its body still has to do. Each
 * animation frame here runs after the page's own frame (its callback was asked for first), so every read sees a frame
 * the page has stepped; a frame that ran no tick moves nothing, so it takes a RUN of frames, not one.
 */
export const feetStillInPage = (o: StillOptions): Promise<StillRead> => {
  const h = (window as unknown as { __frontEndMatch?: StillHook }).__frontEndMatch;
  if (typeof h?.feet !== 'function') throw new Error('the menu hook has no feet() (ACT-4\'s read)');
  const t0 = performance.now();
  return new Promise<StillRead>((done) => {
    let last = h.feet(), run = 0, frames = 0, move = 'none', over = false;
    const end = (still: boolean): void => {
      if (over) return;
      over = true;
      clearTimeout(backstop);
      done({ still, feet: last, frames, run, move, ms: performance.now() - t0 });
    };
    const backstop = setTimeout(() => end(false), o.maxMs);
    const frame = (): void => {
      if (over) return;
      frames++;
      const feet = h.feet();
      move = h.traversal?.()?.kind ?? 'none';
      const moved = feet && last ? Math.hypot(feet[0] - last[0], feet[2] - last[2]) : Infinity;
      last = feet;
      run = moved <= o.eps && (!o.moveEnded || move === 'none') ? run + 1 : 0;
      if (run >= o.frames) end(true);
      else if (frames >= o.maxFrames) end(false);
      else requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
};

/**
 * The facing menuFrostfire's climber steps off the crate at (#1091): south and a little east, off the crate's open side. Not
 * straight back (180): the climb ends at x 937.63, and there the taller crate beside it (`worldmodel/crates1/prop01`, x to
 * 934.4, z from 778.1) meets the body's side, so from a step further in the same walk stands pressed against that crate
 * (`test/e2eStandStill.test.ts`). That this is what the red browser runs met is not shown. In December's browser runs the body
 * came off EAST of the crate (x 946, z 777) facing 180, which the walk code alone does not do; why is open (LATER 3381), and
 * this facing keeps it out of this test's way.
 */
export const CRATE_OFF_YAW = 210;
