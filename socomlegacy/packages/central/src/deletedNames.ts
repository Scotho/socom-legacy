/**
 * Lane NAMES (the batch of 2026-12-19; the owner's choice, said in the main controller's seat on 2026-12-19, the option
 * "Neutral label + hold the name": "At deletion, replace the name in match history and replay lists with a neutral label,
 * and block re-registering that name for a time. Recordings already made keep it unless rewritten."). Product track: a
 * service adaptation with no original -- the game has no web pages, no match history; nothing
 * here changes what the game does.
 *
 * The name of a deleted profile:
 * - **in central's match history** (`match_players.name`) becomes `DELETED_PLAYER_LABEL_ADAPTATION`, in the deletion's own
 *   transaction, and every later part a host sends for that account's seat is written with its label too
 *   (`MatchRowsTx.seatPlayer`); the match route marks the seat `deleted: true` and the match page draws it unlinked;
 * - **in the replay lists** central serves is relabelled by `relabelDeletedPlayers` -- only in a replay that NAMES the
 *   deleted account (its `accounts`, or the match it played): central's stored copy at the deletion (the replays of the
 *   matches the account played) and at every later intake, the hosts' rows and central's own sidecars as served. The
 *   host's sidecar file and the `.s2r` recording are not rewritten. A map room's replay names no account, so it is
 *   not relabelled (`DELETED_REPLAY_BY_ACCOUNT_ADAPTATION`);
 * - **is held** `DELETED_NAME_HOLD_MS_ADAPTATION` against any new account and any guest (`ServiceStore.nameHeld`).
 * A profile with a password is unlinked and keeps its account and name; a banned profile's removal is cancelled: neither
 * is relabelled nor held.
 */

/** An adaptation (the owner's "neutral label"): what a deleted player's seat is called -- letters and one space, all in the game's fonts. */
export const DELETED_PLAYER_LABEL_ADAPTATION = 'Deleted player' as const;

/**
 * An adaptation: two or more deleted players in ONE match stay apart -- the first deletion's seat is
 * `DELETED_PLAYER_LABEL_ADAPTATION`, the next `Deleted player 2`, then 3: the lowest label no other seat of that match
 * shows, in the order the deletions happen. Numbered within one match, never per account: a suffix that followed one
 * deleted account from match to match would be a pseudonym linking its whole history back together, which the deletion
 * ends. A replay's players are numbered the same way, in the order of the deletions (`relabelDeletedPlayers`).
 */
export const DELETED_PLAYER_NUMBERING_ADAPTATION = 'a second deleted player of one match "Deleted player 2", then 3: the lowest label free in that match, in the order of the deletions; never a per-account suffix' as const;

/**
 * An adaptation (the owner's "block re-registering that name for a time"; the number the lane's proposal, made his
 * ruling on 2026-12-19 in the main controller's seat, his option "90 days (proposed)"): 90 days from the deletion. The relabel takes the name off central's pages at once, but it lives on where the
 * deletion cannot reach -- recordings already made, Discord posts, a card an edge cached -- and the hold is what keeps
 * someone else from taking it and being taken for the deleted player there; 90 days covers a season of a community's
 * memory of a name without locking a common one away for good. Held: a new account (password or Discord) whose name is
 * the held one under the store's key (`nameKey`) or the lookalike fold (`nameLookalikeKey`, as a live name is guarded at
 * create), and a guest drawn under it. Not held: an existing account (there is no rename), any login.
 */
export const DELETED_NAME_HOLD_MS_ADAPTATION = 90 * 86_400_000;

/**
 * An adaptation: the label is never a NEW account's name -- one whose lookalike key (`nameLookalikeKey`) is the label's,
 * with or without a number after it (as the fold reads digits: 1 as i, 0 as o), is refused AccountAlreadyExists, always.
 * An existing account already called so keeps its name, and its seats stay linked (they are not `deleted`).
 */
export const DELETED_PLAYER_LABEL_RESERVED_ADAPTATION = 'a new account whose name folds to "Deleted player", with or without a number, is refused AccountAlreadyExists' as const;

/** The label of the `n`th deleted player of one match (`DELETED_PLAYER_NUMBERING_ADAPTATION`): n 1 the bare label. */
export function deletedPlayerLabel(n: number): string {
  return n <= 1 ? DELETED_PLAYER_LABEL_ADAPTATION : `${DELETED_PLAYER_LABEL_ADAPTATION} ${n}`;
}

/** Whether `name` is a label `deletedPlayerLabel` makes, exactly. */
export function isDeletedPlayerLabel(name: string): boolean {
  if (name === DELETED_PLAYER_LABEL_ADAPTATION) return true;
  const rest = name.startsWith(`${DELETED_PLAYER_LABEL_ADAPTATION} `) ? name.slice(DELETED_PLAYER_LABEL_ADAPTATION.length + 1) : '';
  return /^[1-9]\d{0,5}$/.test(rest) && Number(rest) >= 2;
}

