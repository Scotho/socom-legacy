import { BlockList, isIP } from 'node:net';
import { normaliseIp, parseCidrs, peerIsFront } from '../../match/src/trustedFronts';
import type { HostRecord } from './directory';

/**
 * SA-7f CONTROL-PREAUTH-SHARE (the server split, `docs/plans/2026-10-17-server-split.md`): a validated host's own addresses
 * -- the ranges `host add --address` lists on its record (`HostRecord.addresses`) -- and the address central matches them
 * against before a control link is welcomed (`controlRoute`'s known share). The CIDR grammar and the trusted fronts are
 * `match`'s (`match/src/trustedFronts.ts`, SA-7g), the door's too: one rule for all. **Product track, an adaptation** (OT.R26, OT.R27): no original had
 * community hosts.
 */

/**
 * An adaptation (SA-7f's review F1 a): the widest range a host may list -- a /24 of IPv4, a /48 of IPv6. A host is one
 * machine (or one site's few); a wider range would hand every address in it a known slot, undoing the unknown share's bound
 * (`0.0.0.0/0` would make every client known).
 */
export const HOST_ADDRESS_NARROWEST_PREFIX_ADAPTATION = { ipv4: 24, ipv6: 48 } as const;

/**
 * SA-7f's review F1 c: the ranges no host is listed by unless `--allow-private` -- the loopback, the private ranges,
 * link-local, IPv6 unique-local. A front's address lives there (a compose bridge, the box's own
 * proxy), and listing a front would make every client behind it known; the local stack, whose host IS on the loopback,
 * passes the flag.
 */
const PRIVATE = (() => {
  const list = new BlockList();
  for (const [ip, bits, family] of [
    ['0.0.0.0', 8, 'ipv4'], ['10.0.0.0', 8, 'ipv4'], ['127.0.0.0', 8, 'ipv4'],
    ['169.254.0.0', 16, 'ipv4'], ['172.16.0.0', 12, 'ipv4'], ['192.168.0.0', 16, 'ipv4'],
    ['::', 128, 'ipv6'], ['::1', 128, 'ipv6'], ['fc00::', 7, 'ipv6'], ['fe80::', 10, 'ipv6'],
  ] as const) list.addSubnet(ip, bits, family);
  return list;
})();

/**
 * One address or range as `host add --address` gives it: a CIDR kept, a bare address its /32 or /128. Throws, saying why:
 * not one, wider than `HOST_ADDRESS_NARROWEST_PREFIX_ADAPTATION`, or (without `allowPrivate`) a private range -- never
 * the text given (the ad6e4de827 review's close: no address in an error text, even the operator's own;
 * `hostAddressList` names the entry's position).
 */
export function parseHostAddress(text: string, opts: { allowPrivate?: boolean } = {}): string {
  const t = text.trim();
  let parsed: string[] = [];
  try { parsed = /[\s,]/.test(t) ? [] : parseCidrs(t); } catch { parsed = []; }
  if (parsed.length !== 1) throw new Error('the address given is not an IPv4 or IPv6 address or a CIDR range');
  let cidr = parsed[0]!;
  const [given, prefix] = cidr.split('/') as [string, string];
  let bits = Number(prefix);
  let family: 'ipv4' | 'ipv6' = isIP(given) === 4 ? 'ipv4' : 'ipv6';
  // SA-7f's re-check F1: a range is judged by its network address, and IPv6 space over IPv4 (Node's BlockList matches an
  // IPv4 peer against IPv4-mapped space) is read as the IPv4 range it is, or refused.
  let network: string;
  if (family === 'ipv4') {
    network = masked(given.split('.').map(Number), bits).join('.');
  } else {
    const bytes = ipv6Bytes(given);
    const net = masked(bytes, bits);
    const mapped = net.slice(0, 10).every((b) => b === 0) && net[10] === 0xff && net[11] === 0xff;
    const loopback = bits === 128 && net.every((b, i) => b === (i === 15 ? 1 : 0));
    if (mapped && bits >= 96) {                          // ::ffff:a.b.c.d/n -- the IPv4 range a.b.c.d/(n - 96)
      family = 'ipv4';
      bits -= 96;
      cidr = `${bytes.slice(12).join('.')}/${bits}`;
      network = masked(bytes.slice(12), bits).join('.');
    } else if (net[0] === 0 && !loopback && bits >= HOST_ADDRESS_NARROWEST_PREFIX_ADAPTATION.ipv6) {   // wider: "too wide" below
      throw new Error('a range in ::/8 -- the IPv4-compatible and IPv4-mapped space; list an IPv4 address as itself');
    } else {
      network = ipv6Text(net);
    }
  }
  const narrowest = HOST_ADDRESS_NARROWEST_PREFIX_ADAPTATION[family];
  if (bits < narrowest) throw new Error(`too wide -- a host lists its own address or a range of /${narrowest} or narrower`);
  if (!opts.allowPrivate && PRIVATE.check(network, family)) {
    throw new Error("a private, loopback or link-local range -- list the host's own public address (a front's is never listed), or pass --allow-private");
  }
  return cidr;
}

