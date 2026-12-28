import { createHash } from 'node:crypto';
import type { NodeKey } from './keys';

/**
 * SA-7i P4 (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R14; FG.R19): **a placed forge lobby's layout,
 * fetched by this host** from central -- central's forge `place` names the layout's sha256 and this host asks central's
 * own listener for the layout itself (it is past the control link's cap): `GET /hosts/forge-layout/<game>`, signed with
 * the node key over `forgeLayoutSignatureInput` (central's twin, pinned equal), and takes it only when its sha256 is
 * `place`'s digest and it is within `HOST_FORGE_LAYOUT_MAX_BYTES` (read no further). No redirect is followed. **Product
 * track, an adaptation.**
 */

/** The longest layout taken: central's `FORGE_LAYOUT_MAX_BYTES` (FG.R19's 512 KB), pinned equal; the host imports nothing of central's. */
export const HOST_FORGE_LAYOUT_MAX_BYTES = 512 * 1024;

/** An adaptation: how long the fetch may take before it is given up (the placement's own wait bounds the whole). */
export const FORGE_LAYOUT_FETCH_TIMEOUT_MS_ADAPTATION = 5_000;

/** The bytes the request signs (central's `forgeLayout.ts` `forgeLayoutSignatureInput`). */
export function forgeLayoutSignatureInput(game: number, time: number, hostId: string): Buffer {
  return Buffer.from(`s2u-forge-layout\n${game}\n${time}\n${hostId}`, 'utf8');
}

/**
 * The layout's URL on central: the control URL's origin, `http(s)`, and `/hosts/forge-layout/<game>`. SA-51: on a
 * released host it is `https` only, since `main.ts` `hostEnv` refuses a `ws://` control link under `RELEASE_NAME`.
 */
export function forgeLayoutUrl(controlUrl: string, game: number): string {
  const u = new URL(controlUrl);
  u.protocol = u.protocol === 'wss:' ? 'https:' : 'http:';
  u.pathname = `/hosts/forge-layout/${game}`;
  u.search = '';
  u.hash = '';
  return u.toString();
}

/** Fetches a placed game's layout, signed now, and answers its text; throws naming why it was not taken. */
export async function fetchForgeLayout(o: {
  url: string; key: NodeKey; game: number; digest: string; now?: () => number; fetch?: typeof fetch;
}): Promise<string> {
  const time = (o.now ?? Date.now)();
  const res = await (o.fetch ?? fetch)(o.url, {
    redirect: 'error', signal: AbortSignal.timeout(FORGE_LAYOUT_FETCH_TIMEOUT_MS_ADAPTATION),
    headers: { 'x-s2u-host': o.key.hostId, 'x-s2u-time': String(time), 'x-s2u-signature': o.key.signForgeLayout(o.game, time) },
  });
  if (!res.ok) { await res.body?.cancel(); throw new Error(`the layout: central answered ${res.status}`); }
  const reader = res.body?.getReader();
  if (!reader) throw new Error('the layout: no body');
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > HOST_FORGE_LAYOUT_MAX_BYTES) { await reader.cancel(); throw new Error('the layout: past its bound'); }
    chunks.push(value);
  }
  const bytes = Buffer.concat(chunks);
  if (createHash('sha256').update(bytes).digest('hex') !== o.digest) throw new Error('the layout: not the digest place named');
  return bytes.toString('utf8');
}
