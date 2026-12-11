// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { voiceDiagBuild, voiceDiagMessage, voiceDiagReporter, VOICE_DIAGS_PER_LOAD_ADAPTATION, type VoiceDiagBuild, type VoiceSessionDiag } from '../src/voice/voiceDiag';

/**
 * E15 (SCOPE-E, B-58 "mics often not working"): the voice session's field diagnostic, `voicediag` on the page's beacon --
 * a browser adaptation (`VOICE_DIAG_ADAPTATION`), fixed fields only, no audio, no ids. Unit tests only.
 */

const base: VoiceSessionDiag = {
  presses: 2, firstSendMs: 412.6, sent: 30, stale: 3, asks: 2, ungranted: 1, headset: 'ok', codec: 'ready', captureRate: 8000,
  outEnd: 'running', devicechanges: 1, statechanges: 2, resumeAsks: 1, micOpens: 2, micCloses: 2, outSuspendedAfterPress: true,
};
/** VOICE-SOUND-LOSS (3): the build the row names (`voiceDiagBuild`), given here; a page's reads its own. */
const build: VoiceDiagBuild = { release: '0.4.33', rev: 'a1b2c3d', builtAt: '2026-11-27T05:10Z' };
const V2 = { v: 3, release: '0.4.33', rev: 'a1b2c3d', builtAt: '2026-11-27T05:10Z' };
/** LATER 1979 D (R448): v3's listener fields as a row with none of them reads them -- zero, the empty buckets, 'none'. */
const LISTEN0 = { rx: 0, hearDrop: 0, heard: 0, late: 0, ahead: 0, susp: 0, backlog: 0, lost: 0, talks: 0, gaps: [0, 0, 0, 0], outRate: 'none' };
const OUT = { outEnd: 'running', devicechanges: 1, statechanges: 2, resumeAsks: 1, micOpens: 2, micCloses: 2, outSuspendedAfterPress: true };

describe('voiceDiagMessage: v3, fixed fields, each checked', () => {
  it('carries the session as numbers and fixed words, rounded', () => {
    expect(JSON.parse(voiceDiagMessage(base, build))).toEqual({
      ...V2, presses: 2, firstSendMs: 413, sent: 30, stale: 3, asks: 2, ungranted: 1, headset: 'ok', codec: 'ready', captureRate: 8000, ...OUT, ...LISTEN0,
    });
  });

  it('a word outside its set reads "other"; a bad number reads null (or 0 for a count); nothing else gets through', () => {
    const m = JSON.parse(voiceDiagMessage({
      ...base, headset: 'my-name' as never, codec: 'x'.repeat(50) as never, firstSendMs: -1, captureRate: Number.NaN,
      presses: 1.5, sent: -3, stale: Infinity, asks: 'a' as never, ungranted: 2,
      outEnd: 'my-device' as never, devicechanges: -1, statechanges: 0.5, resumeAsks: 'x' as never, micOpens: 3, micCloses: Number.NaN,
      outSuspendedAfterPress: 'yes' as never,
    }, build));
    expect(m).toEqual({
      ...V2, presses: 0, firstSendMs: null, sent: 0, stale: 0, asks: 0, ungranted: 2, headset: 'other', codec: 'other', captureRate: null,
      outEnd: 'other', devicechanges: 0, statechanges: 0, resumeAsks: 0, micOpens: 3, micCloses: 0, outSuspendedAfterPress: false, ...LISTEN0,
    });
    expect(Object.keys(JSON.parse(voiceDiagMessage({ ...base, extra: 'secret' } as never, build)))).not.toContain('extra');
  });

  it("LATER 1979 D (R448): v3 carries the listener's side -- frames from the room, those a deaf page dropped, played, the playback's drops, lost, talks, the gaps' buckets, the output's rate", () => {
    const m = JSON.parse(voiceDiagMessage({
      ...base, rx: 120, hearDrop: 0, heard: 100, late: 7, ahead: 0, susp: 1, backlog: 2, lost: 5, talks: 4, gaps: [90, 6, 3, 1], outRate: 16000,
    }, build));
    expect(m).toMatchObject({ v: 3, rx: 120, hearDrop: 0, heard: 100, late: 7, ahead: 0, susp: 1, backlog: 2, lost: 5, talks: 4, gaps: [90, 6, 3, 1], outRate: '16000' });
  });

  it('LATER 1979 D: the listener fields are checked -- counts capped at 999999, the buckets exactly four counts, the rate one of a fixed set', () => {
    const m = JSON.parse(voiceDiagMessage({
      ...base, rx: 2 ** 40, hearDrop: -1, heard: 1.5, gaps: [1, 2, 3] as never, outRate: 12345,
    }, build));
    expect(m).toMatchObject({ rx: 999999, hearDrop: 0, heard: 0, gaps: [0, 0, 0, 0], outRate: 'other' });
    expect(JSON.parse(voiceDiagMessage({ ...base, gaps: ['a', 1, 2, 3] as never, outRate: null }, build))).toMatchObject({ gaps: [0, 1, 2, 3], outRate: 'none' });
    expect(JSON.parse(voiceDiagMessage({ ...base, outRate: 48000 }, build)).outRate).toBe('48000');
  });

  it('a press that never sent a frame reports firstSendMs null', () => {
    expect(JSON.parse(voiceDiagMessage({ ...base, firstSendMs: null }, build)).firstSendMs).toBeNull();
  });

  it('VOICE-SOUND-LOSS (3): a row from a client with no output counts reads them zero, "none", false (the v1 fields unchanged)', () => {
    const v1Only = { presses: 1, firstSendMs: null, sent: 0, stale: 0, asks: 0, ungranted: 0, headset: 'ok', codec: 'ready', captureRate: null } as VoiceSessionDiag;
    expect(JSON.parse(voiceDiagMessage(v1Only, build))).toMatchObject({
      v: 3, outEnd: 'none', devicechanges: 0, statechanges: 0, resumeAsks: 0, micOpens: 0, micCloses: 0, outSuspendedAfterPress: false,
    });
  });

  it("the whole row stays inside the beacon's message cap (1024)", () => {
    const big: VoiceSessionDiag = { ...base, presses: 2 ** 52, sent: 2 ** 52, stale: 2 ** 52, asks: 2 ** 52, ungranted: 2 ** 52, firstSendMs: 2 ** 52,
      captureRate: 2 ** 52, devicechanges: 2 ** 52, statechanges: 2 ** 52, resumeAsks: 2 ** 52, micOpens: 2 ** 52, micCloses: 2 ** 52,
      rx: 2 ** 52, hearDrop: 2 ** 52, heard: 2 ** 52, late: 2 ** 52, ahead: 2 ** 52, susp: 2 ** 52, backlog: 2 ** 52, lost: 2 ** 52, talks: 2 ** 52,
      gaps: [2 ** 52, 2 ** 52, 2 ** 52, 2 ** 52], outRate: 2 ** 52 };
    expect(voiceDiagMessage(big, { release: '9'.repeat(40), rev: 'f'.repeat(40) + '-dirty', builtAt: '2026-11-27T05:10Z' }).length).toBeLessThan(1024);
  });
});

