/**
 * BODY-SHADE (R1824 (1)(b); research 200; reading, pending review): which bodies take the AI map's shade, and when the
 * write happens -- the page's side of `@s2u/scene` `AiBodyShade` (the sampler, the byte, the scale). `Play` drives it
 * for every body it places: the page's own, the remote players', the hostages' and the replay's (`./remotePlayers`).
 */
import type { MoverSnapshot } from './animator';
import { throttleFrameEnds, TICK } from './mover';

/**
 * [reading] When the byte is written (`FUN_005af930` D:L466978-466993: only when the body has its ground contact record;
 * skipped otherwise, the last value kept -- `AiBodyShade.update`'s `contact`). The original running (SHADE-TRACE-r0004
 * (b), (c), ATLAS): a DEAD body is still written (thrown across cells after its health reached 0, its byte followed
 * them), and a body on a LADDER too (MP2's ladder in shade-1 cells: 84 on 627 of 627 ladder ticks) -- against the brief's
 * "dead or on a ladder: skipped". No tick without the contact record was seen (the contact word never 0). So the port
 * writes every time: an ASSUMPTION for a body with no contact record, which is NOT TESTED and which the port cannot tell
 * (it never says false). Remote players and hostages: the own body's rule by READING alone (no exclusion found; not every
 * route followed; no trace holds one). The writer's switch and override: `@s2u/scene` `AI_SHADE_CONTROLS_READING`.
 */
export const BODY_SHADE_CONTACT_READING = 'always written: dead and on a ladder too (the trace); no-contact untested';

/**
 * [reading, pending review] What a body carries takes the BODY's shade: the renderer reads the byte of the ROOT object it is
 * drawing for every node under it (`FUN_003586a0` r0004 D4:L258434; D4:L256601, 256774, 256818, 256895-256906 -- the
 * reviewer's reading; r0001 alike: the root kept at D:L235711 and handed to `FUN_003b6d10` for each node, D:L235428, 235601,
 * 235645). So the rifle, the pistol, the launcher and the item under the body's nodes take its scale on their three
 * directional colours, the ambient untouched: `./rootShade` (the scale by the drawn root), `./lighting` `directionalShare`
 * (the part of the baked colour it scales), `./world` (the held models' graph). No capture of a carried weapon in shade has
 * been compared. A dropped, placed or thrown object is its own root: `BODY_SHADE_LOOSE_PLACEHOLDER`. The first-person
 * arms and weapon: r0004 draws neither (SHADE-TRACE-r0004 (b)); the port's keep today's light. A model pack's weapon draws
 * with the pack's own unlit material, which has no directional part to scale.
 */
export const BODY_SHADE_CARRIED_READING = 'everything under the body\'s root takes the body\'s shade';

/**
 * [placeholder] An object that is its OWN root -- a thrown round, a dropped weapon or item, a placed charge -- keeps full
 * light here, and the original does NOT do that for a thrown round: the same formula at the round's own byte (the original
 * running, SHADE-TRACE-r0004 (b)4: 365 of 366 ticks, and three more passes; `FUN_003c9fb0` D:L320175-320179). A dropped or a
 * placed one by reading alone (`FUN_003e7490` D4:L342631, `FUN_003ec150` D4:L345983). Not built; that record settles it.
 */
export const BODY_SHADE_LOOSE_PLACEHOLDER = 'a thrown, dropped or placed object keeps full light';

/**
 * [placeholder] Another player's, a hostage's and a replay's place at a logic tick is the ROOM's, as the bodies are drawn
 * from it (its snapshots, every second 60 Hz tick, a straight line between two). The original shades its own console's copy
 * at the copy's place; how far that stands from the room's is not measured. Settled by a two-console trace of one player's
 * byte and place on the other's console.
 */
export const BODY_SHADE_VIEW_SAMPLE_PLACEHOLDER = 'a viewed body is sampled at the room\'s place on each game frame';

