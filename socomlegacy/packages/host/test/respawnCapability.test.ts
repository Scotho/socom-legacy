import { describe, expect, it } from 'vitest';
import { HostLink, HOST_REPORT_MS, type HostState, type LinkPort } from '../src/link';
import { CONTROL_PROTOCOL_VERSION } from '../src/link';
import { NodeKey, keygen } from '../src/keys';

/**
 * OT.R71 (the owner, 2026-10-22: respawn a match option on live match creation): a host's games play a placed record's
 * selected respawn, and the host says so in its hello and every report (`respawn: true`, an additive field) so central
 * places a respawn game only on a host that can play it. A host of the release before (its `MatchGame.roomOptions`
 * hard-coded `rules: 'classic'`) sends no such field: central reads it as unable. Product track (the split's wire).
 * Keys are generated at run time; none is in this file.
 */

const key = NodeKey.import(keygen().privateKey);
const base = (): HostState => ({ version: '20261022-abc1234', region: 'us-east', cap: 2, stems: ['MP2'], digests: {}, games: [], standing: [], users: 0 });
const msg = (o: Record<string, unknown>): string => JSON.stringify({ v: CONTROL_PROTOCOL_VERSION, ...o });
const welcome = msg({ t: 'welcome', hostId: key.hostId, name: 'FIREHUGE', region: 'us-east', release: '20261022-abc1234', digests: {}, reportMs: HOST_REPORT_MS, origins: [] });

function port(): LinkPort & { sent: Record<string, unknown>[] } {
  const p = { sent: [] as Record<string, unknown>[], send(text: string) { p.sent.push(JSON.parse(text) as Record<string, unknown>); }, close() { /* the test's */ } };
  return p;
}
const reports = (p: { sent: Record<string, unknown>[] }) => p.sent.filter((m) => m.t === 'report' || m.t === 'hello');

describe('OT.R71: the host declares it plays respawn', () => {
  it('the hello and each report carry respawn: true', () => {
    const link = new HostLink({ key, state: base, now: () => 1_000 });
    const p = port();
    link.opened(p);
    link.receive(msg({ t: 'challenge', nonce: 'n' }));
    expect(p.sent[0]).toMatchObject({ t: 'hello', respawn: true });
    link.receive(welcome);
    link.report();
    expect(reports(p).length).toBeGreaterThanOrEqual(2);
    for (const m of reports(p)) expect(m).toMatchObject({ respawn: true });
  });

  it('a state that names respawn as absent (the older host\'s shape, a test\'s) sends no respawn on the wire', () => {
    const link = new HostLink({ key, state: () => ({ ...base(), respawn: undefined }), now: () => 1_000 });
    const p = port();
    link.opened(p);
    link.receive(msg({ t: 'challenge', nonce: 'n' }));
    link.receive(welcome);
    link.report();
    for (const m of reports(p)) expect(m).not.toHaveProperty('respawn');
  });
});
