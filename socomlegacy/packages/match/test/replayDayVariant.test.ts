import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AssetSource } from '@s2u/archive';
import { PROTOCOL_VERSION, SNAPSHOT_HZ, TICK_HZ, type EnvWire, type SimMap } from '../../viewer/src/sim';
import { ReplayFiles } from '../src/replay/files';
import { decodeRecords, encodeRecord, readReplayHeader, replayMapHeader, REPLAY_FORMAT_VERSION, REPLAY_FORMATS, type ReplayHeader } from '../src/replay/format';
import { readSidecar, replayId, writeSidecar, type ReplaySidecar } from '../src/replay/sidecar';
import { MatchServer } from '../src/server';

/**
 * DAY-VARIANT-REPLAYS (product track, an adaptation; the owner's ruling "the Day variants are first maps everywhere" and
 * his yes, logged 17:16:59Z: "add the optional variant field to the replay file header (additive, old replays still play,
 * no format bump)"). A replay of a Day variant room (`RoomOptions.variant`, DAY-7b) names it in its header and its
 * sidecar -- `variant`, optional, written only when the room has one; the stem stays the night stem (`MP5`), the room key
 * unchanged. A reader keeps `variant` only when it is exactly 'day' or 'night' and ignores any other value; a file or a
 * sidecar without one reads exactly as before. `REPLAY_FORMAT_VERSION` does not move. The replay file has no original
 * (REPLAY_ADAPTATION); nothing here changes what the game does.
 */

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tempDir = (): string => { const d = mkdtempSync(join(tmpdir(), 'day-variant-replays-')); dirs.push(d); return d; };

const header = (over: Partial<ReplayHeader> = {}): ReplayHeader => ({
  format: REPLAY_FORMAT_VERSION, protocol: PROTOCOL_VERSION, build: { commit: 'abc1234', dirty: false, branch: null, branchCreated: null },
  map: 'MP5', rules: 'classic', gameType: '2', tickHz: TICK_HZ, snapshotHz: SNAPSHOT_HZ, kind: 'game', serverName: null,
  startedAt: '2026-11-25T18:00:00.000Z', session: null, ...over,
});
/** A header record's bytes with any JSON body: an odd value a writer of this build never writes. */
const rawHeader = (body: Record<string, unknown>): Uint8Array => {
  const json = new TextEncoder().encode(JSON.stringify({ header: body }));
  const out = new Uint8Array(5 + json.byteLength);
  new DataView(out.buffer).setUint8(0, 1);
  new DataView(out.buffer).setUint32(1, json.byteLength, true);
  out.set(json, 5);
  return out;
};

