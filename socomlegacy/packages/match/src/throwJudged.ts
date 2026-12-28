/**
 * THROW_JUDGED_BUDGET_ADAPTATION (research 256 §7; the room's own, no original: the original asks its own hand): how
 * many of a seat's hand throws the room judges -- the launch searched and its clearance cast (`Room.throwGrenade`) --
 * taken or refused. One comes back each time the throw's own rate would let the hand go again (`THROW_REPEAT_S` less a
 * tick, as `throwGrenade` counts it), counted in the seat's own commands (`Player.ran`): a line held and let go runs
 * them faster than the room's ticks, and the throws keep the pace they were made at. Three at once, for throws that are
 * refused: one taken already holds off the next by that rate, before this is asked. An honest page throws no faster than
 * that rate, after a refusal as after a throw.
 */
export const THROW_JUDGED_BUDGET_ADAPTATION = 3;

const seats = new WeakMap<object, { left: number; at: number }>();

/** `seat`'s budget full again (the honest sweeps', which throw many times on one tick). */
export function clearJudgedThrows(seat: object): void { seats.delete(seat); }

/** Whether `seat` has a judged throw left at its command count `ran`, and takes it; one comes back every `every` commands. */
export function takeJudgedThrow(seat: object, ran: number, every: number): boolean {
  const had = seats.get(seat) ?? { left: THROW_JUDGED_BUDGET_ADAPTATION, at: ran };
  const left = Math.min(THROW_JUDGED_BUDGET_ADAPTATION, had.left + Math.max(0, ran - had.at) / Math.max(1, every));
  const takes = left >= 1;
  seats.set(seat, { left: takes ? left - 1 : left, at: ran });
  return takes;
}
