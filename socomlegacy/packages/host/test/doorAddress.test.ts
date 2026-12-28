import { describe, expect, it } from 'vitest';
import {
  CLOUDFLARE_RANGES, CLOUDFLARE_RANGES_AS_OF, DOOR_LOOPBACK_FRONTS, addressRule, cloudflareRanges, doorAddress, parseCidrs,
} from '../src/doorAddress';
import { edgeIn, edgeIn6 } from './helpers/edges';

/**
 * SA-7b (the server split, SA.R15 as corrected 2026-10-18; product track, an adaptation): the door's client address.
 * A header is read only from a trusted front (the loopback, `DOOR_TRUSTED_PROXIES`); `CF-Connecting-IP` only when the
 * edge the front names is one of Cloudflare's (`CLOUDFLARE_RANGES`, dated, H254), or when a trusted front sends it with
 * no `X-Forwarded-For` (the tunnel, `deploy/nightly/nginx.conf:61-66`'s way). Documentation addresses throughout
 * (RFC 5737, RFC 3849), and Cloudflare's own ranges for its edges.
 */

const EDGE = edgeIn(0);
const EDGE_B = edgeIn(11, 1);
const EDGE_C = edgeIn(10, 1);

const rule = addressRule({ fronts: DOOR_LOOPBACK_FRONTS, cloudflare: CLOUDFLARE_RANGES });
const at = (peer: string | undefined, xff?: string | string[], cf?: string | string[]): string => doorAddress({ peer, xff, cf }, rule);

describe('SA-7b: the door reads the client address', () => {
  it('Caddy on the grey cloud: the hop Caddy wrote is the client; a spoofed CF-Connecting-IP from it is ignored', () => {
    expect(at('127.0.0.1', '203.0.113.9')).toBe('203.0.113.9');
    expect(at('127.0.0.1', '203.0.113.9', '198.51.100.1')).toBe('203.0.113.9');
    // A client's own entries come before the front's: only the last is read.
    expect(at('127.0.0.1', '198.51.100.1, 203.0.113.9', '198.51.100.1')).toBe('203.0.113.9');
    expect(at('127.0.0.1', ['198.51.100.1', '203.0.113.9'])).toBe('203.0.113.9');
  });

  it('Caddy on the orange cloud: the hop is a Cloudflare edge, so CF-Connecting-IP is the client', () => {
    expect(at('127.0.0.1', `192.0.2.1, ${EDGE}`, '198.51.100.1')).toBe('198.51.100.1');
    expect(at('127.0.0.1', edgeIn6(1), '2001:db8::7')).toBe('2001:db8::7');
    expect(at('::1', EDGE_B, '198.51.100.1')).toBe('198.51.100.1');
    // An edge with no CF header (or a malformed one): the edge, as the front wrote it.
    expect(at('127.0.0.1', EDGE)).toBe(EDGE);
    expect(at('127.0.0.1', EDGE, '198.51.100.1, 198.51.100.2')).toBe(EDGE);
  });

  it('the tunnel: cloudflared on the loopback; the client Cloudflare appended, or CF-Connecting-IP with no X-Forwarded-For', () => {
    expect(at('127.0.0.1', '198.51.100.1', '198.51.100.1')).toBe('198.51.100.1');
    expect(at('127.0.0.1', undefined, '198.51.100.1')).toBe('198.51.100.1');
    expect(at('::ffff:127.0.0.1', undefined, '198.51.100.1')).toBe('198.51.100.1');
  });

  it('a request from the box itself: the peer', () => {
    expect(at('127.0.0.1')).toBe('127.0.0.1');
    expect(at('::ffff:127.0.0.1')).toBe('127.0.0.1');
    expect(at('::1')).toBe('::1');
  });

  it('a peer that is no trusted front: no header is read', () => {
    expect(at('203.0.113.50', '198.51.100.1', '198.51.100.2')).toBe('203.0.113.50');
    expect(at('::ffff:203.0.113.50', EDGE, '198.51.100.2')).toBe('203.0.113.50');
    const direct = addressRule({ fronts: [], cloudflare: CLOUDFLARE_RANGES });
    expect(doorAddress({ peer: '127.0.0.1', xff: '203.0.113.9', cf: '198.51.100.1' }, direct)).toBe('127.0.0.1');
    // A door Cloudflare reaches directly (no front): the edge is the peer, and its CF-Connecting-IP is the client.
    expect(at(EDGE_C, undefined, '198.51.100.1')).toBe('198.51.100.1');
  });

  it('a configured front (DOOR_TRUSTED_PROXIES: a compose network) is trusted as the loopback is', () => {
    const compose = addressRule({ fronts: [...DOOR_LOOPBACK_FRONTS, ...parseCidrs('192.0.2.0/24')], cloudflare: CLOUDFLARE_RANGES });
    expect(doorAddress({ peer: '192.0.2.3', xff: '203.0.113.9', cf: undefined }, compose)).toBe('203.0.113.9');
    expect(doorAddress({ peer: '198.51.100.3', xff: '203.0.113.9', cf: undefined }, compose)).toBe('198.51.100.3');
  });

  it('a malformed last hop from a front is no address: the peer, and the CF header is not taken in its place', () => {
    expect(at('127.0.0.1', 'not-an-ip', '198.51.100.1')).toBe('127.0.0.1');
    expect(at('127.0.0.1', '203.0.113.9:4444', '198.51.100.1')).toBe('127.0.0.1');
    expect(at('127.0.0.1', ', ', '198.51.100.1')).toBe('198.51.100.1');           // no entry at all: as absent
    expect(at('127.0.0.1', undefined, 'garbage')).toBe('127.0.0.1');
    expect(at('127.0.0.1', undefined, ['198.51.100.1', '198.51.100.2'])).toBe('127.0.0.1');
    expect(at(undefined)).toBe('');
  });
});