describe('DAY-VARIANT-REPLAYS: the header names a Day variant (additive, no format bump)', () => {
  it("a header with variant 'day' round-trips (readReplayHeader and decodeRecords)", () => {
    const bytes = encodeRecord({ kind: 'header', header: header({ variant: 'day' }) });
    expect(readReplayHeader(bytes)?.variant).toBe('day');
    expect(readReplayHeader(bytes)?.map).toBe('MP5');                         // the night stem, never a day stem
    const rec = decodeRecords(bytes).records[0] as { kind: 'header'; header: ReplayHeader };
    expect(rec.header).toEqual(header({ variant: 'day' }));
  });

  it('a header without variant reads exactly as before (no variant key)', () => {
    const bytes = encodeRecord({ kind: 'header', header: header() });
    expect(new TextDecoder().decode(bytes.subarray(5))).not.toContain('variant');
    const h = readReplayHeader(bytes)!;
    expect(h).toEqual(header());
    expect(h).not.toHaveProperty('variant');
    expect((decodeRecords(bytes).records[0] as { header: ReplayHeader }).header).toEqual(header());
  });

  it("a header carrying variant 'dusk' (or 7) reads with no variant -- ignored, never thrown", () => {
    for (const odd of ['dusk', 7, null, 'DAY']) {
      const bytes = rawHeader({ ...header(), variant: odd });
      expect(() => readReplayHeader(bytes)).not.toThrow();
      expect(readReplayHeader(bytes)).toEqual(header());
      expect((decodeRecords(bytes).records[0] as { header: ReplayHeader }).header).toEqual(header());
    }
    expect(readReplayHeader(rawHeader({ ...header(), variant: 'night' }))?.variant).toBe('night');
  });

  it('the Day and plain maps still write format 5 and the reader also understands revisioned maps', () => {
    expect(REPLAY_FORMAT_VERSION).toBe(5);
    expect(REPLAY_FORMATS).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe('Crossroads Christmas recordings', () => {
  const revision = 'abc12345'.repeat(8);
  const meta = { format: 6, map: 'MP72', variant: 'xmas', mapRevision: revision } as const;

  it('uses a format that older players refuse and retains the exact package identity', () => {
    expect(replayMapHeader('MP72', 'xmas', revision)).toEqual(meta);
    expect(replayMapHeader('MP72')).toEqual({ map: 'MP72', format: 5 });
    expect(() => replayMapHeader('MP72', 'xmas', 'bad')).toThrow(/revision/);
    expect(() => replayMapHeader('MP5', 'xmas', revision)).toThrow(/revision/);
    const bytes = rawHeader({ ...header(), ...meta });
    expect(readReplayHeader(bytes)).toMatchObject(meta);
    expect(decodeRecords(bytes).records[0]).toMatchObject({ header: meta });
  });

  it('cannot degrade an incomplete event to a stock world', () => {
    for (const invalid of [{ variant: undefined }, { mapRevision: undefined }, { mapRevision: 'invalid' }, { map: 'MP5' }, { format: 5 }]) {
      expect(() => decodeRecords(rawHeader({ ...header(), ...meta, ...invalid }))).toThrow(/revision/);
    }
  });

  it('retains the event in a sealed recording and the index after a restart', async () => {
    const dir = tempDir();
    const written: ReplaySidecar[] = [];
    const files = new ReplayFiles(dir, () => undefined, {}, { sweep: false, onWritten: (s) => written.push(s) });
    const rec = files.open(header({ ...meta, startedAt: new Date().toISOString() }), 'game/MP72/7', 30, { accounts: () => [101] });
    rec.players(0, [{ id: 1, name: 'Alpha', team: 'seal', role: 'player', char: 0 }]);
    rec.close('removed');
    await files.idle();
    expect(written[0]).toMatchObject({ map: 'MP72', variant: 'xmas', mapRevision: revision });
    await writeSidecar(join(dir, 'event.s2r'), written[0]!);
    expect(await readSidecar(join(dir, 'event.s2r'))).toEqual(written[0]);
  });
});

describe("DAY-VARIANT-REPLAYS: the server's header carries the room's variant", () => {
  const source: AssetSource = { list: async () => [], read: async () => new Uint8Array() };
  const map = { stem: 'MP5', gameType: 2 } as unknown as SimMap;
  function headerFor(opts: { variant?: 'day' | 'night' }): ReplayHeader {
    const got: ReplayHeader[] = [];
    const replays = {
      open: (h: ReplayHeader) => { got.push(h); return { snapshot() {}, players() {}, event() {}, hostages() {}, close() {} }; },
    } as unknown as ReplayFiles;
    const server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: () => undefined, replays });
    const { recorder } = (server as unknown as { recording(m: SimMap, o: object, k: 'game', key: string): { recorder: { snapshot(t: number, b: [], d: undefined, e: EnvWire): void } } })
      .recording(map, { rules: 'classic', ...opts }, 'game', 'game/MP5/7');
    recorder.snapshot(0, [], undefined, {} as EnvWire);
    expect(got).toHaveLength(1);
    return got[0]!;
  }

  it("a room with variant 'day' writes a header with variant 'day' and the night stem", () => {
    const h = headerFor({ variant: 'day' });
    expect(h.variant).toBe('day');
    expect(h.map).toBe('MP5');
  });

  it('a plain room writes a header with no variant key', () => {
    expect(headerFor({})).not.toHaveProperty('variant');
  });
});

describe("DAY-VARIANT-REPLAYS: the sidecar carries the header's variant", () => {
  const side = (over: Partial<ReplaySidecar> = {}): ReplaySidecar => ({
    id: replayId('game_MP5_7/a.s2r'), room: 'game/MP5/7', kind: 'game', map: 'MP5', rules: 'classic', gameType: '2',
    startedAt: '2026-11-25T18:00:00.000Z', endedAt: '2026-11-25T18:20:00.000Z', ticks: 60, bytes: 10, reason: 'match-over',
    players: [{ name: 'Alpha', team: 'seal' }], accounts: [101], ...over,
  });

  it("round-trips with variant 'day' and without one (no key)", async () => {
    const dir = tempDir();
    await writeSidecar(join(dir, 'a.s2r'), side({ variant: 'day' }));
    expect(await readSidecar(join(dir, 'a.s2r'))).toEqual(side({ variant: 'day' }));
    await writeSidecar(join(dir, 'b.s2r'), side());
    const plain = await readSidecar(join(dir, 'b.s2r'));
    expect(plain).toEqual(side());
    expect(plain).not.toHaveProperty('variant');
  });

  it('a sidecar with an odd variant reads, with none', async () => {
    const dir = tempDir();
    await writeSidecar(join(dir, 'c.s2r'), { ...side(), variant: 'dusk' } as unknown as ReplaySidecar);
    expect(await readSidecar(join(dir, 'c.s2r'))).toEqual(side());
  });

  it("ReplayFiles writes the header's variant into the sidecar, and none for a plain header", async () => {
    for (const variant of ['day', undefined] as const) {
      const dir = tempDir();
      const written: ReplaySidecar[] = [];
      const files = new ReplayFiles(dir, () => undefined, {}, { sweep: false, onWritten: (s) => written.push(s) });
      const rec = files.open(header({ startedAt: new Date().toISOString(), ...(variant ? { variant } : {}) }), 'game/MP5/7', 30, { accounts: () => [101] });
      rec.players(0, [{ id: 1, name: 'Alpha', team: 'seal', role: 'player', char: 0 }]);
      rec.close('removed');
      await files.idle();
      expect(written).toHaveLength(1);
      if (variant) expect(written[0]!.variant).toBe('day');
      else expect(written[0]).not.toHaveProperty('variant');
      expect(written[0]!.map).toBe('MP5');
    }
  });
});
