import { afterEach, describe, expect, it } from 'vitest';
import type { IncomingMessage } from 'node:http';
import type { AssetSource } from '@s2u/archive';
import { MatchServer, clientAddress } from '../src/server';
import { LOOPBACK_FRONTS, bindScope, normaliseIp, parseCidrs, peerIsFront, setTrustedFronts, trustedFronts } from '../src/trustedFronts';
import { DOOR_LOOPBACK_FRONTS, normaliseIp as doorNormaliseIp, parseCidrs as doorParseCidrs } from '../../host/src/doorAddress';

/**
 * SA-7g FORWARDED-FROM-A-FRONT (the server split; product track, an adaptation): `X-Forwarded-For` is the client's word
 * only from a trusted front -- the loopback, or a range the operator names (`TRUSTED_PROXIES`, compose's bridge
 * network) -- the door's rule (`host/src/doorAddress.ts`, SA-7b), now one grammar in `match` that the door and central
 * import. From any other peer, the peer is the address: a client reaching the process directly cannot forge its address
 * for the request buckets, the socket caps, the vote ban or central's known share.
 */

afterEach(() => setTrustedFronts([]));

describe('SA-7g: clientAddress reads X-Forwarded-For only from a trusted front', () => {
  it('from the loopback (a front on the box), the last forwarded entry, as before', () => {
    expect(clientAddress('192.0.2.1, 198.51.100.7', '127.0.0.1', true)).toBe('198.51.100.7');
    expect(clientAddress('198.51.100.7', '::1', true)).toBe('198.51.100.7');
    expect(clientAddress('198.51.100.7', '::ffff:127.0.0.1', true)).toBe('198.51.100.7');
  });

  it('from a peer that is no front, the peer -- the header is a client\'s own', () => {
    expect(clientAddress('198.51.100.7', '203.0.113.5', true)).toBe('203.0.113.5');
    expect(clientAddress('127.0.0.1', '203.0.113.5', true)).toBe('203.0.113.5');
  });

  it('from a peer in TRUSTED_PROXIES (setTrustedFronts), the forwarded entry', () => {
    setTrustedFronts(['192.0.2.0/24']);
    expect(trustedFronts()).toEqual([...LOOPBACK_FRONTS, '192.0.2.0/24']);
    expect(clientAddress('198.51.100.7', '192.0.2.9', true)).toBe('198.51.100.7');
    expect(clientAddress('198.51.100.7', '203.0.113.5', true)).toBe('203.0.113.5');
    expect(peerIsFront('192.0.2.9')).toBe(true);
    expect(peerIsFront('::ffff:192.0.2.9')).toBe(true);
    expect(peerIsFront('203.0.113.5')).toBe(false);
    expect(peerIsFront(undefined)).toBe(false);
  });

  it('without TRUST_PROXY, never the header; with no header, the peer', () => {
    expect(clientAddress('198.51.100.7', '127.0.0.1', false)).toBe('127.0.0.1');
    expect(clientAddress(undefined, '127.0.0.1', true)).toBe('127.0.0.1');
  });
});

describe('SA-7g: the CIDR grammar lives in match; the door\'s names are the same functions', () => {
  it('the door re-exports the grammar and the loopback fronts unchanged', () => {
    expect(doorNormaliseIp).toBe(normaliseIp);
    expect(doorParseCidrs).toBe(parseCidrs);
    expect(DOOR_LOOPBACK_FRONTS).toEqual(LOOPBACK_FRONTS);
    expect(LOOPBACK_FRONTS).toEqual(['127.0.0.0/8', '::1/128']);
  });

  it('setTrustedFronts takes the grammar\'s CIDRs and refuses anything else, naming its index, never its text', () => {
    expect(() => setTrustedFronts(['nope'])).toThrow(/^entry 1 is not a CIDR range$/);
    expect(trustedFronts()).toEqual([...LOOPBACK_FRONTS]);
  });

  it("the ad6e4de827 review's close: bindScope says where a bound address sits, in words with no address in them", () => {
    for (const a of ['127.0.0.1', '127.0.0.53', '::1', '::ffff:127.0.0.1']) expect(bindScope(a), a).toBe('loopback');
    for (const a of ['0.0.0.0', '::', '203.0.113.7', '2001:db8::7', 'localhost', undefined]) expect(bindScope(a), String(a)).toBe('off the loopback');
  });

  it("the aa2d306e00 review's close: parseCidrs names a bad entry by its index among the entries, never echoing its text", () => {
    let text = "(nothing thrown)";
    try { parseCidrs(" 192.0.2.0/24,, 198.51.100.0/24  203.0.113.7/99 "); } catch (e) { text = (e as Error).message; }
    expect(text).toBe("entry 3 is not a CIDR range");                        // empty pieces between separators are not entries
    expect(text).not.toContain("203.0.113.7");
    expect(text).not.toContain("/99");
  });
});

describe('SA-7g review F2: a proxy header from a peer that is no front is warned once, naming TRUSTED_PROXIES', () => {
  const source: AssetSource = { list: async () => ['RUN/MP2.ZDB'], read: async () => { throw new Error('no disc here'); } };
  const req = (peer: string): IncomingMessage => ({ headers: { 'x-forwarded-for': '198.51.100.7' }, socket: { remoteAddress: peer } }) as unknown as IncomingMessage;
  /** The server's own check on a request's proxy header (private; reached here as the request and upgrade paths reach it). */
  const check = (server: MatchServer, peer: string): void => { (server as unknown as { proxyCheck(r: IncomingMessage): void }).proxyCheck(req(peer)); };
  const warnings = (log: Record<string, unknown>[]): Record<string, unknown>[] => log.filter((e) => e['level'] === 'warn' && /no trusted front/.test(String(e['msg'])));

  it('under TRUST_PROXY: a non-front peer\'s header is warned once; a front\'s is not', () => {
    const log: Record<string, unknown>[] = [];
    const server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: (e) => { log.push(e as Record<string, unknown>); }, trustProxy: true });
    check(server, '127.0.0.1');
    expect(warnings(log)).toHaveLength(0);
    check(server, '203.0.113.5');
    check(server, '203.0.113.6');
    expect(warnings(log)).toHaveLength(1);
    expect(String(warnings(log)[0]!['detail'])).toMatch(/TRUSTED_PROXIES/);
  });

  it('a peer in TRUSTED_PROXIES is a front: no warning; without TRUST_PROXY the old warning, not this one', () => {
    setTrustedFronts(['203.0.113.0/24']);
    const log: Record<string, unknown>[] = [];
    const server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: (e) => { log.push(e as Record<string, unknown>); }, trustProxy: true });
    check(server, '203.0.113.5');
    expect(warnings(log)).toHaveLength(0);
    const plain: Record<string, unknown>[] = [];
    const off = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: (e) => { plain.push(e as Record<string, unknown>); } });
    check(off, '192.0.2.5');
    expect(warnings(plain)).toHaveLength(0);
    expect(plain.filter((e) => e['msg'] === 'proxy header without TRUST_PROXY')).toHaveLength(1);
  });
});
