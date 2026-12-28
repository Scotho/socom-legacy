import { BlockList, isIP } from 'node:net';

/**
 * SA-7g FORWARDED-FROM-A-FRONT (the server split, `docs/plans/2026-10-17-server-split.md`): **the trusted fronts** -- the
 * peers whose `X-Forwarded-For` is the client's word: the loopback (a proxy on the box: the nightly's nginx, cloudflared,
 * a host's door to its match processes), plus the ranges the operator names (`TRUSTED_PROXIES`, set once at start with
 * `setTrustedFronts`: compose's bridge network). From any other peer the header is a client's own and `clientAddress`
 * (`server.ts`) reads the peer. The CIDR grammar is here, in `match`, and the door (`host/src/doorAddress.ts`) and central
 * (`central/src/hostAddresses.ts`) import it, so every per-address limit reads one rule. **Product track, an
 * adaptation** (OT.R26, OT.R27): no original had a proxy in front.
 */

/**
 * Cloudflare's published edge ranges, as the agent knew them on `CLOUDFLARE_RANGES_AS_OF`: the lists at
 * `https://www.cloudflare.com/ips-v4` and `https://www.cloudflare.com/ips-v6` (also `https://api.cloudflare.com/client/v4/ips`).
 * **Not fetched**: reading them is a connection to a server not ours (AGENTS.md, "Boundaries"), so the owner checks the
 * table against the published lists before any host goes live (HUMAN_TASKS H254). Moved here from the door
 * (`host/src/doorAddress.ts`, which imports and re-exports it; an operator replaces the door's copy with
 * `DOOR_CLOUDFLARE_RANGES`) by the acd4f474c5 review, block 4, so central reads the same table. The table is the
 * addresses of Cloudflare's edge, the proxy a request to a host behind Cloudflare arrives through. An edge's address
 * stands for every player behind it: where the front's header with the player's own address is missing, the edge's is
 * the address recorded, and it is the same for all of them, so it names no one player.
 */
export const CLOUDFLARE_RANGES: readonly string[] = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18',
  '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13',
  '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32',
];

/** The day `CLOUDFLARE_RANGES` was written (H254: the owner's check dates it again). */
export const CLOUDFLARE_RANGES_AS_OF = '2026-10-18';

/** The fronts always trusted: the loopback (a proxy on the box; the box's own requests). */
export const LOOPBACK_FRONTS: readonly string[] = ['127.0.0.0/8', '::1/128'];

/** An address as a socket or a header gives it, normalised (an IPv4-mapped IPv6 address as its IPv4), or null if none. */
export function normaliseIp(v: string | undefined): string | null {
  if (v === undefined) return null;
  const t = v.trim();
  const m = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i.exec(t);
  const a = m ? m[1]! : t;
  return isIP(a) === 0 ? null : a;
}

/**
 * A list of CIDRs (or bare addresses, as /32 or /128), separated by commas or white space, as the settings write them
 * (`TRUSTED_PROXIES`, `DOOR_TRUSTED_PROXIES`, `DOOR_CLOUDFLARE_RANGES`). Unset or blank: none. An entry that is not one
 * throws `entry <n> is not a CIDR range` (n counted from 1 over the non-empty entries), and the caller prefixes its
 * setting's name. Never the entry's text: an address or range reaches
 * no log line, error text or reply, even the operator's own configured one.
 */
export function parseCidrs(text: string | undefined): string[] {
  const out: string[] = [];
  const entries = (text ?? '').split(/[\s,]+/).filter((e) => e !== '');
  for (const [i, entry] of entries.entries()) {
    const [ip, prefix, extra] = entry.split('/');
    const family = isIP(ip ?? '');
    const max = family === 4 ? 32 : 128;
    const bits = prefix === undefined ? max : /^\d{1,3}$/.test(prefix) ? Number(prefix) : NaN;
    if (family === 0 || extra !== undefined || !(bits >= 0 && bits <= max)) throw new Error(`entry ${i + 1} is not a CIDR range`);
    out.push(`${ip}/${bits}`);
  }
  return out;
}

/** A `BlockList` over CIDRs the grammar has read. */
export function cidrList(cidrs: readonly string[]): BlockList {
  const list = new BlockList();
  for (const c of cidrs) {
    const [ip, bits] = c.split('/') as [string, string];
    list.addSubnet(ip, Number(bits), isIP(ip) === 4 ? 'ipv4' : 'ipv6');
  }
  return list;
}

let named: string[] = [];
let fronts = cidrList(LOOPBACK_FRONTS);

/** The operator's fronts beside the loopback (`TRUSTED_PROXIES`), once at start; each entry the grammar's, or it throws. */
export function setTrustedFronts(cidrs: readonly string[]): void {
  const parsed = parseCidrs(cidrs.join(','));
  named = parsed;
  fronts = cidrList([...LOOPBACK_FRONTS, ...parsed]);
}

const loopback = cidrList(LOOPBACK_FRONTS);

/**
 * Where a bound address sits, in words with no address in them: a
 * start line says this and the port, never the host (the operator's own `HOST` / `DOOR_HOST`). `loopback` only for an
 * address in `LOOPBACK_FRONTS` (a dual-stack `::ffff:` IPv4 as its IPv4); anything else -- the wildcard, a public or
 * private address, a name such as `localhost` (which may resolve off it), none -- is `off the loopback`.
 */
export function bindScope(address: string | undefined): 'loopback' | 'off the loopback' {
  const ip = normaliseIp(address);
  return ip !== null && loopback.check(ip, isIP(ip) === 4 ? 'ipv4' : 'ipv6') ? 'loopback' : 'off the loopback';
}

/** Every trusted front: the loopback's, then the named ones. */
export function trustedFronts(): string[] {
  return [...LOOPBACK_FRONTS, ...named];
}

/** Whether a socket's peer is a trusted front (its `X-Forwarded-For` read; a dual-stack `::ffff:` IPv4 as its IPv4). */
export function peerIsFront(peer: string | undefined): boolean {
  const ip = normaliseIp(peer);
  return ip !== null && fronts.check(ip, isIP(ip) === 4 ? 'ipv4' : 'ipv6');
}