/**
 * [reading] The order in the tick: the byte the original holds on a tick is the sample at the feet of the tick BEFORE
 * (SHADE-TRACE-A-r0004, the original running, PINE per logic tick: 13,296 of 13,302 counted ticks equal the port's byte
 * at the previous tick's feet, 12,505 at the same tick's; ATLAS's ADDENDUM-mixed-cells: the cell word +0xe4 lags the same
 * way, so the write runs before the tick's move). The others are double steps (the feet two steps in one tick): the byte
 * the formula at that step's midpoint (the addendum). Read tight, 2,945 of 2,945 mixed ticks.
 *
 * The logic tick is the 30 Hz game frame: the main loop `FUN_001e7040` (D:L47855-47878) ticks the game once a swap, 525 /
 * 15734 s (`@s2u/scene` `GAME_FRAME_DT`), and an actor once in it (D:L417863). The port steps its mover at 60 Hz
 * (`./mover` `TICK`), so a logic tick is two of its steps, at times three: the ones the mover's own frame rules already
 * count (`throttleFrameEnds`, by the command's number).
 * - THE PAGE'S OWN BODY: one write on the first step of each game frame, before its move, at the feet it starts from
 *   (`WalkMode.setLogicTick`, `Walker.startsGameFrame` -> `Play.followTicks`, wired before the walk's first step). A page
 *   frame with no step writes nothing; several in one end on the last one's. The picture's rate does not enter. In the air
 *   the port's height steps on the flight's own frames, counted from the take-off, and x and z on every step; the shade
 *   keeps the ground's count there, and on a ladder.
 * - ANOTHER PLAYER'S, A HOSTAGE'S AND A REPLAY'S: one write for EVERY game frame that began between the room tick the body
 *   was last drawn at and this one, in order, at the body's place on the tick BEFORE the frame's first -- the own body's
 *   rule: due on tick k + 1, sampled at k (`ViewFrames`; `NetClient.placeAt`, the replay's own: the snapshots in hand,
 *   whatever was drawn). The picture's rate does not enter. Inexact: a tick between
 *   two snapshots is on the straight line between them; a tick older than every snapshot in hand, or a source with no
 *   places, is on the straight line between the last two DRAWN places, which cuts a corner a snapshot made inside one drawn
 *   frame; a source that names no tick at all is counted on the frame's seconds.
 * - THE FIRST WRITE of a term -- a new body, other AI maps, a spawn (the original rebuilds the body there: research 328
 *   R328.1), a body shown again, a view that went back or jumped (`VIEW_GAP_TICKS_ADAPTATION`) -- is at the present place,
 *   with no cell and no byte of before: the own body's on its next step, before that step's move; a viewed one's on the
 *   frame it is drawn. What byte the original's rebuilt instance holds before its first tick is not itself read.
 */
export const BODY_SHADE_TICK_ORDER_READING = 'once a game frame, from the feet before its move';

/** A browser adaptation: a view that moved on by more room ticks than this in one drawn frame (a second) starts again. */
export const VIEW_GAP_TICKS_ADAPTATION = 60;

/** The game frames of a body drawn from a view (above), by the room's tick it is drawn at. */
export class ViewFrames {
  private at: number | null = null;
  private was = 0;
  private named = false;
  private start = 0;
  private readonly whole: [number, number, number] = [0, 0, 0];
  private readonly ends: number[] = [];

  /**
   * The ticks to sample at, in order: each one that ended a game frame (`./mover` `throttleFrameEnds`) and whose NEXT tick,
   * the new frame's first, came since the last call, up to `tick` (`Walker.startsGameFrame`'s rule: the write is due on
   * k + 1, before its move, at the place k left); none where the tick stands, nor one at or before the chain's first call,
   * whose own write was at that place. Null: no chain -- the first call, a tick that went back (a replay's seek), a gap.
   * With no tick named, `dt` is counted.
   */
  step(dt: number, tick: number | null | undefined): readonly number[] | null {
    const named = typeof tick === 'number' && Number.isFinite(tick);
    const was = this.named === named ? this.at : null;
    const now = named ? tick : (was ?? 0) + Math.max(0, dt) / TICK;
    this.at = now; this.named = named; this.was = was ?? now;
    if (was === null || now < was || now - was > VIEW_GAP_TICKS_ADAPTATION) { this.start = now; return null; }
    this.ends.length = 0;
    for (let k = Math.floor(was + 1e-6); k + 1 <= now + 1e-6; k++) if (k > this.start + 1e-6 && throttleFrameEnds(k)) this.ends.push(k);
    return this.ends;
  }

  /**
   * The place at tick `k` of the last `step` on the line of the drawn places: `from` at the last call's tick, `to` at this
   * one's; a `k` the last call had already passed (by less than a tick), the place `keep` held for it.
   */
  onLine(k: number, from: readonly number[], to: readonly number[]): [number, number, number] {
    if (k < this.was - 1e-6) return [this.whole[0], this.whole[1], this.whole[2]];
    const span = (this.at ?? 0) - this.was, f = span > 0 ? Math.min(1, Math.max(0, (k - this.was) / span)) : 1;
    return [from[0]! + (to[0]! - from[0]!) * f, from[1]! + (to[1]! - from[1]!) * f, from[2]! + (to[2]! - from[2]!) * f];
  }

  /** After a step's writes: the line's place at the last whole tick, which the next step may have to sample. */
  keep(from: readonly number[], to: readonly number[]): void {
    const k = Math.floor((this.at ?? 0) + 1e-6);
    if (k < this.was - 1e-6) return;
    const at = this.onLine(k, from, to);
    this.whole[0] = at[0]; this.whole[1] = at[1]; this.whole[2] = at[2];
  }

  /** The next call starts again. */
  reset(): void { this.at = null; }
}

/** Whether this tick writes the byte (`BODY_SHADE_CONTACT_READING`): every one -- dead, on a ladder, hanging. */
export function bodyShadeContact(_snap: Pick<MoverSnapshot, 'dead' | 'traversal'>): boolean {
  return true;
}
