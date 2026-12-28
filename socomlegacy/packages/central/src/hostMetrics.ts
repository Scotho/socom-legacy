import { LINK_CLOSE_REASONS, type LinkCloseCounter, type LinkCloseReason, type ResultOutcome } from './controlLink';
import type { ControlRoute } from './controlRoute';
import { HOST_NAME, type Directory, type HostView } from './directory';
import type { HostResultCounter } from './hostResults';
import { PLACEMENT_REFUSALS, type Placement } from './placement';

/**
 * SA-46b HOST-VISIBILITY (the server split, `docs/plans/2026-10-17-server-split.md`; the release review's OPS-3 / M2):
 * what an operator sees of central's hosts. **Product track, an adaptation throughout** (OT.R27; the original had no
 * community hosts): nothing the game does changes here.
 *
 * - **Public `/health`** (`publicHostCounts`, merged after `Directory.hostsHealth`'s four in `main.ts`): counts only --
 *   `validated`, `full`, and `notPlaceable` by its first reason (`down`, `silent`, `drain`, `version` -- a host at another
 *   release, the key not named `release`: release-check.sh and update-host.sh read the body's first `"release":` as
 *   central's, HAZARDS -- and `digest`). No name, id, address, digest or host release.
 * - **Private `/metrics`** (`hostMetricsLines`, appended by the match server's `metricsLines`; it answers the loopback or
 *   `METRICS_TOKEN`'s bearer only, `metricsAllowed`): per host by its **name** alone -- an unrevoked host's, which matches
 *   `HOST_NAME` and is public already as its door's hostname (`<name>.play.socom2legacy.com`); a revoked host's series are
 *   not written. Never a host id, an address, a token or a digest value. The hello phase's closes carry no host label (an
 *   id there is not proven).
 * - **`HostCounters`**: the counts behind it -- each link's closes (`controlLink.ts`), each result's outcome and each dead
 *   letter (`hostResults.ts`, on commit only) -- in memory, from central's start (a restart starts them again).
 * - **LATER 252 (SA-46c)**: the placements central gave up on, by why (`Placement.refusedCount`, `PLACEMENT_REFUSALS`:
 *   once a placement, at the give-up), on `/metrics` only -- no host label, the six words the only `why` values.
 * - **RELEASE-DRAIN**: the hosts in their update drain (`Directory.isUpdateDraining`, the view's `update`), counted on
 *   `/metrics` only (`s2u_central_hosts_update_draining`); the public counts keep their shape -- such a host is among
 *   `hostsHealth`'s `placeable` (its running games take joins) and in no `notPlaceable` reason.
 */

/** SA-46b: `/health`'s public host counts, after `hostsHealth`'s four. */
export interface PublicHostCounts {
  validated: number; full: number;
  notPlaceable: { down: number; silent: number; drain: number; version: number; digest: number };
}

/** SA-46b: `/health`'s `hosts` whole -- `Directory.hostsHealth`'s four, then `PublicHostCounts`. */
export type HostsHealthBody = { live: number; placeable: number; capClaimed: number; capAllowed: number } & PublicHostCounts;

/** SA-46b: the public counts from `Directory.hostViews` (`version` is the view's `release` state, renamed: see above). */
export function publicHostCounts(views: readonly HostView[]): PublicHostCounts {
  const n = (state: HostView['state']): number => views.filter((v) => v.state === state).length;
  return {
    validated: views.length, full: n('full'),
    notPlaceable: { down: n('down'), silent: n('silent'), drain: n('drain'), version: n('release'), digest: n('digest') },
  };
}

