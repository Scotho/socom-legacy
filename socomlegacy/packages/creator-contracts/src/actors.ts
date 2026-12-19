/**
 * Actors (FCW-07a), a browser adaptation with no original: the base every creator actor extends -- a layout's team
 * spawns, each by its stable authored id (an older record's NPC rows are the retired NPC object's, `retiredNpcCount`: none
 * is an actor). FCW-12b builds guard profiles and routes on it; the
 * concrete modes come later (FCW-13). Nothing here plays: the room reads the record's own rows.
 */
import type { CreatorLayoutRecord } from "./layout.js";

export type ActorKind = "spawn";

export interface ActorSpecBase {
  /** The row's stable authored id (`CreatorLayoutRecord.ids`). */
  readonly id: string;
  readonly kind: ActorKind;
  /** Game units, one decimal place, as the record's row. */
  readonly at: readonly [number, number, number];
  /** Whole degrees 0..359 about the vertical, as the record's row. */
  readonly yaw: number;
  /** FG-49's editor lock. */
  readonly locked: boolean;
}

/** A team spawn marker (`SpawnRow`). */
export interface SpawnActorSpec extends ActorSpecBase {
  readonly kind: "spawn";
  readonly team: "A" | "B";
}

export type ActorSpec = SpawnActorSpec;

/** The record's actors, its spawns in their rows' order. */
export function actorsOfRecord(r: CreatorLayoutRecord): ActorSpec[] {
  const spawns = r.spawns.map(([team, x, y, z, yaw, locked], i): SpawnActorSpec => ({
    id: r.ids.spawns[i]!, kind: "spawn", team, at: [x, y, z], yaw, locked: locked === true,
  }));
  return spawns;
}
