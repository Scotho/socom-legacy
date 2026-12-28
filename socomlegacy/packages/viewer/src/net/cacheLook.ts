import { kickingView, lookAllowance, lookScaleOf, type LookContext } from './lookGate';

/**
 * LATER 1578 (`../mover` `WEAPON_CACHE_LOOK_ADAPTATION`; the controller's ruling on C112's finding (5), 2026-12-16;
 * simulation track, guarded: movement and the room's authority): the pitch the weapon points' cache casts its target
 * along, one command's step -- the look law's pitch step (`./lookGate` `lookAllowance`: the command's own view's scale
 * and kick, the fastest honest stick's rate and the return's) from the cache's OWN last look `last` toward the pitch the
 * command states, then held to the stance's aim limits. No re-pitch branch (a view switch's re-pitch is not laid at
 * once), no slack bank, no state but `last`: the room's mover (`./moverSim` `MoverSim.prepare`) and the page's own tick
 * (`../walk` `WalkMode`) call it with the command as the wire carries it and the same walker state, so the two hold one
 * number whatever either look gate made of the command. A `last` of null -- a new mover, a placing, a hand-back
 * (`../mover` `Walker.startAfresh`) -- starts from the STATED pitch held to the limits, the one number both sides hold
 * there: never from either mover's gated pitch, which at a reconnect is each gate's own (the resume tells no pitch; the
 * blind reader's F1 on 5e8a20650d). An open look context (no kit records: an infinite pitch allowance) lays the stated
 * pitch at once. Degrees in, degrees out; pure.
 */
export function cacheLookStep(last: number | null, stated: number, buttons: number, ctx: LookContext, limits: readonly [number, number]): number {
  const held = (x: number): number => Math.min(limits[1], Math.max(limits[0], x));
  if (last === null) return held(stated);
  const a = lookAllowance(lookScaleOf(buttons, ctx), ctx, kickingView(buttons)).pitch;
  const d = stated - last;
  const next = !Number.isFinite(a) || Math.abs(d) <= a ? stated : last + Math.sign(d) * a;
  return held(next);
}
