import { describe, expect, it } from 'vitest';
import { NodeKey, keygen } from '../src/keys';
import { CONTROL_PROTOCOL_VERSION, HOST_REPORT_MS, HostLink, type HostState, type LinkPort, type ResultEntry } from '../src/link';
import { Outbox } from '../src/outbox';

/**
 * SA-40 DRAIN-OUTBOX (the release review's H6; the server split, product track): the host's hello and every report carry
 * its results outbox's depth (`outbox`, the unacked entries; an additive field of protocol 7, unreleased), and the ack
 * that empties the outbox is reported at once -- central completes a drain only once it reads 0, so a revoke never lands
 * with a result still queued. A link with no outbox reports no such field (the older shape). Keys are generated at run
 * time; the outbox in memory.
 */

const key = NodeKey.import(keygen().privateKey);
const state = (): HostState => ({ version: '20261018-abc1234', region: 'us-east', cap: 2, stems: ['MP2'], digests: {}, games: [], standing: [], users: 0 });
const msg = (o: Record<string, unknown>): string => JSON.stringify({ v: CONTROL_PROTOCOL_VERSION, ...o });
const welcome = msg({ t: 'welcome', hostId: key.hostId, name: 'FIREHUGE', region: 'us-east', release: '20261018-abc1234', digests: {}, reportMs: HOST_REPORT_MS, origins: [] });

function port(): LinkPort & { sent: Record<string, unknown>[] } {
  const p = { sent: [] as Record<string, unknown>[], send(text: string) { p.sent.push(JSON.parse(text) as Record<string, unknown>); }, close() { /* the test's */ } };
  return p;
}

function entry(game: number, k: number | 'end'): ResultEntry {
  const raw = JSON.stringify({ game, match: { serial: 1, startedAt: 9_000 }, key: k, result: { kind: k === 'end' ? 'match' : 'round' }, info: {} });
  return { hostId: key.hostId, game, match: { serial: 1, startedAt: 9_000 }, key: k, raw, sig: key.signResult(raw) };
}

const ack = (e: ResultEntry, outcome = 'counted'): string => msg({ t: 'resultAck', game: e.game, match: e.match, key: e.key, outcome });
const reports = (p: { sent: Record<string, unknown>[] }) => p.sent.filter((m) => m.t === 'report' || m.t === 'hello');

describe('SA-40: the host reports its outbox\'s depth', () => {
  it('the hello and each report carry the unacked count; the ack that empties the outbox is reported at once', () => {
    const outbox = Outbox.open({ dir: undefined, hostId: key.hostId, memoryReason: 'test' });
    const first = entry(41, 1);
    outbox.add(first);                                                     // a restart's unacked entry
    const link = new HostLink({ key, state, outbox, now: () => 1_000 });
    const p = port();
    link.opened(p);
    link.receive(msg({ t: 'challenge', nonce: 'n' }));
    expect(p.sent[0]).toMatchObject({ t: 'hello', outbox: 1 });
    link.receive(welcome);
    const last = entry(41, 'end');
    outbox.add(last);
    link.result(last);
    link.report();
    expect(reports(p).at(-1)).toMatchObject({ t: 'report', outbox: 2 });
    link.receive(ack(first));
    expect(reports(p).at(-1)).toMatchObject({ outbox: 2 });              // one left: no report of its own
    link.receive(ack(last, 'refused'));                                     // kept aside: the outbox empty
    expect(p.sent.at(-1)).toMatchObject({ t: 'report', outbox: 0 });
    const n = p.sent.length;
    link.changed();
    expect(p.sent).toHaveLength(n);                                         // reported already: nothing new
  });

  it('a link with no outbox reports no `outbox` (the older shape)', () => {
    const link = new HostLink({ key, state, now: () => 1_000 });
    const p = port();
    link.opened(p);
    link.receive(msg({ t: 'challenge', nonce: 'n' }));
    link.receive(welcome);
    link.report();
    for (const m of reports(p)) expect(m).not.toHaveProperty('outbox');
  });
});
