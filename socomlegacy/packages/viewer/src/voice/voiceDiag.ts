import { version as PACKAGE_VERSION } from '../../../../package.json';
import { pageVersion } from '../console/pageVersion';
import { viewerBuiltAt, viewerRev } from '../revision';

/**
 * E15's field instrument (SCOPE-E E15, B-58 "in-game mics often not working / cannot take the mic"; LATER 1021, 1022;
 * `VOICE_DIAG_ADAPTATION`): **a browser adaptation with no original** -- a read of the voice client's own counts that
 * changes nothing the game does. The voice report (`./voiceReport`) and the counters (`./voiceCounters`) need `?devmode`
 * or a development build, so the field could not say why a player's mic "does not work": the first press waiting on
 * the microphone (LATER 1021), the talker's frames dropped stale on a slow page (LATER 1022), or the floor held by a
 * teammate (the original's one talker a channel, `match/src/voiceFloor.ts` -- parity, not a fault). Each voice session
 * with at least one talk press now tells the page's beacon one `voicediag` DIAGNOSTIC row at its end (`MatchVoice.dispose`):
 * the presses, the wait from the first press to the first frame sent, the frames sent and dropped stale, the floor asks
 * and those released without a grant, the headset's state, the codec's state and the capture's rate. No seat id, name,
 * account, audio or free text: every field is a number or one of a fixed set. At most `VOICE_DIAGS_PER_LOAD_ADAPTATION`
 * a load, inside the beacon's own diagnostic budget; never an error, so never counted in central's `/metrics`
 * (central `clientErrorsHttp.ts` `CLIENT_DIAG_KINDS`).
 *
 * v2 (VOICE-SOUND-LOSS, LATER 1623, v0.4.33 row 9; the same adaptation): the v1 rows could not show a lost output -- every
 * row's beacon release read "0.1.0" (the package's version, the fallback of a build that named no release), and nothing
 * told the playback context's state or the devices. The row now also names the build (`release`, null where the build
 * named none -- never the package's 0.1.0 -- with the revision `rev` and the build's minute `builtAt`, which tell builds
 * apart either way), the output context's state at the end (`outEnd`), the devicechange / statechange / resume-ask counts
 * (`./outputKeeper`), the microphone's opens and closes (`../voice/voiceClient` `VOICE_MIC_HOLD_ADAPTATION`), and
 * whether the output was seen suspended after a press. Still numbers and fixed words only; central keeps the message as
 * sent (an opaque string within its 1024 cap), so it takes v1 and v2 alike with no change.
 *
 * v3 (LATER 1979 D, the controller's R448; the same adaptation): v1 and v2 saw only the TALKER, so "it breaks up" and
 * "I cannot hear him" could not be read (R445: the talker's stale drops were near zero). The row now carries the
 * LISTENER's side: the room's frames that reached the page (`rx`), those a page with no headset dropped (`hearDrop`),
 * those played (`heard`), the playback's drops (`late`, `ahead`, `susp`) and the frames past the stale age before the
 * decode (`backlog`), the frames a talker's run skipped (`lost`), the talks heard (`talks`), the gaps between one talk's
 * frames in four buckets (`gaps`: <= 100, <= 200, <= 400, > 400 ms; a frame is 80 ms), and the output's rate (`outRate`,
 * one of a fixed set: a call-profile output reads 8000 or 16000). And a session that heard voice tells its row even with
 * no press, so a listener -- a deaf page among them -- is seen at all. Still numbers and fixed words only, each v3 count
 * capped (`VOICE_DIAG_COUNT_CAP_ADAPTATION`) so the row stays inside central's cap; central unchanged.
 */
export const VOICE_DIAG_ADAPTATION = "a voice session's talk told to the page's beacon as a voicediag diagnostic at its end, fixed fields only" as const;

/** The most `voicediag` rows a page load sends (a lobby's and a round's voice each a session; a few matches a load). */
export const VOICE_DIAGS_PER_LOAD_ADAPTATION = 4;

