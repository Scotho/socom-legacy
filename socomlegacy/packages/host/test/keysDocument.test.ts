import { describe, expect, it } from 'vitest';
import { KEYS_REFETCH_MIN_MS_ADAPTATION, KeysDocument, keysUrl } from '../src/keysDocument';

/**
 * SA-7c2 (the server split; product track, an adaptation): the supervisor's copy of central's key document -- fetched at
 * its welcome and on a match process's `keysWanted`, at most once a `KEYS_REFETCH_MIN_MS_ADAPTATION`, one fetch at a time,
 * a document that does not read leaving the old one in place.
 */

const DOC = { keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'x', kid: 'k1', alg: 'EdDSA', use: 'sig' }], maxAge: 300 };

describe('SA-7c2: the key document', () => {
  it('its URL is central\'s, from the control link\'s: ws becomes http, wss https, the path the document\'s', () => {
    expect(keysUrl('ws://127.0.0.1:5340/hosts/control')).toBe('http://127.0.0.1:5340/.well-known/s2u-keys');
    expect(keysUrl('wss://central.example/hosts/control?x=1')).toBe('https://central.example/.well-known/s2u-keys');
  });

  it('one fetch at a time; none again inside the window; one after it', async () => {
    const clock = { t: 1_000 };
    let fetches = 0;
    let release!: () => void;
    const k = new KeysDocument({ fetch: () => { fetches++; return new Promise((ok) => { release = () => ok(DOC); }); }, now: () => clock.t });
    expect(k.current()).toBeNull();
    const a = k.refresh(), b = k.refresh();
    release();
    expect(await a).toEqual(DOC);
    expect(await b).toEqual(DOC);
    expect(fetches).toBe(1);
    clock.t += KEYS_REFETCH_MIN_MS_ADAPTATION - 1;
    expect(await k.refresh()).toEqual(DOC);
    expect(fetches).toBe(1);
    clock.t += 1;
    const c = k.refresh();
    release();
    await c;
    expect(fetches).toBe(2);
    expect(KEYS_REFETCH_MIN_MS_ADAPTATION).toBe(10_000);
  });

  it('a failed fetch or a document that does not read keeps the old document, logged', async () => {
    const clock = { t: 0 };
    const logs: Record<string, unknown>[] = [];
    let answer: () => Promise<unknown> = async () => DOC;
    const k = new KeysDocument({ fetch: () => answer(), now: () => clock.t, log: (l) => logs.push(l) });
    await k.refresh();
    answer = async () => ({ nope: true });
    clock.t += KEYS_REFETCH_MIN_MS_ADAPTATION;
    expect(await k.refresh()).toEqual(DOC);
    answer = async () => { throw new Error('ECONNREFUSED'); };
    clock.t += KEYS_REFETCH_MIN_MS_ADAPTATION;
    expect(await k.refresh()).toEqual(DOC);
    expect(logs.filter((l) => l.level === 'warn')).toHaveLength(2);
  });
});
