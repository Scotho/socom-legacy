import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readRawLobbyMessages, readStatsRecords } from '../mediusLog';
import { decodeAccountStats, encodeAccountStats, BUILD_BYTES } from '../../packages/central/src/stats/accountStatsCodec';

/**
 * SVC-12b's dev-host test (research 261 §4; research 155 §1.3, §2.1, R155.6): the four fields of the career record the
 * s4 session's Medius log shows on the wire -- the version, the rating, the ladder position, the minutes -- decoded by
 * the codec from the log's own bytes and equal to the log's numbers. The log is `$SOCOM_PC_ROOT/` +
 * `logs/parity/s4_pcsx2/slice-Medius.log` (two PCSX2 consoles on our Horizon, 2026-09-12; on the host, never in this
 * tree), read through `tools/mediusLog.ts`. Its lines: 114 and 176 the two `MediusPlayerReport`s (session keys 25 and
 * 26, rating 1000 each), 262 and 270 the two `MediusAccountUpdateStatsRequest`s of round 1's end (997 the SEAL's, 1003
 * the Terrorist's), 264 and 272 the `UpdateLadderStats` (Lobby 206 = 0xce) beside each, the rating at its byte 28.
 * Without `SOCOM_PC_ROOT`, or without the log, every test skips: a skip, not a pass. Evidence of the original's client
 * running (a log of its messages), read field by field; the record's other fields are zero there and prove nothing of
 * their offsets (PLAT-36's PEEK and ONL-32's payload are that level).
 */
const SLICE = 'logs/parity/s4_pcsx2/slice-Medius.log';
const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : null;
const PATH = PC_ROOT ? join(PC_ROOT, ...SLICE.split('/')) : '';
const HAVE = PC_ROOT !== null && existsSync(PATH);

describe('the Medius log reader (tools/mediusLog.ts)', () => {
  it('reads a stats record and a raw Lobby message off a log line, with its line number', () => {
    const text = [
      'dbug: Server.Medius.MLS[0]',
      '      RECV (5:x),[id: 0x1]: Id:RT_MSG_CLIENT_APP_TOSERVER Message:RT.Models.MediusPlayerReport SessionKey:25 MediusWorldID:12 Stats:45-80-00-00',
      '      RECV (5:x),[id: 0x1]: Id:RT_MSG_CLIENT_APP_TOSERVER Message:RT.Models.MediusWorldReport0 SessionKey:25 GameStats:System.Byte[] MinPlayers:2',
      '      RECV (5:x),[id: 0x1]: Id:RT_MSG_CLIENT_APP_TOSERVER Message:RT.Models.RawMediusMessage MsgClass:MessageClassLobby MsgType:206 Contents:00-E5-03',
      '      Unhandled Medius Message: RT.Models.RawMediusMessage MsgClass:MessageClassLobby MsgType:206 Contents:00-E5-03',
    ].join('\n');
    expect(readStatsRecords(text)).toEqual([{ line: 2, message: 'MediusPlayerReport', sessionKey: 25, stats: new Uint8Array([0x45, 0x80, 0, 0]) }]);
    expect(readRawLobbyMessages(text, 206)).toEqual([{ line: 4, contents: new Uint8Array([0, 0xe5, 0x03]) }]);
  });
});

describe.skipIf(!HAVE)('SVC-12b: the record on the wire, the s4 slice (SOCOM_PC_ROOT)', () => {
  const text = HAVE ? readFileSync(PATH, 'utf8') : '';
  const posts = readStatsRecords(text);

  it('holds four records of 256 bytes: two PlayerReports (lines 114, 176), two AccountUpdateStats (262, 270)', () => {
    expect(posts.map((p) => [p.line, p.message, p.sessionKey, p.stats.length])).toEqual([
      [114, 'MediusPlayerReport', 25, 256], [176, 'MediusPlayerReport', 26, 256],
      [262, 'MediusAccountUpdateStatsRequest', 25, 256], [270, 'MediusAccountUpdateStatsRequest', 26, 256],
    ]);
  });

  it('the four wire fields decode to the log\'s numbers: \'E\'; 1000, 1000, 997, 1003; position 2; minutes 12, 10, 16, 12', () => {
    const r = posts.map((p) => decodeAccountStats(p.stats));
    expect(r.map((x) => x.version)).toEqual([0x45, 0x45, 0x45, 0x45]);
    expect(r.map((x) => x.rating)).toEqual([1000, 1000, 997, 1003]);
    expect(r.map((x) => x.ladderPosition)).toEqual([2, 2, 2, 2]);
    expect(r.map((x) => x.minutesOnline)).toEqual([12, 10, 16, 12]);
  });

  it('beside them: the team bits name the sides (session 25 SEAL, 26 Terrorist), DAT_0045a0c3\'s bit set, the counters zero', () => {
    const r = posts.map((p) => decodeAccountStats(p.stats));
    expect(r.map((x) => x.team)).toEqual([0, 1, 0, 1]);
    expect(r.map((x) => x.byte01Bit7)).toEqual([1, 1, 1, 1]);
    for (const x of r) {
      expect([x.games, x.kills, x.deaths, x.secondsPlayed, x.roundsWon, x.roundsLost, x.hitPercent, x.bonusObjectives]).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    }
  });

  it('each record re-encodes to the log\'s bytes over +0x00..+0xe0; past them the log holds the caller\'s buffer', () => {
    for (const p of posts) {
      const again = encodeAccountStats(decodeAccountStats(p.stats));
      expect([...again.subarray(0, BUILD_BYTES)], `line ${p.line}`).toEqual([...p.stats.subarray(0, BUILD_BYTES)]);
      expect(p.stats.subarray(BUILD_BYTES).some((x) => x !== 0), `line ${p.line}`).toBe(true);
    }
  });

  it('the ladder post beside each stats post (lines 264, 272, Lobby 206) carries the same rating at byte 28', () => {
    const ladder = readRawLobbyMessages(text, 206);
    expect(ladder.map((m) => m.line)).toEqual([264, 272]);
    const view = (m: { contents: Uint8Array }): number => new DataView(m.contents.buffer, m.contents.byteOffset).getInt32(28, true);
    expect(ladder.map(view)).toEqual([997, 1003]);
  });
});