/** LATER 1979 D: a v3 listener count's ceiling (a session's frames are far fewer: an hour of one talker is 45 000). */
export const VOICE_DIAG_COUNT_CAP_ADAPTATION = 999_999;
/** LATER 1979 D: the gap buckets' upper bounds, ms (the last bucket is everything above the last bound). */
export const VOICE_DIAG_GAP_BOUNDS_MS_ADAPTATION = [100, 200, 400] as const;
/** LATER 1979 D: a talker silent this long, ms, starts a new talk (the room's watchdog ends a talk within a second). */
export const VOICE_DIAG_TALK_GAP_MS_ADAPTATION = 1_000;
const OUT_RATES = ['8000', '16000', '22050', '24000', '32000', '44100', '48000'] as const;

const HEADSETS = ['ok', 'refused', 'off', 'nocodec'] as const;
const CODECS = ['none', 'asking', 'ready', 'unsupported'] as const;
/** The output context's states (an `AudioContext`'s, with 'interrupted'; 'none' with no output). */
const OUT_STATES = ['running', 'suspended', 'closed', 'interrupted', 'none'] as const;

/** What the voice client tells at its session's end. */
export interface VoiceSessionDiag {
  /** Talk presses this session (each edge of the talk flag on). */
  presses: number;
  /** Milliseconds from the session's first press to its first voice frame sent; null when none was sent. */
  firstSendMs: number | null;
  /** Voice frames sent up. */
  sent: number;
  /** The talker's frames not sent, older than `VOICE_STALE_FRAME_MS_ADAPTATION` (`VoiceDropCounts.stale`). */
  stale: number;
  /** Floor asks sent (`voiceTalk {on}`). */
  asks: number;
  /** Of those, the asks let go with no grant of the floor heard after them. */
  ungranted: number;
  /** The headset as the session ended: usable, the microphone refused, the setup page's switch off, no WebCodecs Opus. */
  headset: (typeof HEADSETS)[number];
  /** The codec's state (`VoiceCodecState`). */
  codec: (typeof CODECS)[number];
  /** The capture context's rate, Hz; null when the capture never opened. */
  captureRate: number | null;
  /** v2: the output context's state as the session ended (`./outputKeeper`); absent, 'none'. */
  outEnd?: (typeof OUT_STATES)[number];
  /** v2: `navigator.mediaDevices` devicechange events heard this session. */
  devicechanges?: number;
  /** v2: the output context's statechange events heard this session. */
  statechanges?: number;
  /** v2: resumes of the output asked (on a devicechange or a suspension) -- asks, not resumes landed (`./outputKeeper`). */
  resumeAsks?: number;
  /** v2: the microphone's streams opened, and closed (the release after the talk, `dispose`). */
  micOpens?: number;
  micCloses?: number;
  /** v2: the output seen suspended or interrupted after the session's first press. */
  outSuspendedAfterPress?: boolean;
  /** v3 (LATER 1979 D): the room's frames that reached the page (not its own), and those dropped for want of a headset. */
  rx?: number;
  hearDrop?: number;
  /** v3: the frames played. */
  heard?: number;
  /** v3: the playback's drops (`VoicePlaybackDrops`: late, ahead, suspended) and the frames past the stale age before the decode. */
  late?: number;
  ahead?: number;
  susp?: number;
  backlog?: number;
  /**
   * v3: the frames a talker's run skipped at their arrival, and the talks heard. Over the room's ordered socket a skipped
   * seq is mostly the TALKER's stale frame not sent (its seq spent, `stale`) or one the server dropped, not network loss
   * (the review of 09d2b7086f, F4); a late frame that comes after all is not taken back.
   */
  lost?: number;
  talks?: number;
  /** v3: the gaps between consecutive frames of one talk, by `VOICE_DIAG_GAP_BOUNDS_MS_ADAPTATION`'s four buckets. */
  gaps?: readonly number[];
  /** v3: the output context's rate, Hz, or null (none yet). */
  outRate?: number | null;
}

/** v2: the build the row names -- each null where the build named none, or not in its form. */
export interface VoiceDiagBuild { release: string | null; rev: string | null; builtAt: string | null }

const RELEASE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/;
const REV = /^[0-9a-f]{4,40}(?:-dirty)?$/;
const MINUTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/;
const read = (f: () => string, form: RegExp, max: number): string | null => {
  try { const v = f().trim(); return v.length <= max && form.test(v) ? v : null; } catch { return null; }
};

