import { createHash, createPublicKey, type KeyObject } from 'node:crypto';
import type { HostState } from './controlLink';
import { checkDeclaredPacks } from '../../creator-contracts/src/declared';   // CMV-5: a contracts leaf by relative path (as forgeLobby.ts's pieceMatrix)
import { parseHostAddress } from './hostAddresses';
import { BRIEFING_ROOMS } from './rooms';

/**
 * SA-5 (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R3, SA.R4, SA.R5, SA.R8, SA.R14, SA.R16, SA.R18,
 * SA.R21 (b)): central's **directory** of hosts.
 *
 * - **The validated list**: each host the owner validated -- `{ hostId, name, operator, region, publicKey, created,
 *   revoked? }` -- through an injected store (`memoryHostStore` for the tests; SQLite after SA-3). Central holds public
 *   keys only (the host's node key is generated on the host, `packages/host/src/keys.ts`); a revoke marks a record and
 *   closes the host's live link. The validated list is exactly the unrevoked records (SA.R5).
 * - **The live view**: each connected host's last report (`HostState`, over the control link, `controlLink.ts`) and
 *   when it was heard; from it, where a game may be placed (`eligible`, SA-6's order), what `/rooms`, `/maps` and
 *   `/health` answer after the split (SA.R3; wired later), the host-fed mirrors central's queries read (SA.R21 (b)),
 *   and **seat custody** (SA.R18): which host holds each account's seat.
 *
 * **Product track, an adaptation throughout** (OT.R27; the original had no community hosts). Nothing the game does
 * changes here.
 */

/**
 * The plan's number (SA-5's row): a host not heard for 20 s is dropped from placement and its link closed. An
 * adaptation: four of the host's reports (`HOST_REPORT_MS`, 5 s) missed.
 */
export const HOST_SILENCE_MS = 20_000;

/**
 * The regions a host is validated in -- the briefing rooms' (SA.R4; SA-17): each room of `rooms.ts`'s `BRIEFING_ROOMS`
 * (the disc table's eight regional rooms, research 342 §4) its region, its name lower-cased with its space a hyphen
 * (`US EAST` -> `us-east`, the plan's `--region us-east`), in the rooms' order. Derived, so a host is never validated in
 * a region no room of the eight names. Regions as rooms is our adaptation over a server-supplied list (SA.R4).
 * SA-54 ROOMS-LISTED: the eight, not the rooms `CENTRAL_BRIEFING_ROOMS` lists -- a host may be validated in a region
 * whose room is hidden (its record kept, hosts.json untouched when the setting changes); no game is created there, so
 * it takes no room's game (REGION-ONLY, OT.R147: `Placement.place` places a room's game on its region's hosts alone).
 */
export const HOST_REGIONS: readonly string[] = BRIEFING_ROOMS.map((r) => r.region);
export type HostRegion = string;

/** The node key's public text (as `packages/host/src/keys.ts`): this prefix and the key's 32 bytes, base64url. */
export const NODE_PUBLIC_PREFIX = 's2u-node-pub.';
/** The private text's prefix: refused wherever a public key is asked for, and never repeated. */
export const NODE_PRIVATE_PREFIX = 's2u-node-key.';

/**
 * SA-22 (HOST-CAP-BOUND; the mid-lane review's 2.1), an adaptation: central's maximum of games at once on a host whose
 * record names none -- placement ranks a host by `min(its claimed cap, central's maximum)`, so a host claiming 1024 (the
 * report's bound) takes no more of the fleet's games than this until the owner raises it (`host set-cap`). Eight: about
 * two cores by SA-0's measure (a game is 16-23% of a core), the smallest box a community host runs.
 */
export const HOST_CAP_DEFAULT_ADAPTATION = 8;
/** SA-22: the largest maximum central keeps for a host -- the bound it reads on a host's claimed cap (`readHostState`). 0 places nothing new. */
export const HOST_CAP_MAX_ADAPTATION = 1_024;

/** SA-22: a maximum `host add --cap` / `host set-cap` takes: a whole number 0..`HOST_CAP_MAX_ADAPTATION`. */
export const isHostCap = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0 && (n as number) <= HOST_CAP_MAX_ADAPTATION;

/**
 * LATER 465 (product track, an adaptation; the original had no host directory): the highest placement priority an
 * operator gives a host (`host add --priority`, `host set-priority`) -- a bound on the field, not a measure: a region holds
 * a handful of hosts, so a hundred steps is more than any order needs. A record without the field is 0, the lowest.
 */
export const HOST_PRIORITY_MAX_ADAPTATION = 100;

/** LATER 465: a priority `host add --priority` / `host set-priority` takes: a whole number 0..`HOST_PRIORITY_MAX_ADAPTATION`. */
export const isHostPriority = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0 && (n as number) <= HOST_PRIORITY_MAX_ADAPTATION;

/** A validated host, as the store holds it. `revoked` is the instant of the revoke, absent while valid. */
export interface HostRecord {
  hostId: string; name: string; operator: string; region: HostRegion; publicKey: string; created: number; revoked?: number;
  /**
   * SA-28 HOST-DRAIN: a revoke under way, begun at this time (`host revoke`, `revokeDraining`): the host is drained -- placed
   * nothing, its games' new joins refused, its running games let end -- and revoked once it reports no game left (SA-40: and
   * its results outbox empty, where it reports one), or at
   * `REVOKE_DRAIN_MAX_MS_ADAPTATION` (`sweep`) counted from central's first sight of it (its review 2). Kept in the list, so
 * a central started meanwhile goes on with it.
   */
  draining?: number;
  /**
   * SA-7f (CONTROL-PREAUTH-SHARE): the host's own addresses, normalised CIDRs (`host add --address`); its control link
   * connects on the known share from them (`controlRoute`). Absent: none listed, the shared caps as before.
   */
  addresses?: string[];
  /**
   * SA-22: central's maximum of games at once on this host (`host add --cap`, `host set-cap`); absent (a record written
   * before SA-22 among them), `HOST_CAP_DEFAULT_ADAPTATION`.
   */
  cap?: number;
  /**
   * LATER 465: the operator's placement priority within a region (`host add --priority`, `host set-priority`), a whole
   * number 0..`HOST_PRIORITY_MAX_ADAPTATION`, the higher placed first (`eligible`); absent (a record written before LATER 465
   * among them, left without the field), 0.
   */
  priority?: number;
  /**
   * CHT-2: `community` is unranked (casual only). Absent is trusted, including a record written before the field.
   * Set at `host add --tier`. The hello's claim must match; the record decides. CMV-1: never read directly -- the tier
   * a caller sees is `hostTierOf`'s, and since CMV-1 the reader (`hostStore.ts`) hands any string here (one it does not
   * know reads as `unknown`: untrusted, placed nothing). Never written as `modded` (`modded` below).
   */
  tier?: 'trusted' | 'community';
  /**
   * CMV-1 (the community-mods plan; the main controller's ruling 1 of 2026-11-13): a **modded** host -- untrusted, its
   * results and match records count nothing, mods to run on it in later rows. On file `tier: 'community'` beside it, so
   * an older central's reader (which throws on the whole file for a tier it does not know, `hostStore.ts` at v0.4.20)
   * reads a plain community host. `hostTierOf` reads it modded whatever `tier` says. Absent: not modded.
   */
  modded?: true;
  /**
   * CMV-1 (CMV.R10, the owner's "machine operators decision, default to no"): a modded host also takes pack-free Forge
   * lobbies (`eligibleArchives`). Read only beside `modded` (`packFreeOf`). Absent: no.
   */
  packFree?: true;
  /**
   * RELEASE-DRAIN (product track, an operator tool): the operator's clear of this host's update drain, the time it was
   * written (`host update-drain off`, `clearUpdateDrain`). It clears the drain of central's release whose switch is at or
   * before it, so it expires by itself at the next release; never undone by hand. Absent: no clear.
   */
  updateDrainOff?: number;
}

/**
 * RELEASE-DRAIN (Scotho's words, seat 99, 2026-11-09: no new game on a host about to update, "until the update goes out";
 * product track, an adaptation of our own servers' placement -- nothing the game does changes): the longest central
 * holds a host in its **update drain** -- live at the release before central's inside SA-49's grace, an update pending
 * (OBF-4 closes its games at each match's end), so placed no new game and no new forge lobby -- counted from central's
 * first sight of it lagging. Past it, a host whose update failed is grace-placeable again, as before the drain. Sixty
 * minutes: the scope's proposal (product taste, OT.R53), about four of a host's 15-minute update ticks with a build; the
 * hosts' own build times are in their operators' update logs, not in this repository. Central's environment sets it
 * (`UPDATE_DRAIN_MAX_MINUTES`, `splitEnv.ts`).
 */
export const UPDATE_DRAIN_MAX_MS_ADAPTATION = 60 * 60_000;

/**
 * SA-28 HOST-DRAIN, an adaptation: the most a revoke waits for its host's games to end before it closes the link anyway
 * (the games still running end as their host gone). The match server's own drain bound (`DRAIN_MAX_MS_PLACEHOLDER`,
 * `match/src/server.ts`: the original's longest round and a minute, 21 min) and a minute for the games' closes to be
 * reported: 22 minutes. `hostDrain.test.ts` holds it above the match server's.
 */
export const REVOKE_DRAIN_MAX_MS_ADAPTATION = 22 * 60_000;

/**
 * CMV-1: the tiers central knows. `modded` is never a value on file (`HostRecord.modded`); `unknown` is what
 * `hostTierOf` answers for a record it cannot read as one of the three -- untrusted, placed nothing, its hello refused.
 */
export type HostTier = 'trusted' | 'community' | 'modded';
export type HostTierRead = HostTier | 'unknown';

/**
 * CMV-1 (the main controller's ruling 2 of 2026-11-13; CMV.R3): **the one derivation of a host's tier**, failing closed.
 * `modded: true` is modded whatever `tier` says (a hand edit that left `tier` absent or `trusted` never reads as trusted);
 * `modded` holding anything else is `unknown`; else `tier` absent or `trusted` is trusted (CHT-2's default, a record
 * written before the field among them), `community` is community, and any other value (the literal `modded` among them:
 * it is no value on file) is `unknown`. Every site that decides by tier asks this, as "is trusted" -- never "is
 * community". No record at all: trusted, as `tierOf` answered before CMV-1 (no host is live without its record).
 */
export function hostTierOf(r: HostRecord | null | undefined): HostTierRead {
  if (!r) return 'trusted';
  const o = r as unknown as { tier?: unknown; modded?: unknown };
  if (o.modded === true) return 'modded';
  if (o.modded !== undefined) return 'unknown';
  if (o.tier === undefined || o.tier === 'trusted') return 'trusted';
  if (o.tier === 'community') return 'community';
  return 'unknown';
}

/** CMV-1 (CMV.R10): whether a host takes pack-free Forge lobbies as a modded host -- modded and `packFree: true` alone. */
export function packFreeOf(r: HostRecord | null | undefined): boolean {
  return hostTierOf(r) === 'modded' && (r as unknown as { packFree?: unknown }).packFree === true;
}

/**
 * CMV-1 (the main controller's ruling 1 of 2026-11-13): a tier as the file holds it -- trusted, no field (CHT-2's absent
 * default, as `host add` has always written it); community, `tier: 'community'`; modded, `tier: 'community'` +
 * `modded: true` (+ `packFree: true` when set). The literal `modded` is never written as a tier: an older central's reader
 * throws on the whole `hosts.json` for it.
 */
function tierFields(tier: HostTier, packFree: boolean): Pick<HostRecord, 'tier' | 'modded' | 'packFree'> {
  if (tier === 'modded') return { tier: 'community', modded: true, ...(packFree ? { packFree: true as const } : {}) };
  return tier === 'community' ? { tier: 'community' } : {};
}

const isHostTier = (t: unknown): t is HostTier => t === 'trusted' || t === 'community' || t === 'modded';

/** The store, injected: every record, and a record written whole (a new one or a revoke). */
export interface HostStore {
  all(): HostRecord[];
  put(record: HostRecord): void;
  /**
   * SA-32 (the release review's M14): one host's record written, made by `apply` from the store's own current one (null:
   * none) -- the file's, re-read under its lock, never the caller's copy -- and answered as written. A refusal thrown by
   * `apply` writes nothing. Absent: `put` of the record made from the directory's copy.
   */
  update?(hostId: string, apply: (current: HostRecord | null) => HostRecord): HostRecord;
  /** SA-32 (B1): every record re-read from where the store keeps them (a file the CLI writes); throws when it cannot be read. */
  reload?(): HostRecord[];
  /** SA-32 (B1): `onChange` called when the store's file changes, polled every `intervalMs` (`hostStore.ts`). */
  watch?(onChange: () => void, intervalMs?: number): { close(): void };
}

/** A store in memory, for the tests and a dev central with no disk. */
export function memoryHostStore(initial: readonly HostRecord[] = []): HostStore {
  const rows = new Map<string, HostRecord>(initial.map((r) => [r.hostId, { ...r }]));
  return {
    all: () => [...rows.values()].map((r) => ({ ...r })),
    put: (r) => { rows.set(r.hostId, { ...r }); },
    update: (hostId, apply) => {                                      // SA-32: as the file's, from the store's own record
      const record = { ...apply(rows.has(hostId) ? { ...rows.get(hostId)! } : null), hostId };
      rows.set(hostId, { ...record });
      return { ...record };
    },
  };
}

