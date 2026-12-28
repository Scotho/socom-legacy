import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { clientAddress, refuseUpgrade, type UpgradeOwner } from '../../match/src/server';
import { CONTROL_PATH, controlLinkServer, type CentralLinkOptions } from './controlLink';
import { knownAddress, knownHosts, limitAddressKey } from './hostAddresses';

/**
 * SA-7c (the server split, `docs/plans/2026-10-17-server-split.md`; SA-6's owed wiring, the seat's ruling 8): the control
 * link's route on **central's own listener** -- the owner of `/hosts/control` (exactly that path) among the match server's
 * `upgrades`, handing the upgrade to `controlLinkServer`. #317's lesson, as the merge controller set it: the socket's
 * errors are held in the hand-over's own tick, before any await (the match server holds them too, `handOver`); a route
 * closed refuses with `refuseUpgrade` (503), never a bare end. `close` closes every link (`central stopping`) and the
 * clock. The batch review's F2: the sockets not yet welcomed are capped by count, an address's and in all, before the
 * handshake (`CONTROL_UNWELCOMED_*_ADAPTATION`), each refusal counted (`stats`) and its warn line written at most once a
 * `CONTROL_REFUSAL_LOG_WINDOW_MS_ADAPTATION` (as the placement's `IGNORED_REPORT_LOG_WINDOW_MS`). **Product track, an
 * adaptation.**
 *
 * SA-7f CONTROL-PREAUTH-SHARE: those caps were one count every link shared, so 16 addresses holding 4 sockets each (never a
 * hello) kept a validated host out until they aged out, and re-opened. A host that lists its own addresses (`host add
 * --address`, `HostRecord.addresses`) now connects on a **known share** -- `CONTROL_KNOWN_PER_HOST_ADAPTATION` sockets an
 * address for each unrevoked host whose range holds it, outside the unknown share's count and its total. The address
 * matched is the TCP peer's, or under `TRUST_PROXY` the forwarded one only when that peer is the loopback (`knownAddress`):
 * a client reaching central directly cannot claim a listed address by a header. A flood from inside a listed range holds
 * at most its few slots an address, and at most that host's own total (`CONTROL_KNOWN_TOTAL_FACTOR_ADAPTATION`): the other
 * listed hosts' totals are their own. A listed range is narrow and public unless allowed (`parseHostAddress`). List a
 * host's own address, never a front's (SA-12's operator guide). A host listing none shares the caps as before.
 */

/**
 * An adaptation (the batch review's F2): the most `/hosts/control` sockets one address (`limitAddressKey`) may hold before their links are
 * welcomed. A host is one link (a reconnect replaces it); four leaves room for a restart's overlap and a retry.
 */
export const CONTROL_UNWELCOMED_PER_ADDRESS_ADAPTATION = 4;

/**
 * An adaptation (the batch review's F2): the most unwelcomed `/hosts/control` sockets in all. Validated hosts are few (the
 * owner adds each by hand, SA-5); sixty-four is many times their number reconnecting at once after central's restart.
 */
export const CONTROL_UNWELCOMED_TOTAL_ADAPTATION = 64;

/**
 * An adaptation (SA-7f): the unwelcomed `/hosts/control` sockets an address on the known share may hold, for each unrevoked
 * host listing a range that holds it (two hosts behind one address: twice). Four, the unknown share's per-address reason: a
 * host is one link, with room for a restart's overlap and a retry.
 */
export const CONTROL_KNOWN_PER_HOST_ADAPTATION = 4;

/**
 * An adaptation (SA-7f's review F1 b, re-check F2): each listed host's own total on the known share is
 * `CONTROL_KNOWN_PER_HOST_ADAPTATION` x this factor -- twice what one host needs at once (one link, with a restart's
 * overlap and a retry), so a host on two addresses still fits, while a flood spread over a listed range's addresses
 * stops at that host's total.
 */
export const CONTROL_KNOWN_TOTAL_FACTOR_ADAPTATION = 2;

/** An adaptation: the refusals' warn line, at most once a window, naming how many it held back. One minute. */
export const CONTROL_REFUSAL_LOG_WINDOW_MS_ADAPTATION = 60_000;

/** The route's bounds and its address rule; each the named constant unless a test (or main) hands its own. */
export interface ControlRouteLimits {
  perAddress?: number;
  total?: number;
  /** SA-7f: the known share's sockets an address may hold, per listed host (`CONTROL_KNOWN_PER_HOST_ADAPTATION`). */
  knownPerHost?: number;
  /** `TRUST_PROXY`: the client's address read as the match server reads it (`clientAddress`). */
  trustProxy?: boolean;
  log?: (line: Record<string, unknown>) => void;
  now?: () => number;
}

