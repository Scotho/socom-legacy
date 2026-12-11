import { BodyFlag } from './net/protocol';
import { HOSTAGE_ESCORT_PAIR_SKIP_PLACEHOLDER, stanceOfCode, type OtherBody } from './pushApart';

/**
 * The first hostage body id (the room's `HOSTAGE_ID_BASE`, match `src/extraction.ts`; `./net/protocol`'s escortee doc):
 * the room sends its hostages among the bodies; the page offers them as AI bodies (HOSTAGE-SOLID, research 426 s8).
 */
export const PAGE_HOSTAGE_ID_BASE = 240;

/** The page's own seat and the leader each hostage follows (`NetPage.hostages()`' `leader`), for the escort pair. */
export interface PageEscort { self: number; leaderOf: (id: number) => number | null | undefined }

/**
 * The page's other bodies for its own predicted body: the client's bodies at the view tick (`NetClient.bodies`, every
 * other body; the room's hostages among them, from `PAGE_HOSTAGE_ID_BASE`, as AI bodies -- HOSTAGE-SOLID), the living
 * ones, with their posture (`PUSH_APART_REMOTE_STANCE_PLACEHOLDER`). A hostage following the page's own seat is kept,
 * as the room keeps it in that seat's bodies: HOSTAGE-SOLID-r0004 measured them collide
 * (`HOSTAGE_ESCORT_PAIR_SKIP_PLACEHOLDER` false; `escort` is read only were it true).
 * They are the interpolated copies, behind the room's by the view delay: where the page's stop and the room's differ,
 * the room's correction of the page's own body shows it (research 426 s9). A hostage carries no `shove` here: the page
 * never moves her (`PUSH_APART_HOSTAGE_SHOVE_PLACEHOLDER` is the room's); its own body stops at her drawn copy while the
 * room shoves her and lets the seat on, so the player is held for the view delay and the snapshots after it, then
 * carried on by the room's correction as her new feet arrive -- a short stop-then-creep, kept as it is.
 */
export function bodiesOfStates(states: readonly { id: number; feet: readonly [number, number, number]; stance: number; flags: number }[] | null | undefined,
  aliveFlag: number = BodyFlag.Alive, escort?: PageEscort): OtherBody[] {
  const out: OtherBody[] = [];
  if (!states) return out;
  for (const b of states) {
    if ((b.flags & aliveFlag) === 0) continue;
    const hostage = b.id >= PAGE_HOSTAGE_ID_BASE;
    if (hostage && HOSTAGE_ESCORT_PAIR_SKIP_PLACEHOLDER && escort && escort.leaderOf(b.id) === escort.self) continue;
    out.push({ x: b.feet[0], y: b.feet[1], z: b.feet[2], stance: stanceOfCode(b.stance), ...(hostage ? { ai: true } : {}) });
  }
  return out;
}