/** A refusal of the directory's (the CLI prints its message): it never repeats a key's bytes. */
export class DirectoryRefusal extends Error {
  override readonly name = 'DirectoryRefusal';
}

/**
 * SA-6 (SA.R18; the seat's ruling of 2026-10-18, question 7): how long a host's seat holds outlive its link -- a drop, a
 * silence, a newer link -- before they are released. A blip of the link (the host's reconnect is about a second,
 * `HOST_RECONNECT_BASE_MS`) must not let a second login take over a seated session, nor seat the account on another host;
 * a revoke and a host's `bye` release at once. The same figure ends a gone host's placed games (`placement.ts`). An
 * adaptation: the host's silence bound (`HOST_SILENCE_MS`).
 */
export const HOST_GONE_GRACE_MS = HOST_SILENCE_MS;
/**
 * HS-035 (an adaptation): a one-second timer of central that comes more than this late is central's own pause (a stall, a
 * suspended machine), not its hosts' silence (`Directory.pauseSeen`). One report's interval (`HOST_REPORT_MS`): a shorter one
 * leaves the 20 s silence its margin.
 */
export const CENTRAL_PAUSE_MIN_MS_ADAPTATION = 5_000;
/**
 * HS-035: the most a host is given for central's pauses while not a word of it is heard -- as long as a host itself waits
 * for central before it stops (`host/src/supervisor.ts` `HOST_LINK_LOST_EXIT_MS_ADAPTATION`). So a host that is really gone
 * keeps its games at most this and the usual 40 s (`HOST_SILENCE_MS` + `HOST_GONE_GRACE_MS`) after the last word central
 * read of it: 160 s, on a clock that does not step back (after central's restart, its restart's wait and this). The hosts'
 * links are not kept: a host hangs up by its own ping 10 to 15 s into the pause (`host/src/link.ts`) and comes back after
 * it, its waits between tries growing to 30 s -- in time usually, to a pause of about 80 to 90 s (reckoned, not measured).
 */
export const CENTRAL_PAUSE_CREDIT_MAX_MS_ADAPTATION = 120_000;
/** HS-035: both timers' interval (`CONTROL_TICK_MS`, `central.ts`). */
const PAUSE_TIMER_MS = 1_000;

/**
 * The live link of a host, as the directory sees it: it may close it (a revoke, a newer link) and, SA-6, send it one of
 * central's messages (`send`, the link's JSON body without its version; absent on a link that only closes).
 */
export interface LiveLink { close(code: number, reason: string): void; send?(body: Record<string, unknown>): void }

/** A seat a host holds (SA.R18): an account in a game (its id) or in a standing room (its key, `MP2/classic`). */
export interface SeatHold { account: number; game: number | string; guest?: boolean }
/**
 * Who holds an account's seat. `forge` (LATER 302): a placed forge lobby's seat, held from its host's reports
 * (`syncForge`), not a `seatHeld` -- central's own mark, never on the wire nor in a `CustodyEvent`.
 */
export interface Holder { hostId: string; game: number | string; guest: boolean; forge?: true }
/** A change of custody, for the wiring that counts holds as a session's sockets (SA.R18; `AccountService` after SA-3). */
export interface CustodyEvent { kind: 'held' | 'released'; account: number; hostId: string; game: number | string; guest: boolean }

/** A host a game may be placed on, ranked (`eligible`). */
export interface EligibleHost { hostId: string; name: string; region: HostRegion; free: number }

/**
 * FF-3 (`docs/plans/2026-10-27-ff-respawn-247-lobby.md`, FF.R6; **product track, an adaptation** -- the original had no
 * host directory): what narrows `Directory.eligible`'s list, each absent by default (the list as before). `hostId`: that
 * host alone (an FF lobby's pin). `regionOnly`: the requested region's hosts alone, never SA-6's "then any" (an FF
 * lobby's fallback, US CENTRAL only; REGION-ONLY, OT.R147: every game of a region, `Placement.place`). `currentRelease`:
 * a host at central's own release only, never one in SA-49's grace (FF.R6: a host in its grace has an update pending,
 * FF.R10). LATER 531 (product track, an adaptation): `needsNav` -- a host that reports `HostState.navMaps` only where it
 * names the stem (its bot navigation graph held, finished: an FF lobby's, which `RoomBots.for` refuses on a host still
 * building); a host that reports none (the release before) as before.
 * LATER 545 (product track, an adaptation; the dispatcher's ruling 2026-10-27): `preferNav` -- the list ordered, never
 * narrowed, for a game that may ask for CPUs (`placement.ts` `mayAskCpus`): region first, then the nav preference within
 * the region (the dispatcher's second ruling) -- `rankEligible`'s region tiers unchanged (the requested region's hosts,
 * then SA-6's "then any"), and within each tier the hosts whose `navMaps` names the stem first, then those that report
 * none (older ones: whether they hold it is unknown, never known not to), then those still building (known not to hold
 * it yet), the tier's existing order (priority, free, name) kept within each group.
 */
export interface EligibleOnly {
  hostId?: string; regionOnly?: boolean; currentRelease?: boolean; needsNav?: boolean; preferNav?: boolean;
}

/**
 * SA-46b HOST-VISIBILITY (OPS-3; product track, an adaptation): a host's state as `hostViews` reads it, in precedence --
 * the first that holds names it. `update`, `cap`, `full`, `grace` and `placeable` are the hosts `hostsHealth` counts
 * placeable (`isPlaceable`: their running games take joins). RELEASE-DRAIN: `update` -- in its update drain, placed no new game.
 */
export const HOST_VIEW_STATES = ['down', 'silent', 'drain', 'release', 'digest', 'update', 'cap', 'full', 'grace', 'placeable'] as const;
export type HostViewState = typeof HOST_VIEW_STATES[number];
/** SA-46b: one unrevoked host at a time (`hostViews`); `live` null for a host with no live link (`down`). In process only. */
export interface HostView {
  hostId: string; name: string; region: HostRegion; state: HostViewState;
  /** LATER 465: the record's placement priority (0 when none), so a view ranks as `eligible` does (LATER 455's `roomPingDoor`). */
  priority?: number;
  /**
   * CHT-3 (#668's review 3): `community` on a community record's view, absent on a trusted one -- the ping door skips it.
   * CMV-1: the derived tier (`hostTierOf`) on every view that is not trusted -- `community`, `modded` or `unknown`.
   */
  tier?: Exclude<HostTierRead, 'trusted'>;
  live: { version: string; games: number; free: number; capClaimed: number; capAllowed: number; digestsDiffer: number; heardAgeMs: number; outbox: number | null } | null;
}

export interface DirectoryOptions {
  log?: (line: Record<string, unknown>) => void;
  onCustody?: (event: CustodyEvent) => void;
  /** The clock, for a drop's grace when the caller names no time (`detach`); `Date.now` by default. */
  now?: () => number;
  /** SA-6: each report taken from a host's current link, after it is the live view's (placement's mirrors of status). */
  onReport?: (hostId: string, state: HostState) => void;
  /**
   * SA-6 (SA.R18): whether central's own process seats the account -- a local game's seat or a maps' room's (the bridge's,
   * HARD-SEAT). A host's hold of such an account is refused `held elsewhere`, as a hold on another host is.
   */
  localHeld?: (account: number) => boolean;
  /**
   * SA-6 (the review's F2): whether a host may hold `account`'s seat in the game `game` -- the game placed on that host and
   * the account a member of it now (central's own record: `placement.ts`). A hold of a game's seat it does not admit is
   * refused `not seated there`, and a hold the host had of it is released, so a host holds no account central did not seat
   * there: no -966 on its joins, no -997 on its logins, no idle bound lifted. A standing room's seat (a string key, SA.R14)
   * is not asked. Absent (SA-5's directory alone): every game's hold admitted, as before.
   */
  admits?: (hostId: string, game: number, account: number) => boolean;
  /**
   * SA-6d (the re-review's 1): whether a host may hold `account`'s seat in its standing room `room` (SA.R14), asked only
   * once the room is one the host's last report lists and its key is not a game id. Absent (SA-5's directory alone): every
   * such hold admitted. Central's split wires the narrowest safe rule until standing rooms' seats are issued (SA.R14's row):
   * none admitted -- central issues no ticket or token for a host's standing room today.
   */
  admitsRoom?: (hostId: string, room: string, account: number) => boolean;
  /**
   * LATER 302 (product track, an adaptation; SA.R18): whether a host's report of the placed forge lobby `game` may hold
   * `account`'s seat -- the lobby placed on that host, and the account one central admitted to it and has not barred
   * (`Placement.forgeAdmits`). A forge lobby's process sends no `seatHeld`; its seats come in every report
   * (`ReportedGame.forge.seats`), and `syncForge` holds them, so its seats' sessions live as a placed game's do. Absent
   * (SA-5's directory alone): no forge seat held.
   */
  admitsForge?: (hostId: string, game: number, account: number) => boolean;
  /**
   * SA-6d (the re-review's 3): the host a game is placed on, or null. With it, a game's mirrors read that host's report
   * only (`reportedGame`); another host's report of it is ignored. Absent (SA-5's directory alone): the first live host
   * that reports the game, as before.
   */
  placedOn?: (game: number) => string | null;
  /** SA-6e: a host left the live view (a drop, a bye, a revoke; or a revoke in its grace): what is kept of it may go. */
  onDrop?: (hostId: string) => void;
  /** SA-9's review F2: a host revoked (its record marked; `revoke`): what central keeps of it -- its replays' rows -- let go. */
  onRevoked?: (hostId: string) => void;
  /**
   * SA-14 P1 (SA.R8, SA.R16): central's release and the `RUN/` digests it expects. With them, a live host is **placeable**
   * only at that release with every expected digest equal (`atRelease`): `/rooms`, `/maps` and the served offer read the
   * placeable hosts alone, `/health` counts them, and a running game on a host that is not takes no newcomer (the
   * bridge's join). Absent (SA-5's directory alone): every live host is placeable, as before.
   */
  release?: string;
  expected?: Readonly<Record<string, string>>;
  /**
   * SA-49 RELEASE-GRACE (SA.R8 as amended): the release immediately before central's and when its grace ends
   * (`releaseGrace`), with `release`: a host at it is placeable until then, its digests checked as any host's. Absent:
   * central's release alone, as before.
   */
  grace?: ReleaseGrace;
  /**
   * RELEASE-DRAIN: the update drain's time limit (`UPDATE_DRAIN_MAX_MS_ADAPTATION` by central's environment): with it, a
   * host in `grace`'s release is placed no new game for this long from central's first sight of it lagging (`isUpdateDraining`).
   * Absent or 0 (SA-5's directory alone; `UPDATE_DRAIN_MAX_MINUTES=0`): no drain, the grace placeable as before.
   */
  updateDrainMaxMs?: number;
  /**
   * LATER 1921 (CENTRAL-DRAIN-ENDS-GAMES; an adaptation of our match service, no original): whether central's own SIGTERM
   * drain is under way (`main.ts`: the match server's `draining`, via `bridge.ts`) -- not a host's revoke drain (a
   * record's `draining`, SA-28). While it is, `sweep` releases no gone host's holds. Absent: never draining.
   */
  centralDraining?: () => boolean;
}

/**
 * SA-49 RELEASE-GRACE (SA.R8 as amended 2026-10-19; the release review's OPS-13 (d)), an adaptation: how long, from
 * central's switch to its release, a host at the release before it stays placeable -- a day, so an operator pulls the
 * new image at his own time (FIREHUGE pulls on his machine, OPS-13) without emptying the fleet.
 */
export const RELEASE_GRACE_MS_ADAPTATION = 24 * 60 * 60_000;

/**
 * SA-49: every wire a placed game crosses, by its version -- the control link's `CONTROL_PROTOCOL_VERSION`, the page's
 * `PROTOCOL_VERSION`, and the game, room and forge token versions (`match/src/ticket.ts`). Two releases that differ in
 * any of them differ in a wire: a bump, no grace (SA.R8 as amended).
 */
export interface ReleaseWires { control: number; page: number; game: number; room: number; forge: number }

/** SA-49: the release grace -- the release before central's, placeable until `until`. */
export interface ReleaseGrace { release: string; until: number }

/**
 * SA-49: the grace central gives the release before its own, from its release notes (`splitEnv.ts`: release.env's
 * `previous_*`, never a host's word) -- that release, until `switchedAt` and `RELEASE_GRACE_MS_ADAPTATION`, when it shares
 * every one of central's `wires`. Null: none named, central's own release named, or a wire changed (a bump: the old hosts
 * drain first, SA-14's order).
 */
export function releaseGrace(release: string, previous: { release: string; wires: ReleaseWires } | null, switchedAt: number, wires: ReleaseWires): ReleaseGrace | null {
  if (!previous || previous.release === release) return null;
  const keys: (keyof ReleaseWires)[] = ['control', 'page', 'game', 'room', 'forge'];
  if (!keys.every((k) => previous.wires[k] === wires[k])) return null;
  return { release: previous.release, until: switchedAt + RELEASE_GRACE_MS_ADAPTATION };
}

