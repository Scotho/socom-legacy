import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { get } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startDoor, type Door } from '../src/door';
import { keygen } from '../src/keys';
import { CONTROL_PROTOCOL_VERSION, type HostLink, type LinkPort } from '../src/link';
import { startLocalSupervisor, type Supervisor } from '../src/supervisor';

/**
 * SA-14 P1 (the server split, SA.R8, SA.R16; product track, an adaptation): **the door's `/health` names whether central
 * places games here** -- `placeable`, as the last welcome said: central's release the host's and every expected digest
 * equal (the `welcomed` line), or not (the `not placeable` line). Before any welcome the field is absent. The operator
 * reads it from the door's `/health` beside the log line. Over the loopback, port 0; every server here the test's own.
 */

const doors: Door[] = [];
const sups: Supervisor[] = [];
afterEach(async () => {
  for (const d of doors.splice(0)) await d.stop();
  for (const s of sups.splice(0)) await s.stop();
});
const root = mkdtempSync(join(tmpdir(), 'sa14-placeable-'));
mkdirSync(join(root, 'RUN'), { recursive: true });
for (const f of ['RUN/MP2.ZDB', 'RUN/READERC.ZAR']) writeFileSync(join(root, f), f);
afterAll(() => rmSync(root, { recursive: true, force: true }));

const health = (port: number): Promise<Record<string, unknown>> => new Promise((ok, fail) => {
  get({ host: '127.0.0.1', port, path: '/health' }, (res) => {
    let body = '';
    res.setEncoding('utf8');
    res.on('data', (c: string) => { body += c; });
    res.on('end', () => ok(JSON.parse(body) as Record<string, unknown>));
  }).on('error', fail);
});

describe('SA-14 P1: the door\'s /health says whether central places games here', () => {
  it('absent before it is told; then as told, true or false', async () => {
    const d = await startDoor({ port: 0, host: '127.0.0.1', log: () => undefined });
    doors.push(d);
    expect(await health(d.port)).not.toHaveProperty('placeable');
    d.placeable(false);
    expect(await health(d.port)).toMatchObject({ ok: true, placeable: false });
    d.placeable(true);
    expect(await health(d.port)).toMatchObject({ ok: true, placeable: true });
  });

  it('the supervisor tells it at each welcome: central\'s release the host\'s, placeable; another release, not', async () => {
    const RELEASE = '20261018-sa14p1test';
    const pair = keygen();
    let link!: HostLink;
    const sup = await startLocalSupervisor({
      central: 'ws://127.0.0.1:1/hosts/control', privateKey: pair.privateKey, version: RELEASE, region: 'us-east', cap: 2, disc: root,
      connect: (_url, l) => { link = l; return { stop: () => l.bye() }; },
      door: { port: 0, host: '127.0.0.1', fronts: [] }, doorPublic: 'ws://127.0.0.1:5343',
      fetchKeys: async () => ({ keys: [{ kid: 'k1' }], maxAge: 300 }),
    });
    sups.push(sup);
    const port = (): LinkPort => ({ send() { /* the test's */ }, close() { /* the test's */ } });
    const msg = (o: Record<string, unknown>): string => JSON.stringify({ v: CONTROL_PROTOCOL_VERSION, ...o });
    const welcome = (release: string): void => {
      link.opened(port());
      link.receive(msg({ t: 'challenge', nonce: 'n' }));
      link.receive(msg({ t: 'welcome', hostId: sup.hostId, name: 'FIREHUGE', region: 'us-east', release, digests: {}, reportMs: 5000, origins: [] }));
    };
    welcome(RELEASE);
    expect(await health(sup.door!.port)).toMatchObject({ placeable: true });
    link.closed(1006, '');
    welcome('20261019-another');
    expect(await health(sup.door!.port)).toMatchObject({ placeable: false });
    // the review's F4: central's release, and an expected digest that is not this disc's -- not placeable
    link.closed(1006, '');
    link.opened(port());
    link.receive(msg({ t: 'challenge', nonce: 'n' }));
    link.receive(msg({ t: 'welcome', hostId: sup.hostId, name: 'FIREHUGE', region: 'us-east', release: RELEASE, digests: { 'RUN/MP2.ZDB': 'f'.repeat(64) }, reportMs: 5000, origins: [] }));
    expect(await health(sup.door!.port)).toMatchObject({ placeable: false });
    // and the same welcome with no digest expected: placeable again
    link.closed(1006, '');
    welcome(RELEASE);
    expect(await health(sup.door!.port)).toMatchObject({ placeable: true });
  }, 30_000);

  it('the fold: while the control link is down central\'s word is not known, so placeable is absent until the next welcome', async () => {
    const RELEASE = '20261018-sa14p1fold';
    const pair = keygen();
    let link!: HostLink;
    const sup = await startLocalSupervisor({
      central: 'ws://127.0.0.1:1/hosts/control', privateKey: pair.privateKey, version: RELEASE, region: 'us-east', cap: 2, disc: root,
      connect: (_url, l) => { link = l; return { stop: () => l.bye() }; },
      door: { port: 0, host: '127.0.0.1', fronts: [] }, doorPublic: 'ws://127.0.0.1:5343',
      fetchKeys: async () => ({ keys: [{ kid: 'k1' }], maxAge: 300 }),
    });
    sups.push(sup);
    const msg = (o: Record<string, unknown>): string => JSON.stringify({ v: CONTROL_PROTOCOL_VERSION, ...o });
    link.opened({ send() { /* the test's */ }, close() { /* the test's */ } });
    link.receive(msg({ t: 'challenge', nonce: 'n' }));
    link.receive(msg({ t: 'welcome', hostId: sup.hostId, name: 'FIREHUGE', region: 'us-east', release: RELEASE, digests: {}, reportMs: 5000, origins: [] }));
    expect(await health(sup.door!.port)).toMatchObject({ placeable: true });
    link.closed(1006, '');
    expect(await health(sup.door!.port)).not.toHaveProperty('placeable');
  }, 30_000);
});