/** SA-46b: a result's outcome as counted -- the four acks, and `unacked` (no durable outcome: the host resends). */
export const RESULT_TALLIES = ['counted', 'seen', 'refused', 'retry', 'unacked'] as const;
export type ResultTally = typeof RESULT_TALLIES[number];
/** SA-46b: a dead letter's kind -- its body kept, or past the hour's bound its row only (`HOST_DEAD_LETTERS_PER_HOUR_ADAPTATION`). */
export const DEAD_LETTER_KINDS = ['body', 'bounded'] as const;
export type DeadLetterKind = typeof DEAD_LETTER_KINDS[number];
const PHASES = ['hello', 'live'] as const;

/**
 * SA-46b: central's host counters -- the links' closes, the results' outcomes, the dead letters -- one book (`bridge.ts`).
 * Its review's low 2: a host's counts are forgotten at its revoke (`forget`, the directory's `onRevoked`), and none is kept
 * for a host `revoked` says is revoked (its revoke's own close, a batch committing after it), so the book holds the
 * validated hosts alone -- the owner adds each by hand.
 */
export class HostCounters implements LinkCloseCounter, HostResultCounter {
  constructor(private readonly opts: { revoked?: (hostId: string) => boolean } = {}) {}

  /** Every close by its reason and phase (`hello` | `live`); no host. */
  private readonly closes = new Map<string, number>();
  /** A welcomed link's closes by host id, then reason. */
  private readonly hostCloses = new Map<string, Map<LinkCloseReason, number>>();
  private readonly results = new Map<string, Map<ResultTally, number>>();
  private readonly dead = new Map<string, Map<DeadLetterKind, number>>();

  linkClosed(reason: LinkCloseReason, phase: 'hello' | 'live', hostId: string | null): void {
    const k = `${reason} ${phase}`;
    this.closes.set(k, (this.closes.get(k) ?? 0) + 1);
    if (phase === 'live' && hostId !== null && this.kept(hostId)) bump(this.hostCloses, hostId, reason);
  }

  result(hostId: string, outcome: ResultOutcome | null): void {
    if (this.kept(hostId)) bump(this.results, hostId, outcome ?? 'unacked');
  }

  deadLetter(hostId: string, kept: DeadLetterKind): void {
    if (this.kept(hostId)) bump(this.dead, hostId, kept);
  }

  /** The review's low 2: a revoked host's counts let go (its series are not written either). */
  forget(hostId: string): void {
    this.hostCloses.delete(hostId);
    this.results.delete(hostId);
    this.dead.delete(hostId);
  }

  /** How many hosts the book holds counts for (the tests' view of its bound). */
  hostsHeld(): number {
    return new Set([...this.hostCloses.keys(), ...this.results.keys(), ...this.dead.keys()]).size;
  }

  private kept(hostId: string): boolean {
    return !(this.opts.revoked?.(hostId) ?? false);
  }

  /** The closes counted for `reason` in `phase`, every host's. */
  closesOf(reason: LinkCloseReason, phase: 'hello' | 'live'): number { return this.closes.get(`${reason} ${phase}`) ?? 0; }
  /** A host's welcomed links' closes for `reason`. */
  hostClosesOf(hostId: string, reason: LinkCloseReason): number { return this.hostCloses.get(hostId)?.get(reason) ?? 0; }
  resultsOf(hostId: string, tally: ResultTally): number { return this.results.get(hostId)?.get(tally) ?? 0; }
  deadLettersOf(hostId: string, kept: DeadLetterKind): number { return this.dead.get(hostId)?.get(kept) ?? 0; }
}

function bump<K>(book: Map<string, Map<K, number>>, hostId: string, key: K): void {
  let m = book.get(hostId);
  if (!m) book.set(hostId, (m = new Map()));
  m.set(key, (m.get(key) ?? 0) + 1);
}

/** A label value as Prometheus' text format escapes it (a host's `version` is `[A-Za-z0-9._+-]` already: belt and braces). */
const esc = (v: string): string => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');

