import { BlockList, isIP } from 'node:net';
import { CLOUDFLARE_RANGES, CLOUDFLARE_RANGES_AS_OF, LOOPBACK_FRONTS, normaliseIp, parseCidrs } from '../../match/src/trustedFronts';

/**
 * SA-7b (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R15 as corrected 2026-10-18; H254): **the door's
 * client address** -- the key of the vote ban and of every per-address flood limit, so it must be the player's and never
 * a proxy's (`deploy/README.md`'s orange-cloud warning, "Steps" 4). **Product track, an adaptation** (OT.R27): no original
 * had community hosts; nothing the game does changes.
 *
 * The rule, the same for both of SA.R15's forms:
 * 1. A peer that is **no trusted front** (`fronts`: the loopback, plus the operator's `DOOR_TRUSTED_PROXIES` for a compose
 *    network) is the address; no header is read.
 * 2. From a trusted front, the **last** `X-Forwarded-For` entry is the hop the front names -- Caddy's own peer (Caddy 2.5
 *    and later replaces the header for a peer it does not trust), or under the tunnel the client Cloudflare appended. A
 *    client's own entries only ever come before it (`packages/match/src/server.ts:388-401` reads it so). A malformed last
 *    entry is no address: the peer. No `X-Forwarded-For` at all but a valid `CF-Connecting-IP`: the tunnel's
 *    `cloudflared`, read as `deploy/nightly/nginx.conf:61-66` reads it. Neither: a request from the box itself, the peer.
 * 3. When that hop is one of **Cloudflare's edges** (`CLOUDFLARE_RANGES`, or `DOOR_CLOUDFLARE_RANGES`), a valid
 *    `CF-Connecting-IP` is the client (Caddy behind the orange cloud). From any other hop the header is a client's own
 *    and is ignored.
 */

/**
 * Cloudflare's published edge ranges (`CLOUDFLARE_RANGES`, dated `CLOUDFLARE_RANGES_AS_OF`; H254: the owner checks the
 * table against the published lists before any host goes live): the table lives in `match` (`match/src/trustedFronts.ts`,
 * moved there by the acd4f474c5 review, block 4, so central reads the same one),
 * re-exported here under the door's names. An operator replaces it with `DOOR_CLOUDFLARE_RANGES` (`cloudflareRanges`)
 * meanwhile. Only a host behind Caddy on the orange cloud reads it.
 */
export { CLOUDFLARE_RANGES, CLOUDFLARE_RANGES_AS_OF };

/**
 * The fronts always trusted, the address normaliser and the CIDR grammar: SA-7g moved them into `match`
 * (`match/src/trustedFronts.ts`, one grammar for the door and the services, host -> match as everywhere); re-exported
 * here under the door's names.
 */
export { normaliseIp, parseCidrs };
export const DOOR_LOOPBACK_FRONTS: readonly string[] = LOOPBACK_FRONTS;

/** `DOOR_CLOUDFLARE_RANGES` (H254's override): set and not blank, it replaces the table; else `CLOUDFLARE_RANGES`. */
export function cloudflareRanges(env: string | undefined): readonly string[] {
  const own = parseCidrs(env);
  return own.length > 0 ? own : CLOUDFLARE_RANGES;
}

/** The rule's two lists, made once (`addressRule`). */
export interface AddressRule { fronts: BlockList; cloudflare: BlockList }

function blockList(cidrs: readonly string[]): BlockList {
  const list = new BlockList();
  for (const c of parseCidrs(cidrs.join(','))) {
    const [ip, bits] = c.split('/') as [string, string];
    list.addSubnet(ip, Number(bits), isIP(ip) === 4 ? 'ipv4' : 'ipv6');
  }
  return list;
}

/** The rule over its fronts (the loopback included only when listed) and its Cloudflare edges. */
export function addressRule(o: { fronts: readonly string[]; cloudflare: readonly string[] }): AddressRule {
  return { fronts: blockList(o.fronts), cloudflare: blockList(o.cloudflare) };
}

const inList = (list: BlockList, ip: string): boolean => list.check(ip, isIP(ip) === 4 ? 'ipv4' : 'ipv6');

/** Whether the socket's peer is a trusted front (its proxy headers are read). */
export function isTrustedFront(peer: string | undefined, rule: AddressRule): boolean {
  const p = normaliseIp(peer);
  return p !== null && inList(rule.fronts, p);
}

/** A single valid address from a header, or null (absent, repeated, a list, a port, junk). */
function single(v: string | string[] | undefined): string | null {
  return typeof v === 'string' ? normaliseIp(v) : null;
}

