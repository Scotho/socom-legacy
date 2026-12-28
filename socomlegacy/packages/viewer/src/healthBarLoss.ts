import { HUD_LAYOUT } from './hudLayout';

/**
 * The part of the info box's health bar just lost: `CHealthBar`'s third rect (`+0x130`), which waits, then shrinks from
 * its right end (LATER 392 and 1096; research 87 row 1.8, 151 §9.2). `CHealthBar::Update` `FUN_00241cc0` (D:L89935-90039,
 * D4:L96279) and its tick `FUN_00242050` (D:L90045-90117, D4:L96387), the same words in both builds; the info box runs
 * the two each frame, in that order (`FUN_00238500` D:L85555-85557, D4:L91873). [reading, pending review; the hold and
 * the shrink agree with the r0004 capture L392-PC4, itself unreviewed]
 */
export const HEALTH_BAR_LOSS_READING = {
  /** Seconds the lost part waits at its full width: `DAT_00408078` (r0004), the tick's state 1. */
  hold: 0.6,
  /** Bar widths a second it then loses: `DAT_00408080` (r0004), 0.5405405 = 1 / 1.85. */
  drain: 1 / 1.85,
} as const;

/** The game's floats are single precision: in doubles the hold is a frame longer at 30 frames a second. */
const f = Math.fround;
const X = f(HUD_LAYOUT.info.bar.x), W = f(HUD_LAYOUT.info.bar.w);
const HOLD = f(HEALTH_BAR_LOSS_READING.hold), DRAIN = f(HEALTH_BAR_LOSS_READING.drain);

export class HealthBarLoss {
  /** `+0x1c8` and `+0x18`: the viewed body and its health at the last update. */
  private owner: string | null = null;
  private health = -1;
  /** `+0x1b2`: 0 none, 1 laid this frame, 2 waiting or shrinking. */
  private state: 0 | 1 | 2 = 0;
  /** `+0x1b8`, `+0x1bc`, `+0x1c0`, `+0x1c4`: the wait left, the width gone, the left edge, the width laid. */
  private delay = 0;
  private drained = 0;
  private left = 0;
  private width = 0;

  /** `FUN_00241cc0`: a fall lays the part or widens it to the left, the wait not begun again; a rise or another body ends it. */
  update(owner: string | null, value: number): void {
    const health = f(value), edge = f(X + f(W * health));
    if (owner !== this.owner || (owner !== null && health > this.health)) this.state = 0;
    else if (owner !== null && health < this.health) {
      if (this.state === 0) {
        this.width = Math.trunc(f(X + f(W * this.health))) - Math.trunc(edge);   // the rect's whole pixels (`+0x1a4`), which the tick reads
        this.state = 1;
      } else this.width = f(this.width + f(this.left - edge));
      this.left = edge;
    }
    this.owner = owner; this.health = health;
  }

  /** `FUN_00242050`: the wait, then the shrink. The delay is tested before it is counted down. */
  tick(dt: number): void {
    if (this.state === 1) {
      this.delay = HOLD; this.drained = 0; this.state = 2;
    } else if (this.state === 2) {
      // A browser adaptation: a delay of exactly 0 counts as run out. The original tests < 0 to shrink and > 0 to count,
      // so 0 would hold the part for good; its own frame never lands there (L392-PC4: every one drained), a browser's
      // coarse clock can.
      if (this.delay <= 0) {
        this.drained = f(this.drained + f(f(dt) * f(W * DRAIN)));
        if (this.drained > this.width) this.state = 0;
      } else this.delay = f(this.delay - f(dt));
    }
  }

  /** The lost part's right edge in the console's pixels, whole as its rects are; null with none. Its left is the fill's end. */
  right(): number | null {
    return this.state === 0 ? null : Math.trunc(f(this.left + f(this.width - this.drained)));
  }
}