describe('SA-7b: the ranges and the fronts', () => {
  it('Cloudflare\'s table is dated, every entry a CIDR, IPv4 and IPv6 (H254: checked by the owner)', () => {
    expect(CLOUDFLARE_RANGES_AS_OF).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(CLOUDFLARE_RANGES.length).toBe(22);
    expect(parseCidrs(CLOUDFLARE_RANGES.join(','))).toEqual([...CLOUDFLARE_RANGES]);
    expect(CLOUDFLARE_RANGES.filter((r) => r.includes(':')).length).toBe(7);
  });

  it('parseCidrs: CIDRs and bare addresses, separated by commas or spaces; junk throws, naming the entry by index, never its text', () => {
    expect(parseCidrs(undefined)).toEqual([]);
    expect(parseCidrs('')).toEqual([]);
    expect(parseCidrs(' 192.0.2.0/24, 203.0.113.1  2001:db8::/32 ')).toEqual(['192.0.2.0/24', '203.0.113.1/32', '2001:db8::/32']);
    expect(() => parseCidrs('192.0.2.0/33')).toThrow(/^entry 1 is not a CIDR range$/);
    expect(() => parseCidrs('192.0.2.0/24 192.0.2.0/33')).toThrow(/^entry 2 is not a CIDR range$/);  // the whole text: no entry echoed
    expect(() => parseCidrs('2001:db8::/129')).toThrow();
    expect(() => parseCidrs('192.0.2.0/24, example.com')).toThrow(/^entry 2 is not a CIDR range$/);
    expect(() => parseCidrs('192.0.2.0/x')).toThrow();
  });

  it('DOOR_CLOUDFLARE_RANGES replaces the table when set; unset or empty keeps it', () => {
    expect(cloudflareRanges(undefined)).toEqual(CLOUDFLARE_RANGES);
    expect(cloudflareRanges('  ')).toEqual(CLOUDFLARE_RANGES);
    const own = cloudflareRanges('198.51.100.0/24');
    expect(own).toEqual(['198.51.100.0/24']);
    const r = addressRule({ fronts: DOOR_LOOPBACK_FRONTS, cloudflare: own });
    expect(doorAddress({ peer: '127.0.0.1', xff: '198.51.100.7', cf: '203.0.113.9' }, r)).toBe('203.0.113.9');
    expect(doorAddress({ peer: '127.0.0.1', xff: EDGE, cf: '203.0.113.9' }, r)).toBe(EDGE);   // no longer an edge
    expect(() => cloudflareRanges('nope')).toThrow();
  });
});