/**
 * SA-49 RELEASE-GRACE (SA.R8 as amended; the whole-lane review's finding on the host's side): central places a host at
 * the release before its own while its grace runs, and tells it so in the welcome (`grace: { release, ms }`, additive in
 * protocol 7, unreleased). The door agrees with central: placeable at central's release, or at the graced release while
 * the time told runs -- no `placeable: false` and no `not placeable` line for a host central places. Digests as before.
 */
describe('SA-49 RELEASE-GRACE: the door says what central does -- the release before central\'s placeable while its grace runs', () => {
  it('a welcome at release N+1 graced for this host\'s release N: placeable, and not once the time told has passed', async () => {
    const RELEASE = '20261019-sa49n';
    const NEXT = '20261020-sa49n1';
    const pair = keygen();
    let link!: HostLink;
    const lines: Record<string, unknown>[] = [];
    const sup = await startLocalSupervisor({
      central: 'ws://127.0.0.1:1/hosts/control', privateKey: pair.privateKey, version: RELEASE, region: 'us-east', cap: 2, disc: root,
      connect: (_url, l) => { link = l; return { stop: () => l.bye() }; },
      door: { port: 0, host: '127.0.0.1', fronts: [] }, doorPublic: 'ws://127.0.0.1:5343',
      fetchKeys: async () => ({ keys: [{ kid: 'k1' }], maxAge: 300 }), log: (l) => lines.push(l),
    });
    sups.push(sup);
    const msg = (o: Record<string, unknown>): string => JSON.stringify({ v: CONTROL_PROTOCOL_VERSION, ...o });
    let opened = false;
    const welcome = (over: Record<string, unknown>): void => {
      if (opened) link.closed(1006, '');
      opened = true;
      link.opened({ send() { /* the test's */ }, close() { /* the test's */ } });
      link.receive(msg({ t: 'challenge', nonce: 'n' }));
      link.receive(msg({ t: 'welcome', hostId: sup.hostId, name: 'FIREHUGE', region: 'us-east', release: NEXT, digests: {}, reportMs: 5000, origins: [], ...over }));
    };
    welcome({ grace: { release: RELEASE, ms: 60_000 } });
    expect(await health(sup.door!.port)).toMatchObject({ placeable: true });
    expect(lines.some((l) => l['msg'] === 'not placeable')).toBe(false);
    // the time told runs out: not placeable, as central's directory then says
    welcome({ grace: { release: RELEASE, ms: 150 } });
    expect(await health(sup.door!.port)).toMatchObject({ placeable: true });
    await new Promise((ok) => setTimeout(ok, 400));
    expect(await health(sup.door!.port)).toMatchObject({ placeable: false });
    // another release graced, no grace told, or a digest not this disc's: not placeable
    welcome({ grace: { release: '20261018-sa49n2', ms: 60_000 } });
    expect(await health(sup.door!.port)).toMatchObject({ placeable: false });
    welcome({});
    expect(await health(sup.door!.port)).toMatchObject({ placeable: false });
    welcome({ grace: { release: RELEASE, ms: 60_000 }, digests: { 'RUN/MP2.ZDB': 'f'.repeat(64) } });
    expect(await health(sup.door!.port)).toMatchObject({ placeable: false });
  }, 30_000);

  it('a grace that does not read (not a release and a whole number of ms) closes the link as malformed', async () => {
    const pair = keygen();
    let link!: HostLink;
    const sup = await startLocalSupervisor({
      central: 'ws://127.0.0.1:1/hosts/control', privateKey: pair.privateKey, version: '20261019-sa49m', region: 'us-east', cap: 2, disc: root,
      connect: (_url, l) => { link = l; return { stop: () => l.bye() }; },
      door: { port: 0, host: '127.0.0.1', fronts: [] }, doorPublic: 'ws://127.0.0.1:5343',
      fetchKeys: async () => ({ keys: [{ kid: 'k1' }], maxAge: 300 }),
    });
    sups.push(sup);
    const msg = (o: Record<string, unknown>): string => JSON.stringify({ v: CONTROL_PROTOCOL_VERSION, ...o });
    for (const grace of [{ release: 5, ms: 1 }, { release: '20261019-sa49m', ms: -1 }, { release: '20261019-sa49m', ms: 1.5 }, 'x']) {
      let closedWith: number | null = null;
      link.opened({ send() { /* the test's */ }, close(code: number) { closedWith = code; } });
      link.receive(msg({ t: 'challenge', nonce: 'n' }));
      link.receive(msg({ t: 'welcome', hostId: sup.hostId, name: 'FIREHUGE', region: 'us-east', release: '20261020-sa49m', digests: {}, reportMs: 5000, origins: [], grace }));
      expect(closedWith, JSON.stringify(grace)).toBe(4000);
      link.closed(4000, 'malformed');
    }
    expect(await health(sup.door!.port)).not.toHaveProperty('placeable');
  }, 30_000);
});