/**
 * SA-14 P1: whether a host's state is at central's release with every expected digest equal (SA.R8, SA.R16; a file the
 * table does not name is not looked at) -- the one rule `eligible`, the listings and the join's gate read.
 */
export function atRelease(s: HostState, release: string, expected: Readonly<Record<string, string>>): boolean {
  if (s.version !== release) return false;
  return Object.entries(expected).every(([file, hash]) => Object.prototype.hasOwnProperty.call(s.digests, file) && s.digests[file] === hash);
}

/** The close a revoke sends (as `controlLink.ts`'s `CONTROL_CLOSE.revoked`). */
const REVOKED_CLOSE = { code: 4003, reason: 'revoked' } as const;
/** The close an older link gets when a newer one for the same host is welcomed (`CONTROL_CLOSE.replaced`). */
const REPLACED_CLOSE = { code: 4007, reason: 'replaced' } as const;
/** CMV-1: the close a host's live link gets when its tier changes (`CONTROL_CLOSE.tier`, the hello's own for a mismatch). */
const TIER_CLOSE = { code: 4012, reason: 'tier' } as const;

/**
 * A host's name (SA-6f): one DNS label, as its door is `wss://<name lower-cased>.play.socom2legacy.com/g/<id>`
 * (`placement.ts` `DOOR_ZONE`, H251) and a public certificate authority issues none for a name with `_` -- 1-32 letters,
 * digits and hyphens, starting and ending with a letter or digit. An adaptation (the original had no community hosts).
 */
export const HOST_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,30}[A-Za-z0-9])?$/;
const B64URL_32 = /^[A-Za-z0-9_-]{43}$/;

/** RFC 7638's thumbprint of an Ed25519 public key (`x`), as the host derives its id (`keys.ts` `hostIdOf`). */
function thumbprint(x: string): string {
  return createHash('sha256').update(JSON.stringify({ crv: 'Ed25519', kty: 'OKP', x })).digest('base64url');
}

/**
 * Reads a node public key's text: answers it, its key object and the host's id; refuses anything else -- a private key
 * by its prefix above all -- with a message that repeats none of it.
 */
export function parsePublicKey(text: unknown): { text: string; key: KeyObject; hostId: string } {
  if (typeof text !== 'string') throw new DirectoryRefusal('the key is not a node public key');
  const t = text.trim();
  if (t.startsWith(NODE_PRIVATE_PREFIX)) {
    throw new DirectoryRefusal(`that is a private node key: give the public one (${NODE_PUBLIC_PREFIX}...); the private key stays on the host`);
  }
  const x = t.slice(NODE_PUBLIC_PREFIX.length);
  if (!t.startsWith(NODE_PUBLIC_PREFIX) || !B64URL_32.test(x)) {
    throw new DirectoryRefusal(`the key is not a node public key (${NODE_PUBLIC_PREFIX} and 43 base64url characters)`);
  }
  let key: KeyObject;
  try {
    key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' });
  } catch {
    throw new DirectoryRefusal('the key is not an Ed25519 public key');
  }
  return { text: t, key, hostId: thumbprint(x) };
}

export const isRegion = (r: unknown): r is HostRegion => typeof r === 'string' && (HOST_REGIONS as readonly string[]).includes(r);

interface Live { link: LiveLink; state: HostState; heardAt: number; connectedAt: number }

/** `/rooms`' body (SA.R3) from the live hosts' states: each standing room in today's shape (`server.ts` `roomsBody`). */
export function roomsBody(states: Iterable<HostState>): string {
  // Today's `/rooms` lists the server's map rooms (`server.ts` L1272 over `this.rooms`, filled at L735), never a game's
  // room (`addRoom`'s `gameRooms`, L823), and the page sums its entries' players (`console/adapters/rooms.ts` L255): a
  // game is the lobby's list, so the standing rooms alone keep that answer.
  const out: { map: string; rules: string; players: number; spectators: number; round: number }[] = [];
  for (const s of states) for (const r of s.standing) out.push({ map: r.map.toUpperCase(), rules: r.rules, players: r.players, spectators: r.spectators, round: r.round });
  return JSON.stringify(out);
}

/** `/maps`' body (SA.R3, SA.R16): the union of the stems the live hosts serve, by number (`server.ts` `playedMaps` with no table). */
export function mapsBody(states: Iterable<HostState>): string {
  const stems = new Set<string>();
  for (const s of states) for (const stem of s.stems) stems.add(stem.toUpperCase());
  const num = (s: string): number => { const m = /(\d+)$/.exec(s); return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER; };
  return JSON.stringify({ maps: [...stems].sort((a, b) => num(a) - num(b) || (a < b ? -1 : a > b ? 1 : 0)) });
}

/**
 * SA-7f, LATER 439: a host's listed addresses as `host add --address` and `host set-address` take them -- each read by
 * `parseHostAddress` (its width and private-range checks; a private range only with `allowPrivate`), normalised to a
 * CIDR and de-duplicated in order; a bad one refused by its position (`--address entry <n>`, from 1) and the parser's
 * reason, never its text (the ad6e4de827 review's close: no address in a refusal, even the operator's own).
 */
function hostAddressList(input: readonly string[], allowPrivate: boolean): string[] {
  const addresses: string[] = [];
  for (const [i, a] of input.entries()) {
    let cidr: string;
    try { cidr = parseHostAddress(a, { allowPrivate }); } catch (e) { throw new DirectoryRefusal(`--address entry ${i + 1}: ${(e as Error).message}`); }
    if (!addresses.includes(cidr)) addresses.push(cidr);
  }
  return addresses;
}

export class Directory {
  private readonly records = new Map<string, HostRecord>();
  private readonly keys = new Map<string, KeyObject>();
  private readonly live = new Map<string, Live>();
  private readonly holds = new Map<number, Holder>();
  /** SA-6: each host whose link went with holds kept (`HOST_GONE_GRACE_MS`), and when. */
  private readonly gone = new Map<string, number>();
  /** LATER 3458: the hosts `seedGone` counted gone at central's start and the time each was given, until central listens (`listening`). */
  private readonly seeded = new Map<string, number>();
  /** HS-035: when a timer of central last ran, and what each host was given for its pauses since it was last heard. */
  private timerAt: number | null = null;
  private readonly pauseGiven = new Map<string, number>();
  /** SA-6: the holds of a host that came back, kept until its first report unless it holds them again before it. */
  private readonly unconfirmed = new Map<string, Set<number>>();
  /**
   * SA-28's review 2: when this central first applied each host's drain -- its first sweep after loading the list, the
   * host's welcome, or `revokeDraining` -- so the bound runs from central's sight, never from the CLI's time (a revoke
   * written while central was down for longer still drains). In memory: a restart starts it again.
   */
  private readonly drainSeen = new Map<string, number>();
  /** LATER 302: each host's forge seats skipped as held elsewhere at its last sync (`account:game`), so each is logged once. */
  private readonly forgeSkipped = new Map<string, Set<string>>();
  /**
   * RELEASE-DRAIN: when this central first saw each host lagging its release (at the release before it, in the grace),
   * floored at central's switch -- the update drain's limit runs from here. In memory, as `drainSeen`: a restart starts it
   * again, so a restart only lengthens the limit, never drops the drain. Kept through a drop (a flapping host keeps it).
   */
  private readonly lagSeen = new Map<string, number>();
  /** RELEASE-DRAIN: the hosts whose drain's start was logged, so its end is logged once (`sweep`). */
  private readonly updateDrainLogged = new Set<string>();

  constructor(private readonly store: HostStore, private readonly opts: DirectoryOptions = {}) {
    for (const r of store.all()) this.records.set(r.hostId, { ...r });
  }

  // ---- the validated list ----

  /** Validates a host. Refuses a bad name, operator, region or key, a key already listed (even revoked), and a name an unrevoked host holds. */
  add(input: { name: string; operator: string; region: string; publicKey: string; addresses?: readonly string[]; allowPrivate?: boolean; cap?: number; priority?: number; tier?: HostTier; packFree?: boolean }, now: number): HostRecord {
    if (typeof input.name !== 'string' || !HOST_NAME.test(input.name)) {
      throw new DirectoryRefusal('the name is 1-32 letters, digits or -, starting and ending with a letter or digit (no _: it is its door\'s hostname)');
    }
    if (typeof input.operator !== 'string' || input.operator.trim().length === 0 || input.operator.length > 64 || /[\u0000-\u001f\u007f]/.test(input.operator)
      // CMV-6's follow-up: an operator is shown to players; no bidirectional control (U+202A-202E, U+2066-2069) in it
      || /[\u202a-\u202e\u2066-\u2069]/.test(input.operator)) {
      throw new DirectoryRefusal('the operator is 1-64 printable characters');
    }
    if (!isRegion(input.region)) throw new DirectoryRefusal(`the region is one of ${HOST_REGIONS.join(', ')}`);
    if (input.cap !== undefined && !isHostCap(input.cap)) throw new DirectoryRefusal(`the cap is a whole number 0-${HOST_CAP_MAX_ADAPTATION}`);
    if (input.priority !== undefined && !isHostPriority(input.priority)) throw new DirectoryRefusal(`the priority is a whole number 0-${HOST_PRIORITY_MAX_ADAPTATION}`);   // LATER 465
    if (input.tier !== undefined && !isHostTier(input.tier)) throw new DirectoryRefusal('the tier is trusted, community or modded');   // CMV-1: or modded
    if (input.packFree === true && input.tier !== 'modded') throw new DirectoryRefusal('--pack-free goes with modded');            // CMV-1 (CMV.R10)
    const { text, key, hostId } = parsePublicKey(input.publicKey);
    if (this.records.has(hostId)) throw new DirectoryRefusal(`that key is already listed (host ${this.records.get(hostId)!.name}); a revoked key is not re-added`);
    const taken = [...this.records.values()].find((r) => r.revoked === undefined && r.name.toLowerCase() === input.name.toLowerCase());
    if (taken) throw new DirectoryRefusal(`the name ${taken.name} is held by a validated host: revoke it first`);
    // SA-7f: the host's own addresses (`host add --address`), normalised and de-duplicated; none given, no field
    const addresses = hostAddressList(input.addresses ?? [], input.allowPrivate === true);
    const made: HostRecord = {
      hostId, name: input.name, operator: input.operator.trim(), region: input.region, publicKey: text, created: now,
      ...(addresses.length > 0 ? { addresses } : {}),
      ...(input.cap !== undefined ? { cap: input.cap } : {}),                // SA-22: central's maximum, when given
      ...(input.priority !== undefined ? { priority: input.priority } : {}),  // LATER 465: the placement priority, when given
      ...tierFields(input.tier ?? 'trusted', input.packFree === true),     // CHT-2: trusted is the absent default; CMV-1: modded as community + modded
    };
    // SA-32 (M14): written under the store's lock -- a key another writer listed meanwhile refused there too
    const record = this.write(hostId, (cur) => {
      if (cur) throw new DirectoryRefusal(`that key is already listed (host ${cur.name}); a revoked key is not re-added`);
      return made;
    });
    this.records.set(hostId, record);
    this.keys.set(hostId, key);
    this.log({ level: 'info', msg: 'host added', hostId, name: record.name, region: record.region, operator: record.operator });
    return { ...record };
  }

  /**
   * SA-22: central's maximum of games at once on a host (by its id or name), 0..`HOST_CAP_MAX_ADAPTATION`, kept in its
   * record. It bounds new placements only: a game already running there is never refused for it (SA-21's confirmation
   * at the hello reads no cap).
   */
  setCap(target: string, cap: number, now: number): HostRecord {
    const r = this.find(target);
    if (!r) throw new DirectoryRefusal(`no host ${target}`);
    if (!isHostCap(cap)) throw new DirectoryRefusal(`the cap is a whole number 0-${HOST_CAP_MAX_ADAPTATION}`);
    const record = this.write(r.hostId, (cur) => ({ ...(cur ?? r), cap }));   // SA-32 (M14): the file's record, its cap set
    this.records.set(r.hostId, record);
    this.log({ level: 'info', msg: 'host cap set', hostId: r.hostId, name: r.name, cap, at: now });
    return { ...record };
  }

  /**
   * LATER 439: a host's listed addresses (by its id or name) set, replaced or -- an empty list -- cleared: `add --address`'s
   * parse (`hostAddressList`) and set-cap's write (the file's own record under its lock, the field set or removed, every
   * other record as the file holds it). The control route reads them at each connection (`knownHosts`), so a running
   * central applies them at its next poll of the file.
   */
  setAddresses(target: string, addresses: readonly string[], now: number, allowPrivate = false): HostRecord {
    const r = this.find(target);
    if (!r) throw new DirectoryRefusal(`no host ${target}`);
    const list = hostAddressList(addresses, allowPrivate);
    const record = this.write(r.hostId, (cur) => {                   // SA-32 (M14): the file's record, its addresses set
      const next: HostRecord = { ...(cur ?? r) };
      if (list.length > 0) next.addresses = list; else delete next.addresses;
      return next;
    });
    this.records.set(r.hostId, record);
    this.log({ level: 'info', msg: 'host addresses set', hostId: r.hostId, name: r.name, addresses: list, at: now });
    return { ...record };
  }

