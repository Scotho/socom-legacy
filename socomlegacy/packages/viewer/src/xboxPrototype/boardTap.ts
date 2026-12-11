/**
 * XBOX-BOARD-TAP (a browser adaptation, this fork only; the original shows the scoreboard while SELECT is held, research
 * 87 section 12): Edge on Xbox takes a held View for its own Back (`../menuRoutes`), so a hold cannot keep the board up
 * there. A press shows it; let go within `BOARD_TAP_MS` it stays up until the next press; held longer it closes on the
 * release, as before. The START menu takes it down.
 */
export const BOARD_TAP_MS = 400;

export function boardTap() {
  let latched = false, closing = false, downAt = 0, shown = false;
  return {
    /** One frame: SELECT held now and last frame, the frame's clock in milliseconds, the START menu open. Returns whether the board shows. */
    step(held: boolean, was: boolean, now: number, menuUp: boolean): boolean {
      if (menuUp) { latched = false; closing = false; }
      else if (held && !was) { closing = latched; latched = false; downAt = now; }
      else if (!held && was) { if (!closing && now - downAt < BOARD_TAP_MS) latched = true; closing = false; }
      return shown = !menuUp && (latched || (held && !closing));
    },
    shown: () => shown,
  };
}