export interface ControlRoute {
  /** The match server's `upgrades` owner for `CONTROL_PATH`. */
  hook: UpgradeOwner;
  /**
   * The unwelcomed sockets now (the unknown share's, and SA-7f's known share's), and the refusals so far (`refused`: the
   * caps', both shares). SA-46b: the refusals by share -- the known's, the unknown's, and the route's once closed.
   */
  stats(): { unwelcomed: number; known: number; refused: number; refusedKnown: number; refusedUnknown: number; refusedClosed: number };
  /** Every link closed, the route refusing from now on. */
  close(): void;
}

const UNAVAILABLE = 'HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n';

export function controlRoute(opts: CentralLinkOptions, limits: ControlRouteLimits = {}): ControlRoute {
  const server = controlLinkServer(opts);
  const perAddress = limits.perAddress ?? CONTROL_UNWELCOMED_PER_ADDRESS_ADAPTATION;
  const total = limits.total ?? CONTROL_UNWELCOMED_TOTAL_ADAPTATION;
  const knownPerHost = limits.knownPerHost ?? CONTROL_KNOWN_PER_HOST_ADAPTATION;
  const now = limits.now ?? Date.now;
  const byAddress = new Map<string, number>();
  const knownByAddress = new Map<string, number>();     // SA-7f: the known share, by the matched address
  const knownByHost = new Map<string, number>();        // SA-7f re-check F2: the known share, by the host it is charged to
  let unwelcomed = 0;
  let known = 0;
  let refused = 0;
  const refusedBy = { known: 0, unknown: 0, closed: 0 };   // SA-46b: by share, and the closed route's
  let loggedAt: number | null = null;
  let suppressed = 0;
  let closed = false;

  const warn = (address: string, share: 'known' | 'unknown'): void => {
    const t = now();
    if (loggedAt !== null && t - loggedAt < CONTROL_REFUSAL_LOG_WINDOW_MS_ADAPTATION) { suppressed++; return; }
    limits.log?.({ level: 'warn', msg: 'control link refused: too many unwelcomed sockets', address, share, unwelcomed, known, suppressed });
    loggedAt = t;
    suppressed = 0;
  };
  const refuse = (socket: Duplex, address: string, share: 'known' | 'unknown'): true => {
    refused++;
    refusedBy[share]++;
    warn(address, share);
    refuseUpgrade(socket, UNAVAILABLE);
    return true;
  };

  return {
    hook: (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      if (req.url !== CONTROL_PATH) return false;
      socket.on('error', () => socket.destroy());
      if (closed) {
        refusedBy.closed++;                              // SA-46b: counted apart (not in `refused`, as before)
        refuseUpgrade(socket, UNAVAILABLE);
        return true;
      }
      const trustProxy = limits.trustProxy === true;
      const address = clientAddress(req.headers['x-forwarded-for'], req.socket.remoteAddress, trustProxy);
      // SA-7f: a listed host's address connects on the known share (the forwarded address only from a loopback peer)
      const at = knownAddress({ peer: req.socket.remoteAddress, forwarded: address, trustProxy });
      const holding = knownHosts(opts.directory.list()).holding(at);
      const hosts = holding.length;
      const share = hosts > 0 ? 'known' : 'unknown';
      let charged: string | null = null;                 // re-check F2: the listed host whose own total this socket takes
      const counts = hosts > 0 ? knownByAddress : byAddress;
      const key = hosts > 0 ? at : limitAddressKey(address);   // the log and the refusal keep the address itself
      if (hosts > 0) {
        if ((knownByAddress.get(at) ?? 0) >= hosts * knownPerHost) return refuse(socket, at, share);
        // review F1 b, re-check F2: each listed host's own total, so a flood inside one host's range leaves the others'
        charged = holding.find((h) => (knownByHost.get(h) ?? 0) < knownPerHost * CONTROL_KNOWN_TOTAL_FACTOR_ADAPTATION) ?? null;
        if (charged === null) return refuse(socket, at, share);
        knownByHost.set(charged, (knownByHost.get(charged) ?? 0) + 1);
        known++;
      } else {
        if (unwelcomed >= total || (byAddress.get(key) ?? 0) >= perAddress) return refuse(socket, address, share);
        unwelcomed++;
      }
      counts.set(key, (counts.get(key) ?? 0) + 1);
      let counted = true;
      // Out of the count once: at the link's welcome, or at the socket's close (a handshake refused, a link that never
      // said hello, the hello wait's close).
      const leave = (): void => {
        if (!counted) return;
        counted = false;
        if (share === 'known') known--; else unwelcomed--;
        if (charged !== null) {
          const h = (knownByHost.get(charged) ?? 1) - 1;
          if (h > 0) knownByHost.set(charged, h); else knownByHost.delete(charged);
        }
        const n = (counts.get(key) ?? 1) - 1;
        if (n > 0) counts.set(key, n); else counts.delete(key);
      };
      socket.once('close', leave);
      server.upgrade(req, socket, head, leave);
      return true;
    },
    stats: () => ({ unwelcomed, known, refused, refusedKnown: refusedBy.known, refusedUnknown: refusedBy.unknown, refusedClosed: refusedBy.closed }),
    close: () => {
      if (closed) return;
      closed = true;
      server.close();
    },
  };
}