  /**
   * CMV-1 (`host set-tier`; CMV.R10): a host's tier (by its id or name) set -- set-cap's shape: the file's own record under
   * its lock, every other field and every other record as the file holds it. On file as `tierFields` writes it: `modded`
   * as `tier: 'community'` + `modded: true`, with `packFree: true` only when `packFree` (else cleared); `community` and
   * `trusted` clear both marks, trusted leaving no tier field (as `add` writes it). A tier that changes closes the host's
   * live link here (`closeOnTierChange`), as a running central's reload of the CLI's write does, so its next hello is
   * judged against the new record. Refused: no such host, one revoked, a tier not known, `packFree` beside another tier.
   */
  setTier(target: string, tier: HostTier, packFree: boolean, now: number): HostRecord {
    const r = this.find(target);
    if (!r) throw new DirectoryRefusal(`no host ${target}`);
    if (r.revoked !== undefined) throw new DirectoryRefusal(`host ${r.name} is revoked`);
    if (!isHostTier(tier)) throw new DirectoryRefusal('the tier is trusted, community or modded');
    if (packFree && tier !== 'modded') throw new DirectoryRefusal('--pack-free goes with modded');
    const record = this.write(r.hostId, (cur) => {
      const base = cur ?? r;
      if (base.revoked !== undefined) throw new DirectoryRefusal(`host ${base.name} is revoked`);
      const next: HostRecord = { ...base };
      delete next.tier;
      delete next.modded;
      delete next.packFree;
      return { ...next, ...tierFields(tier, packFree) };
    });
    const old = this.records.get(r.hostId);
    this.records.set(r.hostId, record);
    this.log({ level: 'info', msg: 'host tier set', hostId: r.hostId, name: r.name, tier: hostTierOf(record), packFree: packFreeOf(record), at: now });
    this.closeOnTierChange(old, record, now);
    return { ...record };
  }

  /**
   * CMV-1 (the main controller's ruling 8 of 2026-11-13): a host whose DERIVED tier (`hostTierOf`) or `packFreeOf` differs
   * between `old` and `next` has its live link closed with the hello's own tier code (`TIER_CLOSE`), its holds kept for the
   * gone grace as at any drop -- so its next hello is judged against the new record (welcomed when its build claims the new
   * tier, refused when not). Nothing else of a record closes it; a revoked one is `applyRevoked`'s.
   */
  private closeOnTierChange(old: HostRecord | undefined, next: HostRecord, now: number): void {
    if (!old || (hostTierOf(old) === hostTierOf(next) && packFreeOf(old) === packFreeOf(next))) return;
    if (next.revoked !== undefined) return;
    const live = this.live.get(next.hostId);
    this.log({ level: 'info', msg: 'host tier changed', hostId: next.hostId, name: next.name, from: hostTierOf(old), to: hostTierOf(next), packFree: packFreeOf(next), linkClosed: live !== undefined });
    if (!live) return;
    this.drop(next.hostId, 'tier changed', false, now);
    live.link.close(TIER_CLOSE.code, TIER_CLOSE.reason);
  }

  /**
   * LATER 465: a host's placement priority within a region (by its id or name), 0..`HOST_PRIORITY_MAX_ADAPTATION`, kept in
   * its record -- set-cap's shape: the file's own record under its lock, the field set, every other record as the file holds
   * it. It orders new placements only (`eligible`); no running game moves.
   */
  setPriority(target: string, priority: number, now: number): HostRecord {
    const r = this.find(target);
    if (!r) throw new DirectoryRefusal(`no host ${target}`);
    if (!isHostPriority(priority)) throw new DirectoryRefusal(`the priority is a whole number 0-${HOST_PRIORITY_MAX_ADAPTATION}`);
    const record = this.write(r.hostId, (cur) => ({ ...(cur ?? r), priority }));   // SA-32 (M14): the file's record, its priority set
    this.records.set(r.hostId, record);
    this.log({ level: 'info', msg: 'host priority set', hostId: r.hostId, name: r.name, priority, at: now });
    return { ...record };
  }

  /**
   * WM-3 (`host set-region`; product track, an operator tool -- the move of every host to another region an operations-only
   * change): a host's validated region (by its id or name) set -- set-priority's shape: the file's own record under its
   * lock, the field set, every other field and every other record as the file holds it. Refused: no such host, a region
   * not one of `HOST_REGIONS` (the CLI's form, `us-east`). It ranks new placements only (`eligible`: the room's region
   * first); no running game moves, and a live link stays open (the host's own `HOST_REGION` differing is only a warning
   * at its next hello). A running central applies the CLI's write at its next poll of the file (`reload`).
   */
  setRegion(target: string, region: string, now: number): HostRecord {
    const r = this.find(target);
    if (!r) throw new DirectoryRefusal(`no host ${target}`);
    if (!isRegion(region)) throw new DirectoryRefusal(`the region is one of ${HOST_REGIONS.join(', ')}`);
    const record = this.write(r.hostId, (cur) => ({ ...(cur ?? r), region }));   // SA-32 (M14): the file's record, its region set
    this.records.set(r.hostId, record);
    this.log({ level: 'info', msg: 'host region set', hostId: r.hostId, name: r.name, region, was: r.region, at: now });
    return { ...record };
  }

  /**
   * RELEASE-DRAIN (product track, an operator tool): the operator's clear of a host's update drain (by its id or name) --
   * set-cap's shape: the file's own record under its lock, `updateDrainOff` set to `now`, every other field (the cap among
   * them) as the file holds it. A running central applies it at its next poll of the file; it clears the drain of central's
   * current release and expires at the next (`isUpdateDraining`). Refused: no such host, one revoked.
   */
  clearUpdateDrain(target: string, now: number): HostRecord {
    const r = this.find(target);
    if (!r) throw new DirectoryRefusal(`no host ${target}`);
    if (r.revoked !== undefined) throw new DirectoryRefusal(`host ${r.name} is revoked`);
    const record = this.write(r.hostId, (cur) => {
      const base = cur ?? r;
      if (base.revoked !== undefined) throw new DirectoryRefusal(`host ${base.name} is revoked`);
      return { ...base, updateDrainOff: now };
    });
    this.records.set(r.hostId, record);
    this.log({ level: 'info', msg: 'host update drain cleared by the operator', hostId: r.hostId, name: r.name, at: now });
    return { ...record };
  }

  /**
   * RELEASE-DRAIN: whether a live host is in its update drain at `now` -- placed no new game (`eligible`,
   * `eligibleArchives`), its running games' joins still admitted (`isPlaceable` unchanged). All of: a drain limit set
   * (`updateDrainMaxMs`); central released with SA-49's grace running; the host reporting the grace's release (an update
   * pending: OBF-4 closes its games at their match's end); no operator's clear written at or after central's switch (the
   * grace's end less `RELEASE_GRACE_MS_ADAPTATION`); and under the limit from central's first sight of it lagging
   * (`lagSeen`, set here at the first ask). Nothing is written: the host's cap is never touched.
   */
  isUpdateDraining(hostId: string, now: number): boolean {
    const live = this.live.get(hostId);
    return live !== undefined && this.updateDrainOf(hostId, live.state, now) === null;
  }

  /**
   * RELEASE-DRAIN: null while `hostId` (reporting `s`) is in its update drain at `now`, else why it is not -- the word
   * the drain's end is logged with (`sweep`).
   */
  private updateDrainOf(hostId: string, s: HostState, now: number): 'off' | 'updated' | 'other release' | 'operator clear' | 'time limit' | 'revoked' | null {
    const max = this.opts.updateDrainMaxMs;
    const release = this.opts.release, grace = this.opts.grace;
    if (max === undefined || max <= 0 || release === undefined || grace === undefined || now >= grace.until) return 'off';
    if (s.version === release) return 'updated';
    if (s.version !== grace.release) return 'other release';
    const r = this.records.get(hostId);
    if (!r || r.revoked !== undefined) return 'revoked';
    const switched = grace.until - RELEASE_GRACE_MS_ADAPTATION;            // central's first start at its release (`releaseGrace`)
    if (r.updateDrainOff !== undefined && r.updateDrainOff >= switched) return 'operator clear';
    let since = this.lagSeen.get(hostId);
    if (since === undefined) this.lagSeen.set(hostId, (since = Math.max(now, switched)));
    return now - since < max ? null : 'time limit';
  }

  /** SA-22: the games at once placement allows a host: its claim bounded by central's maximum (the record's, or the default). */
  private allowedCap(hostId: string, claimed: number): number {
    return Math.min(claimed, this.records.get(hostId)?.cap ?? HOST_CAP_DEFAULT_ADAPTATION);
  }

  /**
   * SA-22's review F1: the free games of a host -- its allowed cap less every game counted against it, once each: those
   * it reports, and those central has placed or is placing there (`placing`: the placement's own record, so a burst of
   * creates between two reports is bounded by central's maximum, which the host's own cap check does not hold when it
   * is the smaller).
   */
  private freeOf(hostId: string, s: HostState, placing?: (hostId: string) => Iterable<number>): number {
    const counted = new Set(s.games.map((g) => g.game));
    for (const g of placing?.(hostId) ?? []) counted.add(g);
    return this.allowedCap(hostId, s.cap) - counted.size;
  }

  /**
   * SA-22's review F1: the free games of a live host at `now` (`freeOf`), or null for one not live (its send says so) --
   * the placement's re-check before it asks the next host of a queue made earlier.
   */
  freeNow(hostId: string, now: number, placing?: (hostId: string) => Iterable<number>): number | null {
    const live = this.live.get(hostId);
    if (!live || now - live.heardAt >= HOST_SILENCE_MS) return null;
    return this.freeOf(hostId, live.state, placing);
  }

  /** Revokes a host by its id or name (an unrevoked one first); closes its live link. */
  /**
   * SA-28 HOST-DRAIN (the mid-lane review's 3.2: a revoke is a drain): the revoke begun -- the host drained (told `drain`
   * now when live, and at every welcome), placed nothing, and revoked by `sweep` once it reports no game left or at
   * `REVOKE_DRAIN_MAX_MS_ADAPTATION`. Written to the list, so it outlives central's restart; SA-32: the CLI's write
   * reaches a running central at its next poll of the file (`reload`), which drains the host there. Refused: no such
   * host, one revoked, one already revoking.
   */
  revokeDraining(target: string, now: number): HostRecord {
    const r = this.find(target);
    if (!r) throw new DirectoryRefusal(`no host ${target}`);
    const refuse = (x: HostRecord): void => {
      if (x.revoked !== undefined) throw new DirectoryRefusal(`host ${x.name} is already revoked`);
      if (x.draining !== undefined) throw new DirectoryRefusal(`host ${x.name} is already being revoked (drained since ${new Date(x.draining).toISOString()})`);
    };
    refuse(r);
    const record = this.write(r.hostId, (cur) => { refuse(cur ?? r); return { ...(cur ?? r), draining: now }; });   // SA-32 (M14)
    this.records.set(r.hostId, record);
    this.applyDraining(record, now);
    return { ...record };
  }

  /** SA-28, SA-32: a drain begun on this central -- its bound counted from now, the host told `drain` when live. */
  private applyDraining(r: HostRecord, now: number): void {
    if (!this.drainSeen.has(r.hostId)) this.drainSeen.set(r.hostId, now);
    this.log({ level: 'info', msg: 'host revoking: drained first', hostId: r.hostId, name: r.name, maxMs: REVOKE_DRAIN_MAX_MS_ADAPTATION });
    this.send(r.hostId, { t: 'drain', reason: 'revoke' });
  }

  /** SA-28: whether a host is drained (a revoke under way). */
  isDraining(hostId: string): boolean {
    return this.records.get(hostId)?.draining !== undefined;
  }

  revoke(target: string, now: number): HostRecord {
    const r = this.find(target);
    if (!r) throw new DirectoryRefusal(`no host ${target}`);
    if (r.revoked !== undefined) throw new DirectoryRefusal(`host ${r.name} is already revoked`);
    // SA-32 (M14): the file's record revoked (its cap and addresses as the CLI last wrote them); one the CLI revoked
    // meanwhile keeps its time
    const record = this.write(r.hostId, (cur) => { const base = cur ?? r; return base.revoked !== undefined ? base : { ...base, revoked: now }; });
    this.records.set(r.hostId, record);
    this.applyRevoked(record);
    return { ...record };
  }

  /** A revoke applied on this central: its replays let go, its live link closed (its seats released), or its grace ended. */
  private applyRevoked(r: HostRecord): void {
    this.log({ level: 'info', msg: 'host revoked', hostId: r.hostId, name: r.name });
    this.opts.onRevoked?.(r.hostId);                                      // SA-9's review F2: its replays unlisted at once
    const live = this.live.get(r.hostId);
    if (live) {
      this.drop(r.hostId, 'revoked', true);
      live.link.close(REVOKED_CLOSE.code, REVOKED_CLOSE.reason);
    } else {
      this.releaseAll(r.hostId);                                          // a revoke releases at once, in a grace too
      this.opts.onDrop?.(r.hostId);
    }
  }