/**
 * SA-46b: `/metrics`' host lines at `now` (the series in the header above; `deploy/README.md` "Operations" lists them):
 * `s2u_central_hosts_validated`; per unrevoked host its one `s2u_central_host_state{host,state}` (the first reason of
 * `Directory.hostViews`), `s2u_central_host_info{host,region,release}` (`release` the host's reported one, empty while
 * down), its link closes, result outcomes and dead letters (every label, zeros too), its ignored reports' games; per host
 * with a live link its games, free games, claimed and allowed caps, digests that differ, seconds since heard, and its
 * outbox when it reports one; then the route's refusals and unwelcomed sockets by share (with a route), every close by
 * reason and phase, and (LATER 252) `s2u_central_placements_refused_total{why}`, every why, zeros too.
 */
export function hostMetricsLines(
  directory: Pick<Directory, 'hostViews'>, placement: Pick<Placement, 'ignoredCount' | 'refusedCount'>, counters: HostCounters, route: Pick<ControlRoute, 'stats'> | null, now: number,
): string[] {
  const views = directory.hostViews(now).filter((v) => HOST_NAME.test(v.name));   // a name the list refuses: never a label
  const lines: string[] = [`s2u_central_hosts_validated ${views.length}`];
  lines.push(`s2u_central_hosts_update_draining ${views.filter((v) => v.state === 'update').length}`);   // RELEASE-DRAIN
  for (const v of views) {
    const host = `host="${esc(v.name)}"`;
    lines.push(`s2u_central_host_state{${host},state="${v.state}"} 1`);
    lines.push(`s2u_central_host_info{${host},region="${esc(v.region)}",release="${esc(v.live?.version ?? '')}"} 1`);
    if (v.live) {
      const l = v.live;
      lines.push(
        `s2u_central_host_games{${host}} ${l.games}`, `s2u_central_host_free_games{${host}} ${l.free}`,
        `s2u_central_host_cap_claimed{${host}} ${l.capClaimed}`, `s2u_central_host_cap_allowed{${host}} ${l.capAllowed}`,
        `s2u_central_host_digests_differ{${host}} ${l.digestsDiffer}`, `s2u_central_host_heard_age_seconds{${host}} ${l.heardAgeMs / 1000}`,
      );
      if (l.outbox !== null) lines.push(`s2u_central_host_outbox{${host}} ${l.outbox}`);
    }
    lines.push(`s2u_central_host_ignored_games{${host}} ${placement.ignoredCount(v.hostId)}`);
    for (const reason of LINK_CLOSE_REASONS) lines.push(`s2u_central_host_link_closes_total{${host},reason="${reason}"} ${counters.hostClosesOf(v.hostId, reason)}`);
    for (const outcome of RESULT_TALLIES) lines.push(`s2u_central_host_results_total{${host},outcome="${outcome}"} ${counters.resultsOf(v.hostId, outcome)}`);
    for (const kept of DEAD_LETTER_KINDS) lines.push(`s2u_central_host_dead_letters_total{${host},kept="${kept}"} ${counters.deadLettersOf(v.hostId, kept)}`);
  }
  if (route) {
    const s = route.stats();
    lines.push(
      `s2u_central_control_upgrades_refused_total{share="known"} ${s.refusedKnown}`,
      `s2u_central_control_upgrades_refused_total{share="unknown"} ${s.refusedUnknown}`,
      `s2u_central_control_upgrades_refused_total{share="closed"} ${s.refusedClosed}`,
      `s2u_central_control_unwelcomed{share="known"} ${s.known}`,
      `s2u_central_control_unwelcomed{share="unknown"} ${s.unwelcomed}`,
    );
  }
  for (const reason of LINK_CLOSE_REASONS) for (const phase of PHASES) lines.push(`s2u_central_control_closes_total{reason="${reason}",phase="${phase}"} ${counters.closesOf(reason, phase)}`);
  for (const why of PLACEMENT_REFUSALS) lines.push(`s2u_central_placements_refused_total{why="${why}"} ${placement.refusedCount(why)}`);   // LATER 252
  return lines;
}
