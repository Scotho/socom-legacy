import type { Camera } from 'three';
import type { TeamTagBody, TeamTagsView } from '../../hudTags';
import type { Team } from '../../net/protocol';
import type { CameraChoiceStore } from './cameraChoice';

/**
 * The private build's replay extra (product track; a browser adaptation with no original -- SOCOM II plays no recording
 * back): a state a recording's watcher chooses -- a segmented control at the end of the viewer's bar, one cycling button
 * at the console's phone rule, and a key -- kept in this browser, under which the test room draws the extra's own tags
 * over the players of the state's sides in place of the teammates'.
 *
 * It lives in modules the public export leaves out (`../../private/`, `workflow/public-export.json`), reached through an
 * optional glob and never an import, as the talk cue's table is (MISSION OT.R146): a tree without them -- the public
 * edition -- has no extra, and the replay viewer, its keys list and the test room draw and do what they did. The extra's
 * states, words, key, storage and tags are the private modules'; this module holds only their shapes and the neutral
 * arithmetic over them (the next state, the sides named on a recording). The switch (this module) and the tags
 * (`./extraTags`) load apart, so the viewer's page, which needs only the switch, does not load the HUD's tag code.
 * `workflow/tests/test_public_export_private.py` holds the exclusion.
 */

/** One state of the extra, in its cycle's order: what the bar draws for it and which sides' tags it names. */
export interface ReplayExtraState {
  /** Its word: kept, handed to the framed world (`./worldHost` `ReplayWorldHost.extra`), opaque to the published code. */
  id: string;
  /** Its segment's text on the bar (the radio group's, `.cx-replay-seg__opt`). */
  text: string;
  /** The narrow cycle button's one-letter badge; '' for none (the off state). */
  badge: string;
  /** The neutral tone the bar's sheet colours it in (`../../console/replay-transport.css` `.cx-replay-seg`). */
  tone: 'ink' | 'accent' | 'section' | 'bad';
  /** The sides whose tags it names; none -- the extra off: no tags on the recording (`recordingTagsView`). */
  sides: readonly Team[];
}

export interface ReplayExtra {
  /** The control's name: the radio group's label, the cycle button's and their title's. */
  label: string;
  /** Optional short caption on the compact replay bar. */
  shortLabel?: string;
  /** Its icon: the inner markup of a 24-unit outline icon, as the console's (`../../console/icons`). */
  icon: string;
  /** Its key: the code the viewer takes (`KeyboardEvent.code`) and the cap the keys list and the title show. */
  code: string;
  cap: string;
  /** What the keys list says it does. */
  does: string;
  /** Its states in the key's cycle order; the first is the off state (no side named). */
  states: readonly ReplayExtraState[];
  /** Optional camera-dependent display state. Never persist a resolved choice in place of its mode. */
  resolve?(state: string, watched: Team | null): string;
  /** The state as this browser keeps it, including the extra's own default. */
  read(store?: CameraChoiceStore): string;
  keep(state: string, store?: CameraChoiceStore): void;
}

/** What the extra's tags read each frame: the bodies (`../../hudTags` `teamTagInput`'s), the camera drawn, the body it looks out of, the sides. */
export interface ReplayExtraTagInput {
  bodies: readonly TeamTagBody[];
  camera: Camera;
  /** The body whose eyes the camera looks through (the player's view's subject), never tagged; null for none. */
  hide: number | null;
  /** The sides whose players are named (`extraSides`); a body of another side is not. */
  sides: readonly Team[];
}

/** The extra's tags this frame, laid by the HUD as the teammates' are (`../../hud` `teamTagLayout`). */
export type ReplayExtraTags = (i: ReplayExtraTagInput) => TeamTagsView;

const found = import.meta.glob<{ REPLAY_EXTRA: ReplayExtra }>('../../private/replayExtra.ts', { eager: true });

/** The extra, or null in a tree without it (the public edition). */
export const REPLAY_EXTRA: ReplayExtra | null = Object.values(found)[0]?.REPLAY_EXTRA ?? null;

/** The client URL of a recording's page (`../../main` `netUrl`, RB-8): the only page the extra's tags are drawn on. */
export const REPLAY_EXTRA_NET_URL = 'replay:';

const NONE: readonly Team[] = Object.freeze([]);

/** The state after `id` in the extra's cycle, round to the first; a state it does not have counts as the first. */
export function nextExtraState(x: ReplayExtra, id: string): string {
  const n = x.states.length;
  if (n === 0) return id;
  const at = Math.max(0, x.states.findIndex((s) => s.id === id));
  return x.states[(at + 1) % n]!.id;
}

/**
 * The sides the extra's tags name this frame: `state`'s, on a recording's page only (`netUrl` `REPLAY_EXTRA_NET_URL`).
 * None in a live room, for a live spectator, on the loopback or with no client; none for a state the extra does not have;
 * none in a tree without the extra (the public edition). What the page then draws is `recordingTagsView`'s to say.
 */
export function extraSides(x: ReplayExtra | null, state: string | null | undefined, netUrl: string | null): readonly Team[] {
  if (x === null || netUrl !== REPLAY_EXTRA_NET_URL || state === null || state === undefined) return NONE;
  return x.states.find((s) => s.id === state)?.sides ?? NONE;
}

/**
 * NO REPLAY SETTING BLEEDS OUTSIDE REPLAYS (a browser adaptation; the owner, 2026-12-08, verbatim: "yes leave it alone"
 * and "i agree with the recommendation. no replay setting should bleed outside replays"): what a recording's over-head
 * tags are, read from the extra's state alone -- never from the card's TEAMMATE NAMES, which the extra neither reads nor
 * writes nor switches (the reticle and live play read it as the card set it, `../../hudState` `teammateNamesOn`).
 *   - `undefined`: not the extra's to say -- off a recording (`REPLAY_EXTRA_NET_URL`), or a tree without the extra or its
 *     tags (the public edition): the page draws the teammates' tags under TEAMMATE NAMES, as before.
 *   - `null`: a recording with the extra, its state naming no side (OFF, or none chosen): no tags at all.
 *   - a view: the state's sides' tags, marked `ownSwitch` (`../../hudTags` `TeamTagsView.ownSwitch`) so the HUD draws them
 *     without TEAMMATE NAMES' gate -- and without the page turning that option on.
 * `input` is read only when a view is made.
 */
export function recordingTagsView(
  x: ReplayExtra | null, tags: ReplayExtraTags | null, state: string | null | undefined, netUrl: string | null,
  input: () => Omit<ReplayExtraTagInput, 'sides'>,
): TeamTagsView | null | undefined {
  if (x === null || tags === null || netUrl !== REPLAY_EXTRA_NET_URL) return undefined;
  const sides = extraSides(x, state, netUrl);
  if (sides.length === 0) return null;
  return { ...tags({ ...input(), sides }), ownSwitch: true };
}
