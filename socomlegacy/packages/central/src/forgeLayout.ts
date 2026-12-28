import { createHash, verify } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Directory } from './directory';

/**
 * SA-7i P4 (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R14; FG.R19; the seat's answer 3 at SA-7i's
 * step 1): **a placed forge lobby's layout, fetched by its host**. A layout is up to `FORGE_LAYOUT_MAX_BYTES` (512 KB,
 * FG.R19), past the control link's `CONTROL_MAX_MESSAGE_BYTES` (256 KB), which stays: so central's forge `place` carries
 * only the layout's sha256 (`forgeLayoutDigest`), and the host fetches the layout from central's own listener --
 *
 *   `GET /hosts/forge-layout/<game>` with `X-S2U-Host: <hostId>`, `X-S2U-Time: <ms since the epoch>` and
 *   `X-S2U-Signature: <Ed25519 over forgeLayoutSignatureInput(game, time, hostId), base64url>`
 *
 * -- answered 200 with the layout's JSON only to a validated, unrevoked host whose node key signed it within
 * `FORGE_LAYOUT_SKEW_MS_ADAPTATION` of central's clock (403 else: no reason told), and only for a game placed, or being
 * placed, on that host (`layoutFor`; 404 else). The host takes it only when its sha256 is `place`'s digest
 * (`host/src/forgeLayout.ts`). FG.R19 holds: the layout is the page's JSON, never the disc's bytes, in memory only.
 *
 * **Product track, an adaptation** (OT.R27: no original had community hosts).
 */

export const FORGE_LAYOUT_PATH = '/hosts/forge-layout/';

/**
 * An adaptation: how far a host's signed time may lead or lag central's clock. Thirty seconds: hosts keep network time to
 * well under a second (`TOKEN_SKEW_MS`'s reasoning), and a signed request is good only this long, so one overheard on the
 * wire cannot be replayed later.
 */
export const FORGE_LAYOUT_SKEW_MS_ADAPTATION = 30_000;

/** The signature's context: it keeps this signature from standing for a hello, a result, or anything else the key signs. */
export const FORGE_LAYOUT_SIGNATURE_CONTEXT = 's2u-forge-layout';

/** The bytes a host's layout request signs (the host's `forgeLayoutSignatureInput`, pinned equal). */
export function forgeLayoutSignatureInput(game: number, time: number, hostId: string): Buffer {
  return Buffer.from(`${FORGE_LAYOUT_SIGNATURE_CONTEXT}\n${game}\n${time}\n${hostId}`, 'utf8');
}

/** A layout's digest as `place` names it: the sha256 of its JSON text's UTF-8, lower-case hex. */
export function forgeLayoutDigest(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export interface ForgeLayoutOptions {
  directory: Pick<Directory, 'verifyKey'>;
  /** The layout's JSON of a forge lobby placed, or being placed, as `game` on `hostId`; null for anything else. */
  layoutFor: (hostId: string, game: number) => string | null;
  now?: () => number;
  log?: (entry: Record<string, unknown>) => void;
}

const GAME = /^\/hosts\/forge-layout\/([1-9][0-9]{0,15})$/;
const HOST_ID = /^[A-Za-z0-9_-]{43}$/;

/** The handler a `MatchServer`'s `http` list takes: true when the path is its own. */
export function forgeLayoutHandler(o: ForgeLayoutOptions): (req: IncomingMessage, res: ServerResponse) => boolean {
  const now = o.now ?? Date.now;
  return (req, res) => {
    const path = (req.url ?? '').split('?')[0] ?? '';
    if (!path.startsWith(FORGE_LAYOUT_PATH)) return false;
    req.resume();
    const end = (status: number, why?: string): void => {
      res.writeHead(status, { 'cache-control': 'no-store' });
      res.end();
      o.log?.({ level: 'info', msg: 'forge layout', http: status, ...(why ? { why } : {}) });
    };
    const m = GAME.exec(path);
    if (!m) { end(404, 'path'); return true; }
    if (req.method !== 'GET') { end(405); return true; }
    const game = Number(m[1]);
    const hostId = req.headers['x-s2u-host'], timeText = req.headers['x-s2u-time'], sig = req.headers['x-s2u-signature'];
    if (typeof hostId !== 'string' || !HOST_ID.test(hostId) || typeof timeText !== 'string' || !/^\d{1,16}$/.test(timeText) || typeof sig !== 'string') {
      end(403, 'unsigned');
      return true;
    }
    const time = Number(timeText);
    const key = o.directory.verifyKey(hostId);                       // null: unknown or revoked
    let good = false;
    try {
      const raw = Buffer.from(sig, 'base64url');
      good = key !== null && raw.length === 64 && verify(null, forgeLayoutSignatureInput(game, time, hostId), key, raw);
    } catch { good = false; }
    if (!good || Math.abs(now() - time) > FORGE_LAYOUT_SKEW_MS_ADAPTATION) { end(403, 'signature'); return true; }
    const text = o.layoutFor(hostId, game);
    if (text === null) { end(404, 'not placed there'); return true; }
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(text);
    o.log?.({ level: 'info', msg: 'forge layout', http: 200, game, hostId });
    return true;
  };
}