/** The lowest label (`deletedPlayerLabel`) that is none of `taken`, compared as text. */
export function nextDeletedPlayerLabel(taken: ReadonlySet<string>): string {
  for (let n = 1; ; n++) {
    const label = deletedPlayerLabel(n);
    if (!taken.has(label)) return label;
  }
}

/**
 * `DELETED_PLAYER_LABEL_RESERVED_ADAPTATION`: whether a new name folds to the label, with or without a number. `fold` is
 * the lookalike key (`viewer/src/accountName.ts` `nameLookalikeKey`), handed in so this file reads no page module.
 */
export function looksLikeDeletedPlayerLabel(name: string, fold: (name: string) => string): boolean {
  const key = fold(name);
  const base = fold(DELETED_PLAYER_LABEL_ADAPTATION);
  if (key === base) return true;
  return key.startsWith(`${base} `) && /^[0-9io]+$/.test(key.slice(base.length + 1));
}

/**
 * An adaptation (the fresh review's finding 1): a replay's entries are relabelled only where the replay NAMES the deleted
 * account -- a host's row or central's sidecar by its `accounts` (the game's seats' account ids), central's stored copy
 * by the match the account played that the replay joined -- and then only an entry whose name is EXACTLY the account's
 * (as stored, or as the room cleans it, or its seat's name at that match). A replay's roster is names only, a bot's and a
 * guest's among them, so a name alone never decides: a bot or guest that shares a deleted name keeps it. A map room's
 * replay names no account (`accounts: []`): never relabelled.
 */
export const DELETED_REPLAY_BY_ACCOUNT_ADAPTATION = 'a replay entry relabelled only in a replay naming the deleted account (accounts, or its joined match), by the exact name; a map room\'s replay never' as const;

/**
 * An adaptation (the second reader's finding A on 1e6befe6f5): central's stored copy of a replay keeps no `accounts`, so
 * a GAME room's replay the deletion cannot attribute -- joined to no match (the host's match record lost, the join's
 * tolerance missed) -- is neither relabelled nor known to be the deleted account's. Central serves a row from its copy
 * where the hosted index does not hold it: mostly a host not seen since central started (whose replay cannot be fetched
 * then: its hello has not said `publicReplays`), and -- the delta reviewer's F2 -- briefly a host whose inventory is still
 * arriving, or for good a row a host past `HOSTED_REPLAYS_PER_HOST_ADAPTATION` dropped from memory (both still fetchable).
 * Such a row that still carries, exactly, a name of an account deleted after the replay started is WITHHELD from the
 * public listing and entry (`ServiceStore.storedReplayWithheld`) -- never served with the name, never relabelled on a
 * guess (a same-named bot); in the two fetchable cases the replay is then unlisted, and its match page names no entry,
 * though its fetch still works (privacy-safe). When the host's own report holds it, it is served from that, relabelled
 * by its `accounts`, and its re-sent copy is relabelled at intake. The deleted list is never pruned, so a withheld row
 * stays withheld after the 90-day hold. A map room's row is never withheld.
 */
export const DELETED_STORED_REPLAY_WITHHELD_ADAPTATION = 'a stored game-room replay central cannot attribute that still carries a deleted name (started before that deletion) is withheld from the public listing and entry; a map room\'s never' as const;

/** A deleted account as the replay rule reads it: its id, its name's exact forms, and when it was deleted. */
export interface DeletedName { readonly id: number; readonly names: readonly string[]; readonly at: number }

/**
 * The replay rule (`DELETED_REPLAY_BY_ACCOUNT_ADAPTATION`): in a replay whose `accounts` name a deleted account and which
 * started before that deletion (a start not known, `startedAt` null, counts as before: the safe side), each entry whose
 * name is exactly one of that account's `names` takes a label. The matched entries take labels in the order of the
 * deletions as `deleted` lists them (`DELETED_PLAYER_NUMBERING_ADAPTATION`), each the lowest no other entry of the replay
 * shows. Every field but `name` kept; the same array (unchanged) when nothing matches.
 */
export function relabelDeletedPlayers<P extends { name: string }>(
  players: readonly P[], startedAt: number | null, deleted: readonly DeletedName[], accounts: readonly number[],
): readonly P[] {
  if (deleted.length === 0 || players.length === 0 || accounts.length === 0) return players;
  const order = new Map<number, number>();                              // player index -> the deletion's place
  deleted.forEach((d, place) => {
    if (!accounts.includes(d.id) || (startedAt !== null && startedAt >= d.at)) return;
    players.forEach((p, i) => {
      if (!order.has(i) && d.names.includes(p.name)) order.set(i, place);
    });
  });
  if (order.size === 0) return players;
  const taken = new Set(players.filter((_, i) => !order.has(i)).map((p) => p.name));
  const out = players.slice();
  for (const [i] of [...order].sort((x, y) => x[1] - y[1] || x[0] - y[0])) {
    const label = nextDeletedPlayerLabel(taken);
    taken.add(label);
    out[i] = { ...players[i]!, name: label };
  }
  return out;
}
