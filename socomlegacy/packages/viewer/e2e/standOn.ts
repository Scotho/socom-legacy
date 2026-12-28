/** A point or a body's feet, (x, y, z). */
type V3 = readonly [number, number, number];

/** How far off the spot the caller may end: the measured spot's own check, never widened. */
export const STAND_LIMIT = 3;
/** This near, a stand that shows no prompt is the page's fault and not the pose's: nothing is walked again. */
export const STAND_SURE = 0.5;
/** How far behind the spot, along the look, each approach begins: the walk in then faces the look already. */
export const STAND_LEAD = 20;
export const STAND_TRIES = 5;

export interface StandIo {
  /** The feet, once they no longer move. */
  feet(): Promise<readonly number[]>;
  /** Walks to a point as a player does. */
  walk(to: V3): Promise<void>;
  /** Turns to the look, standing. */
  look(): Promise<void>;
  /** Whether the page shows the prompt from here. */
  shown(): Promise<boolean>;
}

/**
 * Walks a body onto a measured spot, facing `yaw`, until the prompt is on its page (a TEST INSTRUMENT, product track; it
 * changes nothing in the game). A walk coasts past its mark and a standing turn slides the feet, so one walk and one turn
 * ended 3.8 u off on one run and beside the prompt's band on another (MP73's radio: its plate is about 4 u across the
 * look, and beside it the crosshair is on the radio's body: `radioMeasuredPose.devdisc.test.ts`). So each approach comes in
 * along the look, which leaves next to no turn, and aims short by what the last one missed by. No look is searched for and
 * the limit is not widened: within `STAND_SURE` of the spot without the
 * prompt it fails at once, for that is the page's; after `STAND_TRIES` it fails with every stand it had.
 */
export async function standOn(spot: V3, yaw: number, io: StandIo): Promise<number> {
  const r = yaw * Math.PI / 180, back: V3 = [spot[0] + Math.sin(r) * STAND_LEAD, spot[1], spot[2] + Math.cos(r) * STAND_LEAD];
  let aim: V3 = spot;
  const had: string[] = [];
  for (let n = 0; n < STAND_TRIES; n++) {
    await io.walk(back);
    await io.walk(aim);
    await io.look();
    const f = await io.feet(), dx = f[0]! - spot[0], dz = f[2]! - spot[2], off = Math.hypot(dx, f[1]! - spot[1], dz), shown = await io.shown();
    had.push(`${off.toFixed(2)} u off (${dx.toFixed(2)}, ${dz.toFixed(2)}), ${shown ? 'prompt' : 'no prompt'}`);
    if (shown && off < STAND_LIMIT) return off;
    if (!shown && off < STAND_SURE) throw new Error(`the page shows no prompt AT the measured pose: ${had.join(' | ')}`);
    aim = [aim[0] - dx, aim[1], aim[2] - dz];
  }
  throw new Error(`the caller never stood on the measured spot with its prompt: ${had.join(' | ')}`);
}