/** An address's bytes with all but the first `bits` bits cleared: its network address. */
function masked(bytes: readonly number[], bits: number): number[] {
  return bytes.map((b, i) => {
    const keep = Math.max(0, Math.min(8, bits - i * 8));
    return keep === 0 ? 0 : b & ((0xff << (8 - keep)) & 0xff);
  });
}

/** An IPv6 address's sixteen bytes (`isIP` has accepted it; an embedded IPv4 tail read as its two groups). */
function ipv6Bytes(ip: string): number[] {
  const tail = /^(.*:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(ip);
  const text = tail
    ? `${tail[1]}${((Number(tail[2]) << 8) | Number(tail[3])).toString(16)}:${((Number(tail[4]) << 8) | Number(tail[5])).toString(16)}`
    : ip;
  const [head, rest] = text.includes('::') ? (text.split('::') as [string, string]) : [text, null];
  const h = head ? head.split(':') : [];
  const r = rest ? rest.split(':') : [];
  const groups = rest === null ? h : [...h, ...Array<string>(8 - h.length - r.length).fill('0'), ...r];
  return groups.flatMap((g) => { const n = parseInt(g, 16); return [n >> 8, n & 0xff]; });
}

/** Sixteen bytes as an IPv6 address's text (uncompressed; `BlockList` reads it). */
function ipv6Text(bytes: readonly number[]): string {
  const groups: string[] = [];
  for (let i = 0; i < 16; i += 2) groups.push(((bytes[i]! << 8) | bytes[i + 1]!).toString(16));
  return groups.join(':');
}

/**
 * LATER 381 (LATER 369's rule for IPv6): the key a per-address limit counts an address under -- an IPv4 address, a
 * dual-stack `::ffff:` one read as its IPv4, as itself; an IPv6 address as its /64, since one subscriber's /64
 * rotates freely. Anything else (not an address) is its own text.
 */
export function limitAddressKey(address: string): string {
  const a = address.trim();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(a);
  if (mapped) return mapped[1]!;
  if (isIP(a) !== 6) return a;
  const bytes = ipv6Bytes(a.replace(/%.*$/, ''));
  // IPv4-mapped however it is written (`::ffff:0102:0304` too): its IPv4 (the fix's review, F4).
  if (bytes.slice(0, 10).every((b) => b === 0) && bytes[10] === 0xff && bytes[11] === 0xff) return bytes.slice(12).join('.');
  return `${ipv6Text(masked(bytes, 64))}/64`;
}

/** The hosts whose listed ranges hold an address. */
export interface KnownHosts {
  /** How many unrevoked hosts list a range holding `address` (a dual-stack socket's `::ffff:` IPv4 read as its IPv4). */
  hostsAt(address: string): number;
  /** SA-7f's re-check F2: those hosts' ids, in the records' order (each host's own share of the known total). */
  holding(address: string): string[];
}

/** The matcher over the records' listed ranges: unrevoked hosts only; a host listing none holds no address. */
export function knownHosts(records: readonly HostRecord[]): KnownHosts {
  const lists: { hostId: string; list: BlockList }[] = [];
  for (const r of records) {
    if (r.revoked !== undefined || !r.addresses || r.addresses.length === 0) continue;
    const list = new BlockList();
    for (const cidr of r.addresses) {
      const [ip, bits] = parseHostAddress(cidr, { allowPrivate: true }).split('/') as [string, string];   // as stored: add judged it
      list.addSubnet(ip, Number(bits), isIP(ip) === 4 ? 'ipv4' : 'ipv6');
    }
    lists.push({ hostId: r.hostId, list });
  }
  const holding = (address: string): string[] => {
    const ip = normaliseIp(address);
    if (ip === null) return [];
    const family = isIP(ip) === 4 ? 'ipv4' : 'ipv6';
    return lists.filter((l) => l.list.check(ip, family)).map((l) => l.hostId);
  };
  return { holding, hostsAt: (address) => holding(address).length };
}

/**
 * The address a known range is matched against: under `TRUST_PROXY` the forwarded one (`forwarded`: the match server's
 * `clientAddress`, the last `X-Forwarded-For` entry) **only when the TCP peer is a trusted front** -- the loopback, or a
 * range in `TRUSTED_PROXIES` (SA-7g: compose's bridge, `match/src/trustedFronts.ts`); from any other peer the peer itself,
 * so a client reaching central directly cannot claim a listed host's address by a header. Without `TRUST_PROXY`, always
 * the peer.
 */
export function knownAddress(o: { peer: string | undefined; forwarded: string; trustProxy: boolean }): string {
  const peer = normaliseIp(o.peer) ?? (o.peer ?? '').trim();
  if (!o.trustProxy || !peerIsFront(o.peer)) return peer;
  return normaliseIp(o.forwarded) ?? peer;
}