  /**
   * SA-32 HOST-RELOAD (the release review's B1): the validated list re-read from its store while central runs (its
   * `hosts.json` changed: `watch`, wired in `main.ts`) and the difference applied, as the CLI's own command would have
   * applied it here -- a host added is accepted at its next hello; a cap, an address, a region or an operator changed
   * holds from the next placement or hello; a revoke closes the host's live link at once and its placed games end at
   * the placement's next sweep (as any revoked host's); a drain begun is told to the host and placed nothing from now.
   * A revoke or a drain is one way: a file that drops one (an edit by hand, an older copy restored) leaves it as it was
   * here and has it written back (SA-42, SA-32's review L4), and a record gone from the file is held revoked (a restart
   * would not know it -- and would refuse it as unknown, so nothing is written back for it). A file that cannot be read
   * (half an edit by hand, not JSON) is ignored and logged, the list kept; the next good write is taken. Answers whether
   * the list was re-read.
   */
  reload(now: number): boolean {
    if (!this.store.reload) return false;
    let fresh: HostRecord[];
    try {
      fresh = this.store.reload();
    } catch (e) {
      this.log({ level: 'warn', msg: 'hosts file not reloaded: the list kept', error: e instanceof Error ? e.message : 'unreadable' });
      return false;
    }
    const seen = new Set<string>();
    for (const f of fresh) {
      seen.add(f.hostId);
      const old = this.records.get(f.hostId);
      if (!old) {
        this.records.set(f.hostId, { ...f });
        this.log({ level: 'info', msg: 'host added (hosts file reloaded)', hostId: f.hostId, name: f.name, region: f.region, operator: f.operator });
        if (f.revoked === undefined && f.draining !== undefined) this.applyDraining(f, now);
        continue;
      }
      const dropped = (old.revoked !== undefined && f.revoked === undefined) || (old.draining !== undefined && f.draining === undefined);
      if (dropped) {
        this.log({ level: 'warn', msg: 'hosts file drops a revoke or a drain: kept here', hostId: f.hostId, name: f.name });
      }
      const next: HostRecord = {
        ...f,
        ...(old.revoked !== undefined ? { revoked: old.revoked } : {}),
        ...(old.draining !== undefined ? { draining: old.draining } : {}),
      };
      // SA-32's review L4 (SA-42): the dropped revoke or drain written back to the file (the file's own record, the kept
      // marks set on it), so a restart -- which reads the file alone -- does not forget it; a write refused (the CLI holds
      // the lock) is logged and kept here, written back at the file's next change
      if (dropped) {
        try {
          this.write(f.hostId, (cur) => ({
            ...(cur ?? next),
            ...(next.revoked !== undefined ? { revoked: next.revoked } : {}),
            ...(next.draining !== undefined ? { draining: next.draining } : {}),
          }));
        } catch (e) {
          this.log({ level: 'error', msg: 'hosts file\'s dropped revoke or drain not written back: kept here', hostId: f.hostId, name: f.name, error: e instanceof Error ? e.message : 'failed' });
        }
      }
      if (next.publicKey !== old.publicKey) this.keys.delete(f.hostId);
      this.records.set(f.hostId, next);
      if (next.cap !== old.cap) this.log({ level: 'info', msg: 'host cap set (hosts file reloaded)', hostId: f.hostId, name: f.name, cap: next.cap ?? null });
      if (next.priority !== old.priority) this.log({ level: 'info', msg: 'host priority set (hosts file reloaded)', hostId: f.hostId, name: f.name, priority: next.priority ?? 0 });   // LATER 465
      if (next.region !== old.region) this.log({ level: 'info', msg: 'host region set (hosts file reloaded)', hostId: f.hostId, name: f.name, region: next.region, was: old.region });   // WM-3: from its next placement
      if (next.updateDrainOff !== old.updateDrainOff) this.log({ level: 'info', msg: 'host update drain cleared (hosts file reloaded)', hostId: f.hostId, name: f.name, at: next.updateDrainOff ?? null });   // RELEASE-DRAIN
      if ((next.addresses ?? []).join() !== (old.addresses ?? []).join()) this.log({ level: 'info', msg: 'host addresses set (hosts file reloaded)', hostId: f.hostId, name: f.name, addresses: next.addresses ?? [] });   // LATER 439
      this.closeOnTierChange(old, next, now);                             // CMV-1: a tier changed -- its next hello judged against it
      if (old.revoked === undefined && next.revoked !== undefined) this.applyRevoked(next);
      else if (old.draining === undefined && next.draining !== undefined && next.revoked === undefined) this.applyDraining(next, now);
    }
    for (const old of [...this.records.values()]) {
      if (seen.has(old.hostId) || old.revoked !== undefined) continue;
      this.log({ level: 'warn', msg: 'host gone from the hosts file: held revoked', hostId: old.hostId, name: old.name });
      const next: HostRecord = { ...old, revoked: now };
      this.records.set(old.hostId, next);
      this.applyRevoked(next);
    }
    return true;
  }

  /** SA-32 (M14): one host's record written through the store's `update` (the file's own record), else `put`. */
  private write(hostId: string, apply: (current: HostRecord | null) => HostRecord): HostRecord {
    if (this.store.update) return this.store.update(hostId, apply);
    const record = apply(this.records.has(hostId) ? { ...this.records.get(hostId)! } : null);
    this.store.put(record);
    return record;
  }

