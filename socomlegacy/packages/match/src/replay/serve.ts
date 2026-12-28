import { ReadStream, fstat } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { pipeline, type Readable } from 'node:stream';
import type { ReplaysReadFs } from './sidecarIndex';

/**
 * The fetch of one closed `.s2r` (web sprint 36, PT-26; its review F1 and the sprint's close review A; research 245 §4):
 * the file as stored, streamed to the response. Moved here from central's `replay/http.ts` by SA-9 (the server split,
 * SA.R24), unchanged, so central's `/replays/<id>` and a host's door (`packages/host/src/replays.ts`) serve a file the
 * same way. Who may fetch it is the caller's: this module serves the file it is handed.
 *
 * REPLAY_ADAPTATION (`./format`): a replay instrument with no original in SOCOM II; nothing here changes a game value or
 * behaviour (PT.R3).
 *
 * - The file is stat'ed first: not a regular file, or gone (swept between the caller's scan and this read), and the
 *   caller's `missing` answers (its 404). A response destroyed meanwhile (the client left) opens nothing.
 * - SA-39's review B1: a file stream (`NODE_REPLAYS_FS`'s, opened with `REPLAY_READ_FLAGS`: never through a link) is
 *   checked again at its descriptor once open -- its fstat a regular file, or `missing` -- and its `content-length` is
 *   that descriptor's size, never the earlier stat's (a file swapped between the two serves what it is). A stream that
 *   is not a file's (a test's own) keeps the stat's length. The narrow re-check's medium 1: that descriptor has one
 *   link, and is the caller's `owner` uid where one is named (`servable`).
 * - Its stream is joined to the response by `pipeline`, so whatever ends the response -- a client that aborts mid-body,
 *   a read error -- destroys the stream and releases its descriptor. An error before the file opened is `missing`; one
 *   after the headers cuts the response (the client sees it short of its `content-length`), with no second answer.
 * - A stalled download is cut: the response's socket carries an idle timeout (`idleMs`); when no byte has moved on it
 *   for that long, the stream and the response are destroyed (`stalled`).
 */

/**
 * How long a fetch's response may move no byte before it is cut (ms; the module's doc). A chosen bound with no original
 * (REPLAY_ADAPTATION): long beside any pause of a client still reading -- a browser's tab in the background, a
 * congested link's retransmissions, which TCP gives up on only after minutes -- and short beside the supervisor's stop
 * grace (`stop_grace_period: 1300s`, `TimeoutStopSec=1300`), so a stop held by a stalled reader still ends well inside
 * it, after the recordings' own bounded wait (`REPLAYS_IDLE_LIMIT_MS`, 10 s). Settles: a measure of the fetches' pauses
 * on the hosted server, or the owner's row on the replays. [placeholder]
 */
export const REPLAYS_STREAM_IDLE_PLACEHOLDER = 30_000;

export interface ServeReplayOptions {
  /** The answer's own headers (CORS, cache); the content's type and length are added after them. */
  headers: Record<string, string>;
  /** The idle cut (ms; `REPLAYS_STREAM_IDLE_PLACEHOLDER` by the callers' default). */
  idleMs: number;
  /** The file was not served -- gone, not a regular file, or its open failed: the caller answers (404). */
  missing(): void;
  /** The 200's headers are written. */
  opened?(): void;
  /** The idle cut ended the download. */
  stalled?(): void;
  /** The stream failed after the headers (not a client's own premature close). */
  failed?(err: NodeJS.ErrnoException): void;
  /**
   * SA-39's narrow re-check, medium 1: the uid every file served must be (a host's door: the match user's, its games
   * write the replays); absent (central, a development host), the uid is not checked.
   */
  owner?: number;
  /** The opened descriptor's fstat (`node:fs`'s; a test's own). */
  fstatOf?(fd: number): Promise<DescriptorStat>;
}

/** What the serve reads of an opened descriptor's fstat. */
export interface DescriptorStat { isFile(): boolean; size: number; nlink: number; uid: number }
const FSTAT = (fd: number): Promise<DescriptorStat> => new Promise((ok, fail) => { fstat(fd, (err, st) => { if (err) fail(err); else ok(st); }); });

/**
 * SA-39's narrow re-check, medium 1: whether an opened descriptor may be served -- a regular file with one link (a hard
 * link to the outbox, made on the same volume by a game, is a regular file too), and the owner's uid where one is named.
 */
export function servable(st: DescriptorStat, owner: number | undefined): boolean {
  return st.isFile() && st.nlink === 1 && (owner === undefined || st.uid === owner);
}

/** Serves `file` (a closed `.s2r` the caller found) on `res`; resolves once its answer is decided (the stream runs on). */
export async function serveReplayFile(files: Pick<ReplaysReadFs, 'stat' | 'createReadStream'>, file: string, res: ServerResponse, o: ServeReplayOptions): Promise<void> {
  let size: number;
  try {
    const st = await files.stat(file);
    if (!st.isFile()) { o.missing(); return; }
    size = st.size;
  } catch {
    o.missing();                                               // swept between the scan and the read
    return;
  }
  if (res.destroyed) return;                                   // the client left during the scan: open nothing
  let stream: Readable;
  try { stream = files.createReadStream(file); } catch { o.missing(); return; }
  // Before the open, an error is the file gone: `missing`, the stream destroyed. After it, `pipeline` owns both ends.
  let answered = false;
  const early = (): void => { if (answered) return; answered = true; stream.destroy(); o.missing(); };
  stream.once('error', early);
  const start = (length: number): void => {
    if (answered) return;                                      // an error came first: `missing` has answered
    answered = true;
    stream.off('error', early);
    res.writeHead(200, { ...o.headers, 'content-type': 'application/octet-stream', 'content-length': String(length) });
    o.opened?.();
    // The close's review A: a client that stops reading is cut once no byte has moved for `idleMs`, so it never
    // holds `http.close()` (the server's `stop()`).
    res.setTimeout(o.idleMs, () => {
      o.stalled?.();
      stream.destroy();
      res.destroy();
    });
    // F1: an aborted client or a read error destroys the other end, so the descriptor is always released; the
    // response is never written again (a cut body is the client's sign).
    pipeline(stream, res, (err) => {
      if (err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') o.failed?.(err);
    });
  };
  stream.once('open', (fd: unknown) => {
    if (!(stream instanceof ReadStream) || typeof fd !== 'number') { start(size); return; }
    (o.fstatOf ?? FSTAT)(fd).then((st) => { if (servable(st, o.owner)) start(st.size); else early(); }, early);
  });
}