/**
 * SA-12b TUNNEL-FORM (SA.R15, SA.R25; the seat's answer Q1, 2026-10-18): **the door's front, an adaptation** -- what
 * stands between the players and the door. `caddy` (also unset or empty): the rule above, for Caddy on the shared
 * loopback, grey or orange cloud. `tunnel`: `cloudflared` on the shared loopback (`deploy/host/compose.yaml` sets it), where
 * only Cloudflare's edge reaches the door and the edge always writes `CF-Connecting-IP` -- so from a front that header is
 * read first, and a request from a front without a valid one is refused rather than keyed on the loopback
 * (`tunnelAddress`): a zone that strips the visitor's address, or a `cloudflared` that appends its own peer, would
 * otherwise put every player on one address, one socket cap and one vote ban.
 */
export const DOOR_FRONT_ADAPTATION = ['caddy', 'tunnel'] as const;
export type DoorFront = typeof DOOR_FRONT_ADAPTATION[number];

/** `DOOR_FRONT`: unset or empty is `caddy`; a value that is neither throws, naming the variable. */
export function doorFront(env: string | undefined): DoorFront {
  if (env === undefined || env === '') return 'caddy';
  if ((DOOR_FRONT_ADAPTATION as readonly string[]).includes(env)) return env as DoorFront;
  throw new Error(`DOOR_FRONT must be ${DOOR_FRONT_ADAPTATION.join(' or ')} (got '${env}')`);
}

/**
 * The request headers Cloudflare's edge adds, lower case, as its documentation names them (as the agent knew it on
 * `CLOUDFLARE_RANGES_AS_OF`; not fetched, and unmeasured through a real tunnel: the owner's check, the plan's SA-12b).
 * A request carrying any one came through the edge: under `tunnel` it never reads `/metrics`.
 */
export const CLOUDFLARE_REQUEST_HEADERS: readonly string[] = ['cf-connecting-ip', 'cf-ray', 'cf-visitor', 'cf-ipcountry', 'cdn-loop', 'cf-warp-tag-id', 'cf-connecting-ipv6', 'cf-pseudo-ipv4'];

/** Whether a request's headers carry any of Cloudflare's (`CLOUDFLARE_REQUEST_HEADERS`). */
export function carriesCloudflare(headers: Readonly<Record<string, string | string[] | undefined>>): boolean {
  return CLOUDFLARE_REQUEST_HEADERS.some((h) => headers[h] !== undefined);
}

/**
 * Under `tunnel`, where a request comes from: `edge` -- a front sent a valid `CF-Connecting-IP`, the address; `box` -- a
 * front sent no proxy header and none of Cloudflare's (the machine itself: its healthcheck, an operator's curl), the
 * peer; `peer` -- no trusted front, the peer and no header read (the rule's step 1). Null: a front sent a proxy's or
 * Cloudflare's header without a valid `CF-Connecting-IP` -- refused, never keyed on the loopback.
 */
export type TunnelAddress = { address: string; from: 'edge' | 'box' | 'peer' } | null;

export function tunnelAddress(h: { peer: string | undefined; xff: string | string[] | undefined; cf: string | string[] | undefined; cloudflare: boolean }, rule: AddressRule): TunnelAddress {
  const peer = normaliseIp(h.peer);
  if (peer === null) return { address: (h.peer ?? '').trim(), from: 'peer' };
  if (!inList(rule.fronts, peer)) return { address: peer, from: 'peer' };
  const cf = single(h.cf);
  if (cf !== null) return { address: cf, from: 'edge' };
  if (h.xff === undefined && h.cf === undefined && !h.cloudflare) return { address: peer, from: 'box' };
  return null;
}

/** The client's address by the rule (the module's comment): `peer` the socket's, `xff` and `cf` the request's headers. */
export function doorAddress(h: { peer: string | undefined; xff: string | string[] | undefined; cf: string | string[] | undefined }, rule: AddressRule): string {
  const peer = normaliseIp(h.peer);
  if (peer === null) return (h.peer ?? '').trim();
  const cf = single(h.cf);
  let edge = peer;
  if (inList(rule.fronts, peer)) {
    const entries = h.xff === undefined ? [] : (Array.isArray(h.xff) ? h.xff.join(',') : h.xff).split(',').map((e) => e.trim()).filter(Boolean);
    if (entries.length > 0) {
      const last = normaliseIp(entries.at(-1));
      if (last === null) return peer;
      edge = last;
    } else if (cf !== null) {
      return cf;
    }
  }
  return cf !== null && inList(rule.cloudflare, edge) ? cf : edge;
}