  /** Every record, valid and revoked, by name then creation. */
  list(): HostRecord[] {
    return [...this.records.values()].map((r) => ({ ...r })).sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : a.created - b.created));
  }

  /** CHT-2: the record's tier. Absent is trusted. CMV-1: the derived tier (`hostTierOf`), failing closed. */
  tierOf(hostId: string): HostTierRead {
    return hostTierOf(this.records.get(hostId));
  }

  get(hostId: string): HostRecord | null {
    const r = this.records.get(hostId);
    return r ? { ...r } : null;
  }

  /** A record by its id, or by its name (case-insensitive; the unrevoked one before a revoked one). */
  find(target: string): HostRecord | null {
    const byId = this.records.get(target);
    if (byId) return { ...byId };
    const named = [...this.records.values()].filter((r) => r.name.toLowerCase() === target.toLowerCase());
    const pick = named.find((r) => r.revoked === undefined) ?? named.sort((a, b) => b.created - a.created)[0];
    return pick ? { ...pick } : null;
  }

  /** The public key that verifies a host's hello, or null for a host unknown or revoked. */
  verifyKey(hostId: string): KeyObject | null {
    const r = this.records.get(hostId);
    if (!r || r.revoked !== undefined) return null;
    return this.publicKeyOf(hostId);
  }

  /**
   * SA-8 P4 (the seat's answer Q4 at SA-8's step 1): a host's public key, revoked since or not -- the key its journaled
   * results are re-verified with at the journal's replay (a revoke stops new results; it does not unsign the old). Null for
   * a host never validated.
   */
  publicKeyOf(hostId: string): KeyObject | null {
    const r = this.records.get(hostId);
    if (!r) return null;
    let key = this.keys.get(hostId);
    if (!key) {
      key = parsePublicKey(r.publicKey).key;
      this.keys.set(hostId, key);
    }
    return key;
  }

  // ---- the live view ----

  /** A host's link was welcomed: its state is the live view's; a link it replaces is closed. */
  attach(hostId: string, link: LiveLink, state: HostState, now: number): void {
    const r = this.records.get(hostId);
    if (!r) throw new DirectoryRefusal(`no host ${hostId}`);
    if (r.revoked !== undefined) throw new DirectoryRefusal(`host ${r.name} is revoked`);
    const old = this.live.get(hostId);
    if (old && old.link !== link) {
      this.drop(hostId, 'replaced', false, now);
      old.link.close(REPLACED_CLOSE.code, REPLACED_CLOSE.reason);
    }
    if (state.region !== r.region) this.log({ level: 'warn', msg: 'host reports another region', hostId, name: r.name, validated: r.region, reported: state.region });
    this.live.set(hostId, { link, state, heardAt: now, connectedAt: now });
    this.pauseGiven.delete(hostId);                                       // HS-035: heard
    if (r.draining !== undefined && !this.drainSeen.has(hostId)) this.drainSeen.set(hostId, now);   // SA-28's review 2
    // SA-6 (the grace): the host is back. Its holds kept through the drop stand until its first report; the host holds
    // each again as its welcome is answered (`HostLink`'s re-assertion), so one it no longer holds goes at that report.
    if (this.gone.delete(hostId)) {
      const kept = [...this.holds].filter(([, h]) => h.hostId === hostId).map(([account]) => account);
      if (kept.length > 0) this.unconfirmed.set(hostId, new Set(kept));
    }
    this.syncForge(hostId, state);                                        // LATER 302: its hello's forge seats, confirmed or held
    // RELEASE-DRAIN: back on central's release, its first sight lagging forgotten; lagging, its first sight taken at the hello
    if (this.opts.release !== undefined && state.version === this.opts.release) this.lagSeen.delete(hostId);
    else this.updateDrainOf(hostId, state, now);
    this.log({ level: 'info', msg: 'host live', hostId, name: r.name, version: state.version, cap: state.cap, capAllowed: this.allowedCap(hostId, state.cap), stems: state.stems.length });
  }

  /** A report from the host's current link. */
  report(hostId: string, link: LiveLink, state: HostState, now: number): void {
    const live = this.live.get(hostId);
    if (!live || live.link !== link) return;
    live.state = state;
    live.heardAt = now;
    this.pauseGiven.delete(hostId);                                       // HS-035: heard
    // LATER 302: before the unconfirmed holds go, so a forge seat this report still names is confirmed (no release and
    // hold again across a reconnect)
    this.syncForge(hostId, state);
    const unconfirmed = this.unconfirmed.get(hostId);
    if (unconfirmed) {
      this.unconfirmed.delete(hostId);
      for (const account of unconfirmed) {
        const h = this.holds.get(account);
        if (!h || h.hostId !== hostId) continue;
        this.holds.delete(account);
        this.log({ level: 'info', msg: 'seat not held again after the host came back: released', account, hostId, game: h.game });
        this.custody('released', account, h);
      }
    }
    this.opts.onReport?.(hostId, state);
  }

  /**
   * LATER 302 (product track, an adaptation; SA.R18, FG.R20, OT.R55): a placed forge lobby's seats held from its host's
   * report -- its process sends no `seatHeld`, so without this a guest seated there lapsed at `SOCKET_TICKET_MS` and a
   * signed-in seat at `SESSION_SILENT_MS_READING` while it sat in the lobby. From `state`, each forge lobby placed on
   * `hostId` (`placedOn`) and each seat's account `admitsForge` admits there (central signed it for that lobby, or its
   * own guest, and has not barred it): this host's forge holds no longer wanted are released (the seat gone, the lobby
   * gone, the account barred), and each wanted one not yet held is held, marked `forge` -- the same hold again only
   * confirmed (no event; an unconfirmed one after a reconnect kept). An account held elsewhere -- a game's seat (here or
   * on another host), another host's forge seat, or central's own (`localHeld`) -- is skipped and logged once: the first
   * hold wins, as `seatHeld`'s. A forge sync never touches a game's hold, and a game's `seatHeld`/`seatReleased` never a
   * forge hold. Every other release stands as for any hold: a bye or a revoke (`releaseAll`), the host gone past
   * `HOST_GONE_GRACE_MS` (`sweep`), the lobby's end (`releaseForge`).
   *
   * The named behaviour change, deliberate: an account a placed forge seat holds is seated, as a central-run lobby's
   * seat already is (the bridge's `mapSeat` holds it) -- a placed game's join answers it `SEAT_HELD_ELSEWHERE` and a
   * maps' room `ALREADY_SEATED`. LATER 224's unseen reconcile (`Placement.seatsUnseen`) is untouched: it skips forge
   * lobbies, and this adds no member.
   */
  private syncForge(hostId: string, state: HostState): void {
    const admits = this.opts.admitsForge;
    const want = new Map<number, number>();                               // account -> its forge lobby's game
    if (admits) {
      for (const g of state.games) {
        if (!g.forge || (this.opts.placedOn && this.opts.placedOn(g.game) !== hostId)) continue;
        for (const s of g.forge.seats) {
          if (s.account === null || want.has(s.account) || !admits(hostId, g.game, s.account)) continue;
          want.set(s.account, g.game);
        }
      }
    }
    for (const [account, h] of [...this.holds]) {
      if (h.hostId !== hostId || h.forge !== true || want.get(account) === h.game) continue;
      this.holds.delete(account);
      this.unconfirmed.get(hostId)?.delete(account);
      this.custody('released', account, h);
    }
    const skipped = new Set<string>();
    const before = this.forgeSkipped.get(hostId);
    for (const [account, game] of want) {
      const have = this.holds.get(account);
      if (have && have.forge === true && have.hostId === hostId && have.game === game) {
        this.unconfirmed.get(hostId)?.delete(account);                     // the same hold: confirmed
        continue;
      }
      if (have || this.opts.localHeld?.(account)) {
        const key = `${account}:${game}`;
        skipped.add(key);
        if (!before?.has(key)) {
          this.log({ level: 'info', msg: 'forge seat not held: held elsewhere', account, hostId, game, heldBy: have ? have.hostId : 'central', heldIn: have ? have.game : null });
        }
        continue;
      }
      const holder: Holder = { hostId, game, guest: account < 0, forge: true };
      this.holds.set(account, holder);
      this.custody('held', account, holder);
    }
    if (skipped.size > 0) this.forgeSkipped.set(hostId, skipped);
    else this.forgeSkipped.delete(hostId);
  }

  /**
   * LATER 302: a placed forge lobby ended on central's side (its host's `gameClosed`, its registry's close, its host gone
   * or its hello not listing it): every forge hold of it released at once, before its host's next report. Answers how many.
   */
  releaseForge(game: number): number {
    let n = 0;
    for (const [account, h] of [...this.holds]) {
      if (h.forge !== true || h.game !== game) continue;
      this.holds.delete(account);
      this.unconfirmed.get(h.hostId)?.delete(account);
      this.custody('released', account, h);
      n++;
    }
    return n;
  }

  /** A change of custody told (`onCustody`): the holder's host, game and guest -- never its `forge` mark, central's own. */
  private custody(kind: CustodyEvent['kind'], account: number, h: Holder): void {
    this.opts.onCustody?.({ kind, account, hostId: h.hostId, game: h.game, guest: h.guest });
  }

  /**
   * The host's link closed (a drop, a silence, a refusal after the welcome): it leaves the live view at once; its holds
   * stay for `HOST_GONE_GRACE_MS` (SA-6), released by `sweep` unless the host comes back. `release` (a `bye`) releases
   * them at once.
   *
   * LATER 1922 (CENTRAL-DRAIN-BYE-RELEASES-HOLDS; the Opus delta review of LATER 1921, F3; an adaptation of our match
   * service, no original): while central itself drains (`centralDraining`), a `bye` is taken as a drop -- its holds kept
   * with every other gone host's (`sweep`, LATER 1921), so no idle clock starts and the game does not end NORMAL ~300 s
   * later on the going process's say; the next process judges the host (SA-21: re-adopted at its hello, or its games
   * ended 'host gone' past the grace). A revoke still releases at once (`revoke`).
   */
  detach(hostId: string, link: LiveLink, now?: number, release = false): void {
    const live = this.live.get(hostId);
    if (!live || live.link !== link) return;
    const atOnce = release && this.opts.centralDraining?.() !== true;   // LATER 1922: no release on a bye while central drains
    this.drop(hostId, release ? 'bye' : 'detached', atOnce, now);
  }

  /**
   * SA-6: the holds of hosts gone past `HOST_GONE_GRACE_MS` released (central's one-second sweep).
   *
   * LATER 1921 (CENTRAL-DRAIN-ENDS-GAMES; the binding review cx-1921's finding): while central itself drains
   * (`centralDraining`), no gone host's holds are released -- a revoked host's are released at its revoke (`revoke`,
   * `releaseAll`), and a `bye`'s at its drop only when central is not draining (LATER 1922: in a drain a bye is a drop,
   * its holds kept here; `detach`). Why here: `Placement.sweep` (192efc4760) ended no game for a
   * gone host while central drains, but a long drain still lost it by this release. Its custody `released` starts each
   * player's idle clock (`bridge.ts` `onCustody` -> `accounts.unheld`) and drops the hold that kept the session from
   * idling (`accounts.ts` `held` -> `remoteHeld`); `SESSION_SILENT_MS_READING` (300 s) later the session sweep ends the
   * session (`expireTickets`; `onEnd` -> `lobby.logoff`), the players leave the game, its last leave ends it
   * (`lobby.ts` `unseat` -> `endGame`), and the placement writes a NORMAL end with `endedAt` (`Placement`'s `ended`
   * event) -- ~321 s after the drop, so the next process's rebuild (open rows only) never made the game again; the
   * expiry deleted the sessions' rows too, so the players were logged off on the next process as well. This release is
   * the chain's one root: with the holds kept, no idle clock starts, no session expires for idleness, no seat is freed
   * and no game ends. A going process frees nothing on its hosts' behalf while it drains; the next process's rebuild and
   * its hosts' hellos judge them (SA-21). It holds for as long as `server.draining` is true -- the drain to its bound
   * (`DRAIN_MAX_MS_PLACEHOLDER`, 21 min) and the stop after it, which keeps the flag to the exit -- not only to the bound.
   */
  sweep(now: number): void {
    const centralDraining = this.opts.centralDraining?.() === true;
    for (const [hostId, at] of [...this.gone]) {
      if (this.live.has(hostId) || now - at < HOST_GONE_GRACE_MS) continue;
      if (centralDraining) continue;                                     // LATER 1921: the next process judges it (above)
      this.gone.delete(hostId);
      this.releaseAll(hostId);
      this.log({ level: 'info', msg: 'host gone past the grace: its seats released', hostId, name: this.records.get(hostId)?.name ?? null });
    }
    this.sweepUpdateDrains(now);
    // SA-28: a revoke under way completes once its host reports no game and no standing room left (live), or at its bound.
    // SA-40 DRAIN-OUTBOX (the release review's H6): and no result left in its outbox -- a match process sends its
    // `gameClosed` before its last results, and a revoke before their acks would refuse them "bad signature" (a revoked
    // key verifies null), set aside for good; a host that does not report its outbox (an older one) keeps the rule before
    for (const r of [...this.records.values()]) {
      if (r.draining === undefined || r.revoked !== undefined) continue;
      const live = this.live.get(r.hostId);
      const empty = live !== undefined && live.state.games.length === 0 && live.state.standing.length === 0 && (live.state.outbox ?? 0) === 0;
      let since = this.drainSeen.get(r.hostId);
      if (since === undefined) this.drainSeen.set(r.hostId, (since = now));   // SA-28's review 2: central's first sight
      const past = now - since >= REVOKE_DRAIN_MAX_MS_ADAPTATION;
      if (!empty && !past) continue;
      this.log({ level: 'info', msg: empty ? 'host drained: its games ended, the revoke completed' : 'host revoke: its drain past the bound, completed', hostId: r.hostId, name: r.name });
      try {
        this.revoke(r.hostId, now);
      } catch (e) {
        // SA-32 (M14): the file held by the CLI past the lock's wait (or not writable): tried again at the next sweep
        this.log({ level: 'error', msg: 'host revoke not written: tried again at the next sweep', hostId: r.hostId, name: r.name, error: e instanceof Error ? e.message : 'failed' });
      }
    }
  }

  /**
   * RELEASE-DRAIN: one log line when a host's update drain starts and one when it ends (central's one-second sweep), with
   * why it ended -- `updated` (back on central's release), `time limit`, `operator clear`, or the grace's end. A host not
   * heard now is left as it was (its swap's drop): its end is logged when it is back. A revoked host's is let go unlogged.
   */
  private sweepUpdateDrains(now: number): void {
    for (const [hostId, l] of this.live) {
      if (now - l.heardAt >= HOST_SILENCE_MS) continue;
      const r = this.records.get(hostId);
      if (!r || r.revoked !== undefined) { this.updateDrainLogged.delete(hostId); continue; }
      const why = this.updateDrainOf(hostId, l.state, now);
      const logged = this.updateDrainLogged.has(hostId);
      if (why === null && !logged) {
        this.updateDrainLogged.add(hostId);
        this.log({
          level: 'info', msg: 'host update drain started: no new game placed on it until it runs central\'s release', hostId, name: r.name,
          version: l.state.version, release: this.opts.release, since: this.lagSeen.get(hostId) ?? now, maxMs: this.opts.updateDrainMaxMs,
        });
      } else if (why !== null && logged) {
        this.updateDrainLogged.delete(hostId);
        this.log({ level: 'info', msg: 'host update drain ended', hostId, name: r.name, why: why === 'off' ? 'grace ended' : why, version: l.state.version });
      }
    }
    for (const hostId of [...this.updateDrainLogged]) if (this.records.get(hostId)?.revoked !== undefined) this.updateDrainLogged.delete(hostId);
  }

  /**
   * HS-035: each of central's one-second timers, before it judges a host (the control link's tick, `central.ts`'s): when the
   * last of either was more than `CENTRAL_PAUSE_MIN_MS_ADAPTATION` late, central itself was paused, and what its hosts sent
   * meanwhile still waits in the sockets -- timers run before they are read. So each host's last word, or since when it is
   * gone, moves on by the pause (at most `CENTRAL_PAUSE_CREDIT_MAX_MS_ADAPTATION` in all until it is heard; never past now).
   */
  pauseSeen(now: number): void {
    const last = this.timerAt;
    this.timerAt = now;
    const late = last === null ? 0 : now - last - PAUSE_TIMER_MS;
    if (late < CENTRAL_PAUSE_MIN_MS_ADAPTATION) return;
    const moved = (hostId: string, at: number): number => {
      const given = this.pauseGiven.get(hostId) ?? 0;
      const ms = Math.max(0, Math.min(late, CENTRAL_PAUSE_CREDIT_MAX_MS_ADAPTATION - given, now - at));
      if (ms > 0) this.pauseGiven.set(hostId, given + ms);
      return at + ms;
    };
    for (const [hostId, l] of this.live) l.heardAt = moved(hostId, l.heardAt);
    for (const [hostId, at] of [...this.gone]) {
      const to = moved(hostId, at);
      this.gone.set(hostId, to);
      if (this.seeded.get(hostId) === at) this.seeded.set(hostId, to);    // LATER 3458: still the seed's
    }
    this.log({ level: 'warn', msg: 'central was paused: its hosts are given the pause', lateMs: late, hosts: this.live.size, gone: this.gone.size });
  }

  /** SA-6: whether a host's current link is live and heard within `HOST_SILENCE_MS` at `now`. */
  isLive(hostId: string, now: number): boolean { return this.heardWithin(hostId, now, HOST_SILENCE_MS); }

  /** LATER 3521: whether `hostId` is live and was heard less than `ms` ago. */
  heardWithin(hostId: string, now: number, ms: number): boolean {
    const live = this.live.get(hostId);
    return !!live && now - live.heardAt < ms;
  }

  /**
   * SA-6: since when a host is gone, while its grace runs: its link's drop, or (the review's F3) the instant its current
   * link fell silent (`HOST_SILENCE_MS` after it was last heard) when `now` says it has, before the link's tick closes it --
   * one grace whichever comes first, the sweep's order apart. Null for a host heard within the silence, or one past its grace.
   */
  goneSince(hostId: string, now?: number): number | null {
    const live = this.live.get(hostId);
    if (live && now !== undefined && now - live.heardAt >= HOST_SILENCE_MS) return live.heardAt + HOST_SILENCE_MS;
    return this.gone.get(hostId) ?? null;
  }

  /**
   * SA-21 (P2): central restarted with games placed on `hostId` -- the host counted gone since `since`, so its games'
   * grace (`HOST_GONE_GRACE_MS`, read by the placement's sweep from `goneSince`) runs from there; the placement sets it
   * so the whole wait from central's listening is `RESTART_GRACE_MS_ADAPTATION` (LATER 3458: `listening`). Nothing for a
   * host with a live link (its hello already came) or one counted gone already.
   */
  seedGone(hostId: string, since: number): void {
    if (this.live.has(hostId) || this.gone.has(hostId)) return;
    this.gone.set(hostId, since);
    this.seeded.set(hostId, since);
  }

  /**
   * LATER 3458: central listens -- each host still counted gone by its seed is counted gone since `since` instead. One
   * heard since, or lost since, keeps its own time; said again, nothing. Answers how many hosts that was.
   */
  listening(since: number): number {
    let hosts = 0;
    for (const [hostId, at] of this.seeded) {
      if (this.live.has(hostId) || this.gone.get(hostId) !== at) continue;
      this.gone.set(hostId, since);
      this.pauseGiven.delete(hostId);                                     // HS-035: its wait starts here
      hosts += 1;
    }
    this.seeded.clear();
    return hosts;
  }

  /** SA-6: one of central's messages to a host's current link; false when the host has no live link that sends. */
  send(hostId: string, body: Record<string, unknown>): boolean {
    const live = this.live.get(hostId);
    if (!live?.link.send) return false;
    live.link.send(body);
    return true;
  }

  /**
   * SA-29's review F1: one of central's messages to every live host (heard within `HOST_SILENCE_MS` at `now`) whose link
   * sends -- `keysChanged` at a key rotation. Answers how many were told.
   */
  tellLive(body: Record<string, unknown>, now: number): number {
    let told = 0;
    for (const [, l] of this.live) {
      if (now - l.heardAt >= HOST_SILENCE_MS || !l.link.send) continue;
      l.link.send({ ...body });
      told += 1;
    }
    return told;
  }

  /**
   * SA-6 (SA.R18): central frees an account's seat itself -- BACK, a logoff, a join elsewhere, the game's end -- so the
   * account may be seated again at once, whatever the host's own release (a later `seatReleased` is then logged and
   * ignored). Answers whether a hold of that game was freed. LATER 302: a forge lobby's hold is its reports' and its end's
   * (`syncForge`, `releaseForge`), never freed here.
   */
  free(account: number, game: number | string): boolean {
    const have = this.holds.get(account);
    if (!have || have.forge === true || have.game !== game) return false;
    this.holds.delete(account);
    this.unconfirmed.get(have.hostId)?.delete(account);
    this.custody('released', account, have);
    return true;
  }

  /** A message from the host's current link that is not a report: heard now, its state unchanged. */
  touch(hostId: string, link: LiveLink, now: number): void {
    const live = this.live.get(hostId);
    if (!live || live.link !== link) return;
    live.heardAt = now;
    this.pauseGiven.delete(hostId);                                       // HS-035: heard
  }

  /** When a live host's current link was last heard, or null. */
  heardAt(hostId: string, link: LiveLink): number | null {
    const live = this.live.get(hostId);
    return live && live.link === link ? live.heardAt : null;
  }

  /**
   * The hosts a game on `stem` created in `region` may be placed on at `now` (SA-6's order): connected and heard within
   * `HOST_SILENCE_MS`, at `release` (SA.R8; SA-49: or the release before it in its grace), with every expected digest reported equal (SA.R16; a file the table does
   * not name is not looked at), serving `stem`, with a free game (its cap less its running games; a standing room is
   * not a game). Ranked (`rankEligible`): the validated region first (SA-17: the game's briefing room's), then any -- "then
   * any" SA-6's adaptation, not the original's, which `only.regionOnly` drops (REGION-ONLY, OT.R147: `Placement.place` sets
   * it for every game of a region, so a room's game is never placed in another region); within each, SA-6's order
   * amended by LATER 465 -- the higher priority first between two hosts of the requested region only (the record's
   * `priority`, absent 0: the operator's order of a region's hosts; elsewhere the most free host, as before), then the
   * most free, then by name -- the priority and the tie-break adaptations (the original had no
   * host directory). OT.R71: a game asking for respawn (`respawn`) only on a host that
   * reports it plays respawn (`HostState.respawn`; an older host, within SA-49's grace, would play it classic).
   * FF-3 (FF.R6; an adaptation): `only` narrows the list -- see `EligibleOnly`; absent, the list is as before.
   */
  eligible(stem: string, region: string, now: number, release: string, expectedDigests: Readonly<Record<string, string>>, placing?: (hostId: string) => Iterable<number>, respawn = false, only: EligibleOnly = {}): EligibleHost[] {
    const want = stem.toUpperCase();
    const out: EligibleHost[] = [];
    const navGroup = new Map<string, number>();                          // LATER 545: `preferNav`'s groups
    for (const [hostId, live] of this.live) {
      if (only.hostId !== undefined && hostId !== only.hostId) continue;   // FF-3: that host alone
      const r = this.records.get(hostId);
      if (!r || r.revoked !== undefined || r.draining !== undefined) continue;   // SA-28: a draining host is placed nothing
      if (hostTierOf(r) !== 'trusted') continue;   // CHT-3: a ranked game is never placed on a community host. A forge lobby uses eligibleArchives. CMV-1: nor on any host not trusted
      if (only.regionOnly && r.region !== region) continue;            // FF-3: the requested region's hosts alone, never "then any"
      if (now - live.heardAt >= HOST_SILENCE_MS) continue;
      const s = live.state;
      if (only.currentRelease) {
        if (!atRelease(s, release, expectedDigests)) continue;         // FF-3 (FF.R6, FF.R10): central's own release, no SA-49 grace
      } else if (!this.atReleaseNow(s, release, expectedDigests, now)) continue;   // SA-49: the release before central's in its grace
      else if (this.updateDrainOf(hostId, s, now) === null) continue;     // RELEASE-DRAIN: an update pending, no new game
      if (respawn && s.respawn !== true) continue;                     // OT.R71: a respawn game only where it is played
      if (!s.stems.some((x) => x.toUpperCase() === want)) continue;
      // LATER 531: an FF lobby only where the stem's graph is held; a host that reports no navMaps (an older one) as before
      if (only.needsNav && s.navMaps !== undefined && !s.navMaps.some((x) => x.toUpperCase() === want)) continue;
      const free = this.freeOf(hostId, s, placing);                   // SA-22: its claim bounded by central's maximum; F1: placing counted
      if (free <= 0) continue;
      out.push({ hostId, name: r.name, region: r.region, free });
      // LATER 545: 0 holds the stem's graph, 1 reports no navMaps (an older host), 2 still building
      if (only.preferNav) navGroup.set(hostId, s.navMaps === undefined ? 1 : s.navMaps.some((x) => x.toUpperCase() === want) ? 0 : 2);
    }
    return this.rankEligible(out, region, only.preferNav ? navGroup : undefined);   // LATER 545: the nav groups within each region tier
  }

  /**
   * SA-7i P3 (SA.R14, SA.R16): the hosts a forge lobby reading `archives` (its base and its pieces' archive stems) may be
   * placed on at `now` -- `eligible`'s rule with the archives for the stem: every `RUN/<A>.ZDB` among the host's reported
   * digests (a campaign base, M51..M83, is no `MP<n>` stem), so every host composes the lobby's map whole, as central's own
   * disc would. Ranked as `eligible` (`rankEligible`: the region, then LATER 465's priority within the requested region, then the most free, then the name).
   * CMV-5 (CMV.R9, CMV.R14): `packs`, the lobby's needs (`layoutPackNeeds`). Non-empty: only a MODDED host whose live
   * declaration (`HostState.declaredPacks`, CMV-3) holds every one by identity -- id, version and hash, `checkDeclaredPacks`
   * empty; a declared side or kind is never read, nor `packFree`. Empty or absent: the tier wall as before (CMV.R10).
   */
  eligibleArchives(archives: readonly string[], region: string, now: number, release: string, expectedDigests: Readonly<Record<string, string>>, placing?: (hostId: string) => Iterable<number>, packs?: Parameters<typeof checkDeclaredPacks>[1]): EligibleHost[] {
    const needs = packs ?? [];
    const out: EligibleHost[] = [];
    for (const [hostId, live] of this.live) {
      const r = this.records.get(hostId);
      if (!r || r.revoked !== undefined || r.draining !== undefined || now - live.heardAt >= HOST_SILENCE_MS) continue;   // SA-28
      // CHT-3: a forge lobby is uncounted (no result, no ladder). A community host may take one. A ranked game uses eligible.
      // CMV-1 (CMV.R10): a modded host takes one only when its operator set `packFree`; a tier not known, none
      const tier = hostTierOf(r);
      if (needs.length > 0) {
        // CMV-5: a pack lobby on a modded host declaring every pack alone (the state's member read inline: importing
        // `declaredPacksOf` from controlLink.ts would close an import cycle)
        if (tier !== 'modded' || checkDeclaredPacks(live.state.declaredPacks ?? [], needs).length > 0) continue;
      } else if (tier === 'unknown' || (tier === 'modded' && !packFreeOf(r))) continue;
      const s = live.state;
      if (!this.atReleaseNow(s, release, expectedDigests, now)) continue;   // SA-49
      if (this.updateDrainOf(hostId, s, now) === null) continue;           // RELEASE-DRAIN: no new forge lobby either
      if (!archives.every((a) => Object.prototype.hasOwnProperty.call(s.digests, `RUN/${a.toUpperCase()}.ZDB`))) continue;
      const free = this.freeOf(hostId, s, placing);                   // SA-22; F1
      if (free <= 0) continue;
      out.push({ hostId, name: r.name, region: r.region, free });
    }
    return this.rankEligible(out, region);
  }

  /**
   * SA-6's order amended by LATER 465 (an adaptation; the original had no host directory), for `eligible` and
   * `eligibleArchives`: the validated region first, then -- between two hosts both in the requested region only -- the
   * higher priority (a record without one 0), then the most free, then the name. Elsewhere (another region's hosts, or
   * no region requested: `placeForge`'s '') the most free host, as before: a priority never ranks across regions.
   * LATER 545 (`EligibleOnly.preferNav`; an adaptation): `navGroup`, when given, ranks within each region tier, before the
   * tier's own order -- 0 holds the stem's graph, 1 reports no `navMaps`, 2 still building; absent, the order as before.
   */
  private rankEligible(out: EligibleHost[], region: string, navGroup?: ReadonlyMap<string, number>): EligibleHost[] {
    const prio = (h: EligibleHost): number => this.records.get(h.hostId)?.priority ?? 0;
    const byName = (a: EligibleHost, b: EligibleHost): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    const inRegion = (a: EligibleHost, b: EligibleHost): number => (a.region === region && b.region === region ? prio(b) - prio(a) : 0);
    const nav = (a: EligibleHost, b: EligibleHost): number => (navGroup ? (navGroup.get(a.hostId) ?? 1) - (navGroup.get(b.hostId) ?? 1) : 0);
    return out.sort((a, b) => Number(b.region === region) - Number(a.region === region) || nav(a, b) || inRegion(a, b) || b.free - a.free || byName(a, b));
  }

  /** The live hosts' states at `now` (heard within the silence), by name. */
  liveStates(now: number): HostState[] {
    return [...this.live.entries()]
      .filter(([, l]) => now - l.heardAt < HOST_SILENCE_MS)
      .sort(([a], [b]) => { const na = this.records.get(a)?.name ?? a, nb = this.records.get(b)?.name ?? b; return na < nb ? -1 : na > nb ? 1 : 0; })
      .map(([, l]) => l.state);
  }

  /**
   * SA-49 RELEASE-GRACE: whether a host's state is placeable at `release` at `now` -- `atRelease`, or, `release` being
   * central's and its grace running, at the release before it with every expected digest equal (SA.R16 unchanged).
   */
  private atReleaseNow(s: HostState, release: string, expected: Readonly<Record<string, string>>, now: number): boolean {
    if (atRelease(s, release, expected)) return true;
    const grace = this.opts.grace;
    return grace !== undefined && release === this.opts.release && now < grace.until && atRelease(s, grace.release, expected);
  }

  /** SA-49: the grace a welcome tells a host while it runs -- the release before central's and the time left -- or null. */
  releaseGraceAt(now: number): { release: string; ms: number } | null {
    const grace = this.opts.grace;
    return grace !== undefined && this.opts.release !== undefined && now < grace.until ? { release: grace.release, ms: grace.until - now } : null;
  }

  /** SA-14 P1: the live hosts' states at `now` that are placeable (`atRelease` with the options' release; all, without one). SA-49: its grace too. */
  placeableStates(now: number): HostState[] {
    const release = this.opts.release;
    return release === undefined ? this.liveStates(now) : this.liveStates(now).filter((s) => this.atReleaseNow(s, release, this.opts.expected ?? {}, now));
  }
  /** SA-14 P1: whether `hostId` is live and placeable at `now` -- a running game there takes a newcomer only then. */
  isPlaceable(hostId: string, now: number): boolean {
    const live = this.live.get(hostId);
    if (!live || now - live.heardAt >= HOST_SILENCE_MS) return false;
    if (this.records.get(hostId)?.draining !== undefined) return false;    // SA-28: drained
    return this.opts.release === undefined || this.atReleaseNow(live.state, this.opts.release, this.opts.expected ?? {}, now);   // SA-49: its grace
  }
  /**
   * CMV-6/7's review, should-fix 1: a live host's state at `now` -- heard within `HOST_SILENCE_MS` (`isLive`'s rule), whatever
   * its release, drain or tier -- or null. A read alone (a modded lobby's detail reads its declaration through it).
   */
  liveState(hostId: string, now: number): HostState | null {
    const live = this.live.get(hostId);
    return live && now - live.heardAt < HOST_SILENCE_MS ? live.state : null;
  }
  /**
   * SA-28's review 3: a draining host that would be placeable but for its drain (live, heard, at central's release), with
   * its id, name and state, or null -- a seated account's reconnect to its own standing room there (`roomPass.ts`).
   */
  drainingHost(hostId: string, now: number): { hostId: string; name: string; state: HostState } | null {
    const live = this.live.get(hostId);
    const r = this.records.get(hostId);
    if (!live || !r || r.draining === undefined || r.revoked !== undefined || now - live.heardAt >= HOST_SILENCE_MS) return null;
    if (this.opts.release !== undefined && !this.atReleaseNow(live.state, this.opts.release, this.opts.expected ?? {}, now)) return null;   // SA-49
    return { hostId, name: r.name, state: live.state };
  }

  /** SA-7h: the placeable hosts at `now` with their ids and names, by name (a standing room's pass picks among them). */
  placeableHosts(now: number): { hostId: string; name: string; state: HostState }[] {
    return [...this.live.entries()].filter(([id]) => this.isPlaceable(id, now))
      .map(([hostId, l]) => ({ hostId, name: this.records.get(hostId)?.name ?? hostId, state: l.state }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }

  /** `/rooms` after the split (SA.R3): the placeable hosts' standing rooms (SA-14 P1). */
  roomsBody(now: number): string { return roomsBody(this.trustedPlaceableStates(now)); }
  /** `/maps` after the split (SA.R3, SA.R16): the placeable hosts' stems (SA-14 P1) -- and so the served offer. */
  mapsBody(now: number): string { return mapsBody(this.trustedPlaceableStates(now)); }
  /**
   * CHT-3 (#668's review 3): `placeableStates` less every community host's -- a community host's own report (its stems,
   * its standing rooms) never makes the served offer or `/rooms`, so it never pulls a player; a forge lobby is placed
   * on one by `eligibleArchives`, not from these.
   */
  private trustedPlaceableStates(now: number): HostState[] {
    const release = this.opts.release;
    return [...this.live.entries()]
      .filter(([id, l]) => now - l.heardAt < HOST_SILENCE_MS && hostTierOf(this.records.get(id)) === 'trusted'   // CMV-1: trusted, not "not community"
        && (release === undefined || this.atReleaseNow(l.state, release, this.opts.expected ?? {}, now)))
      .sort(([a], [b]) => { const na = this.records.get(a)?.name ?? a, nb = this.records.get(b)?.name ?? b; return na < nb ? -1 : na > nb ? 1 : 0; })
      .map(([, l]) => l.state);
  }
  /** `/health`'s hosts' count: the live hosts at `now`. */
  hostsCount(now: number): number { return this.liveStates(now).length; }
  /** SA-14 P1: `/health`'s hosts, live and placeable, at `now`. */
  hostsHealth(now: number): { live: number; placeable: number; capClaimed: number; capAllowed: number } {
    // SA-22: both numbers, over the placeable hosts -- the games at once they claim, and what central allows of it
    const placeable = this.placeableHosts(now);
    return {
      live: this.liveStates(now).length, placeable: placeable.length,
      capClaimed: placeable.reduce((n, h) => n + h.state.cap, 0),
      capAllowed: placeable.reduce((n, h) => n + this.allowedCap(h.hostId, h.state.cap), 0),
    };
  }

  /**
   * SA-46b HOST-VISIBILITY (OPS-3; product track, an adaptation): one row per unrevoked host at `now`, by name, with the
   * first reason it is not placeable -- `down` (no live link), `silent` (not heard within `HOST_SILENCE_MS`: `isLive`),
   * `drain` (a revoke under way), `release` (neither central's release nor, its grace running, the release before it:
   * `atReleaseNow`), `digest` (an expected `RUN/` digest missing or different: `atRelease`), `update` (RELEASE-DRAIN: in
   * its update drain, `isUpdateDraining` -- no new game, joins kept), `cap` (central allows it no
   * game: `allowedCap`), `full` (no free game: `freeOf`, with `placing` when given) -- or `grace` (placeable by SA-49's
   * grace alone) or `placeable`. `update` + `cap` + `full` + `grace` + `placeable` are `hostsHealth().placeable`'s hosts
   * (`isPlaceable`'s rule, unchanged); `/health` reads the counts (`hostMetrics.ts` `publicHostCounts`), `/metrics` the rows.
   */
  hostViews(now: number, placing?: (hostId: string) => Iterable<number>): HostView[] {
    const release = this.opts.release;
    const expected = this.opts.expected ?? {};
    const grace = this.opts.grace;
    const out: HostView[] = [];
    for (const r of this.records.values()) {
      if (r.revoked !== undefined) continue;
      const l = this.live.get(r.hostId);
      const t = hostTierOf(r);
      const tier = t === 'trusted' ? {} : { tier: t };   // CHT-3 (#668's review 3); CMV-1: every tier not trusted
      if (!l) { out.push({ hostId: r.hostId, name: r.name, region: r.region, state: 'down', priority: r.priority ?? 0, ...tier, live: null }); continue; }
      const s = l.state;
      const differ = Object.entries(expected).filter(([file, hash]) => !Object.prototype.hasOwnProperty.call(s.digests, file) || s.digests[file] !== hash).length;
      const capAllowed = this.allowedCap(r.hostId, s.cap);
      const free = this.freeOf(r.hostId, s, placing);
      const atCentral = release === undefined || s.version === release;
      const inGrace = !atCentral && grace !== undefined && now < grace.until && s.version === grace.release;   // SA-49
      const state: HostViewState = now - l.heardAt >= HOST_SILENCE_MS ? 'silent'
        : r.draining !== undefined ? 'drain'
          : !atCentral && !inGrace ? 'release'
            : release !== undefined && differ > 0 ? 'digest'
              : inGrace && this.updateDrainOf(r.hostId, s, now) === null ? 'update'   // RELEASE-DRAIN
              : capAllowed <= 0 ? 'cap'
                : free <= 0 ? 'full'
                  : inGrace ? 'grace' : 'placeable';
      out.push({
        hostId: r.hostId, name: r.name, region: r.region, state, priority: r.priority ?? 0, ...tier,
        live: { version: s.version, games: s.games.length, free: Math.max(0, free), capClaimed: s.cap, capAllowed, digestsDiffer: differ, heardAgeMs: Math.max(0, now - l.heardAt), outbox: s.outbox ?? null },
      });
    }
    return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }

  // ---- the host-fed mirrors (SA.R21 (b)), from each connected host's last report ----

  /**
   * A game as a connected host last reported it, or null (SA-6 reads it for placement's mirrors). SA-6d: with `placedOn`,
   * only the host the game is placed on counts -- a game placed nowhere has no report -- so no other host can make it
   * full, launched, seated or hosted on central's list.
   */
  reportedGame(game: number): HostState['games'][number] | null {
    if (this.opts.placedOn) {
      const hostId = this.opts.placedOn(game);
      const live = hostId === null ? undefined : this.live.get(hostId);
      return live?.state.games.find((g) => g.game === game) ?? null;
    }
    for (const l of this.live.values()) for (const g of l.state.games) if (g.game === game) return g;
    return null;
  }

  /** A game's live players and spectators (the list's count and WorldIsFull), or null for a game no host reports. */
  livePlayers(game: number): { players: number; spectators: number } | null {
    const g = this.reportedGame(game);
    return g ? { players: g.players, spectators: g.spectators } : null;
  }

  /**
   * BOTS-LAND (`CPU_SEAT_REPLACEABLE_ADAPTATION`, `lobby.ts`): a placed game's replaceable CPU seats -- its host's
   * reported `bots` (counted in its `players`); 0 for a game no host reports, or a host that does not report them.
   */
  replaceableSeats(game: number): number {
    return this.reportedGame(game)?.bots ?? 0;
  }

  /** Launched with seats: the game plays on (`keepsGame`'s mirror). */
  keepsGame(game: number): boolean {
    const g = this.reportedGame(game);
    return !!g && g.launched && g.seats.length > 0;
  }

  /** Whether `account` has a live seat in a game (its id) or a standing room (its key). */
  liveSeat(game: number | string, account: number): boolean {
    if (typeof game === 'number') return this.reportedGame(game)?.seats.includes(account) ?? false;
    for (const l of this.live.values()) for (const r of l.state.standing) if (r.room === game) return r.seats.includes(account);
    return false;
  }

  /** The game's host's account as the host last reported it (`successorOf`'s mirror), or null. */
  gameHost(game: number): number | null {
    return this.reportedGame(game)?.host ?? null;
  }

  /** The users on every connected host (the universe's user count). */
  userCount(): number {
    let n = 0;
    for (const l of this.live.values()) n += l.state.users;
    return n;
  }

  // ---- seat custody (SA.R18) ----

  /**
   * A host holds `hold.account`'s seat. The same hold again is answered ok; a hold of an account already held by another
   * host, or in another game, is refused (`held elsewhere`) and logged -- one live seat an account, as HARD-SEAT's one
   * map over every room (`bridge.ts` L383, L408). A link no longer the host's current one is refused `not live`. SA-6
   * (the review's F2): a game's seat central does not admit there (`DirectoryOptions.admits`) is refused `not seated
   * there` -- its hold released if the host had it -- whether a new hold or one held again after a reconnect. LATER 302:
   * an account a placed forge seat holds (`syncForge`) is held elsewhere to every `seatHeld` -- the first hold wins -- and
   * a refusal never drops that forge hold.
   */
  seatHeld(hostId: string, link: LiveLink, hold: SeatHold): { ok: true } | { refused: 'held elsewhere' | 'not live' | 'not seated there' } {
    const live = this.live.get(hostId);
    if (!live || live.link !== link) return { refused: 'not live' };
    const have = this.holds.get(hold.account);
    // SA-6d (the re-review's 1): a standing room's seat (a string key) only in a room the host reports, never by a digit
    // string (a game id's spelling), and only for an account `admitsRoom` admits there.
    const place = hold.game;
    const why = typeof place === 'number'
      ? (this.opts.admits && !this.opts.admits(hostId, place, hold.account) ? 'not seated there' : null)
      : /^\d+$/.test(place) ? 'a game id as a room'
        : !live.state.standing.some((r) => r.room === place) ? 'room not reported'
          : this.opts.admitsRoom && !this.opts.admitsRoom(hostId, place, hold.account) ? 'not seated there' : null;
    if (why !== null) {
      if (have && have.forge !== true && have.hostId === hostId && have.game === hold.game) {
        this.holds.delete(hold.account);
        this.unconfirmed.get(hostId)?.delete(hold.account);
        this.custody('released', hold.account, have);
      }
      this.log({ level: 'warn', msg: 'seat refused', why, account: hold.account, hostId, game: hold.game });
      return { refused: 'not seated there' };
    }
    if (have) {
      if (have.forge !== true && have.hostId === hostId && have.game === hold.game) {
        this.unconfirmed.get(hostId)?.delete(hold.account);              // held again after the host came back
        return { ok: true };
      }
      this.log({ level: 'warn', msg: 'seat refused', account: hold.account, hostId, game: hold.game, heldBy: have.hostId, heldIn: have.game, ...(have.forge === true ? { forge: true } : {}) });
      return { refused: 'held elsewhere' };
    }
    if (this.opts.localHeld?.(hold.account)) {
      this.log({ level: 'warn', msg: 'seat refused', account: hold.account, hostId, game: hold.game, heldBy: 'central' });
      return { refused: 'held elsewhere' };
    }
    const holder: Holder = { hostId, game: hold.game, guest: hold.guest === true };
    this.holds.set(hold.account, holder);
    this.custody('held', hold.account, holder);
    return { ok: true };
  }

  /**
   * A host gives a seat back; answers whether it was that host's (and that game's) to give. LATER 302: never a forge
   * lobby's hold (its reports' alone, `syncForge`).
   */
  seatReleased(hostId: string, link: LiveLink, release: { account: number; game: number | string }): boolean {
    const live = this.live.get(hostId);
    if (!live || live.link !== link) return false;
    const have = this.holds.get(release.account);
    if (!have || have.forge === true || have.hostId !== hostId || have.game !== release.game) {
      this.log({ level: 'info', msg: 'seat release ignored', account: release.account, hostId, game: release.game });
      return false;
    }
    this.holds.delete(release.account);
    this.custody('released', release.account, have);
    return true;
  }

  /** Who holds `account`'s seat, or null (central reads it as the session's sockets, SA.R18). */
  heldBy(account: number): Holder | null {
    const h = this.holds.get(account);
    return h ? { ...h } : null;
  }

  /**
   * PARKED_SEAT_NOT_HOLDING_ADAPTATION (LOGIN-CRASH, `accounts.ts`): whether `account`'s seat is held with a live connection
   * behind it -- held, and not named `parked` in the held game's last report (its socket closed without a `bye`; the seat
   * itself still held, NET-RES.R4). A hold whose host is not live now, or a standing room's (its report names no parked
   * seat), answers as `heldBy` does. SESSION-TAKEOVER reads it; custody and the idle read `heldBy`.
   */
  holdLive(account: number): boolean {
    const h = this.holds.get(account);
    if (!h) return false;
    const game = typeof h.game === 'number' ? this.live.get(h.hostId)?.state.games.find((g) => g.game === h.game) : undefined;
    return !(game?.parked?.includes(account) ?? false);
  }

  /**
   * The host leaves the live view. Its holds are released at once on a revoke or a `bye` (`release`); else kept for
   * `HOST_GONE_GRACE_MS` from `now` (SA-6, the seat's ruling: a blip lets no takeover through), released by `sweep`.
   */
  private drop(hostId: string, why: string, release = false, now?: number): void {
    const was = this.live.get(hostId);
    this.live.delete(hostId);
    this.unconfirmed.delete(hostId);
    if (release) {
      this.gone.delete(hostId);
      this.releaseAll(hostId);
    } else if (!this.gone.has(hostId)) {
      // Marked whether or not it holds seats: its placed games' grace runs from here too (`placement.ts` `sweep`). A link
      // already silent keeps the grace its silence began (the review's F3): the close never restarts it.
      const at = now ?? this.opts.now?.() ?? Date.now();
      this.gone.set(hostId, was ? Math.min(at, was.heardAt + HOST_SILENCE_MS) : at);
    }
    this.log({ level: 'info', msg: 'host dropped', hostId, name: this.records.get(hostId)?.name ?? null, why });
    this.opts.onDrop?.(hostId);
  }

  private releaseAll(hostId: string): void {
    this.gone.delete(hostId);
    this.pauseGiven.delete(hostId);
    this.unconfirmed.delete(hostId);
    this.forgeSkipped.delete(hostId);                                   // LATER 302: its forge holds go with the rest
    for (const [account, h] of [...this.holds]) {
      if (h.hostId !== hostId) continue;
      this.holds.delete(account);
      this.custody('released', account, h);
    }
  }

  private log(line: Record<string, unknown>): void {
    this.opts.log?.(line);
  }
}