describe('VOICE-SOUND-LOSS (3): voiceDiagBuild -- the game release, not the package version', () => {
  const read = (version: string, rev = '', builtAt = '') => ({ version: () => version, packageVersion: '0.1.0', rev: () => rev, builtAt: () => builtAt });

  it('the release the build named, its revision and its minute', () => {
    expect(voiceDiagBuild(read('0.4.33', 'a1b2c3d', '2026-11-27T05:10Z'))).toEqual(build);
    expect(voiceDiagBuild(read('0.4.33-rc.1', 'a1b2c3d-dirty'))).toEqual({ release: '0.4.33-rc.1', rev: 'a1b2c3d-dirty', builtAt: null });
  });

  it("the package's own version (0.1.0, the fallback of a build that named none) is no release: null, the revision still told", () => {
    expect(voiceDiagBuild(read('0.1.0', 'a1b2c3d'))).toEqual({ release: null, rev: 'a1b2c3d', builtAt: null });
  });

  it('anything not of its form reads null; a throwing read reads null', () => {
    expect(voiceDiagBuild(read('my name', 'zzz <script>', '27/11/2026'))).toEqual({ release: null, rev: null, builtAt: null });
    expect(voiceDiagBuild({ version: () => { throw new Error('x'); }, packageVersion: '0.1.0', rev: () => { throw new Error('x'); }, builtAt: () => { throw new Error('x'); } }))
      .toEqual({ release: null, rev: null, builtAt: null });
  });

  it('the page default runs in node (vitest defines no build): release and revision null, never the package version', () => {
    expect(voiceDiagBuild().release).toBeNull();
    expect(JSON.parse(voiceDiagMessage(base)).release).toBeNull();
  });
});

describe('voiceDiagReporter: at most the cap a load, and never throws', () => {
  it(`sends ${VOICE_DIAGS_PER_LOAD_ADAPTATION} and then nothing`, () => {
    const out: string[] = [];
    const report = voiceDiagReporter((m) => { out.push(m); });
    for (let i = 0; i < VOICE_DIAGS_PER_LOAD_ADAPTATION + 3; i++) report(base);
    expect(out).toHaveLength(VOICE_DIAGS_PER_LOAD_ADAPTATION);
  });

  it('a failing send adds no error', () => {
    const report = voiceDiagReporter(() => { throw new Error('beacon down'); });
    expect(() => report(base)).not.toThrow();
  });
});