/**
 * v2: the build's names, from the page's own (`../console/pageVersion`, `../revision`): the release only where the build
 * named one -- `pageVersion` falls back to the package's version, which is no release, so that reads null.
 */
export function voiceDiagBuild(o: { version: () => string; packageVersion: string; rev: () => string; builtAt: () => string } = {
  version: pageVersion, packageVersion: PACKAGE_VERSION, rev: viewerRev, builtAt: viewerBuiltAt,
}): VoiceDiagBuild {
  const release = read(o.version, RELEASE, 40);
  return { release: release === o.packageVersion ? null : release, rev: read(o.rev, REV, 46), builtAt: read(o.builtAt, MINUTE, 17) };
}

const oneOf = <T extends string>(set: readonly T[], v: unknown): T | 'other' => (typeof v === 'string' && (set as readonly string[]).includes(v) ? (v as T) : 'other');
/** A count: a whole number from 0, else 0. */
const count = (v: unknown): number => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0);
/** A measure: a finite number from 0, rounded, else null. */
const measure = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);

/** v3: a listener count, capped. */
const capped = (v: unknown): number => Math.min(count(v), VOICE_DIAG_COUNT_CAP_ADAPTATION);
/** v3: exactly four capped counts, else all zero. */
const buckets = (v: unknown): number[] => (Array.isArray(v) && v.length === 4 ? v.map(capped) : [0, 0, 0, 0]);
/** v3: the output's rate as one of the fixed set, 'other', or 'none'. */
const outRate = (v: unknown): string => (v === null || v === undefined ? 'none' : oneOf(OUT_RATES, typeof v === 'number' ? String(v) : null));

/** The diagnostic's message: v3 compact JSON of the fixed fields only, each checked against its set or form. */
export function voiceDiagMessage(d: VoiceSessionDiag, build: VoiceDiagBuild = voiceDiagBuild()): string {
  return JSON.stringify({
    v: 3, release: build.release, rev: build.rev, builtAt: build.builtAt, presses: count(d.presses), firstSendMs: measure(d.firstSendMs), sent: count(d.sent), stale: count(d.stale),
    asks: count(d.asks), ungranted: count(d.ungranted), headset: oneOf(HEADSETS, d.headset), codec: oneOf(CODECS, d.codec),
    captureRate: measure(d.captureRate),
    outEnd: d.outEnd === undefined ? 'none' : oneOf(OUT_STATES, d.outEnd), devicechanges: count(d.devicechanges), statechanges: count(d.statechanges),
    resumeAsks: count(d.resumeAsks), micOpens: count(d.micOpens), micCloses: count(d.micCloses), outSuspendedAfterPress: d.outSuspendedAfterPress === true,
    rx: capped(d.rx), hearDrop: capped(d.hearDrop), heard: capped(d.heard), late: capped(d.late), ahead: capped(d.ahead), susp: capped(d.susp),
    backlog: capped(d.backlog), lost: capped(d.lost), talks: capped(d.talks), gaps: buckets(d.gaps), outRate: outRate(d.outRate),
  });
}

/** A reporter: `send` (the beacon's `reportDiag('voicediag', ...)`) called at most the cap; never throws. */
export function voiceDiagReporter(send: (message: string) => void): (d: VoiceSessionDiag) => void {
  let sent = 0;
  return (d) => {
    if (sent >= VOICE_DIAGS_PER_LOAD_ADAPTATION) return;
    sent++;
    try { send(voiceDiagMessage(d)); } catch { /* the instrument never adds an error */ }
  };
}

let page: ((d: VoiceSessionDiag) => void) | null = null;
/** The page's reporter, one a load (the cap is the load's): the voice client's default `diag`. */
export function pageVoiceDiag(d: VoiceSessionDiag): void {
  // the beacon imported at the tell, not with the voice module (the page's front end has it loaded already)
  page ??= voiceDiagReporter((m) => {
    void import('../clientErrorBeacon').then((b) => {
      try { b.pageClientErrorBeacon().reportDiag('voicediag', m); } catch { /* no beacon here (a worker, node): nothing */ }
    }).catch(() => undefined);                          // a rejected chunk (a navigation, offline): nothing to tell
  });
  page(d);
}
