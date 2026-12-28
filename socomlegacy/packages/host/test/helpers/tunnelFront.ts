import { connect, createServer, type Server, type Socket } from 'node:net';

/**
 * SA-12b's tests (the server split, SA.R15, SA.R25; product track, an adaptation): **a stand-in for a Cloudflare tunnel's
 * front** -- what reaches the door when its peer is `cloudflared` on the loopback it shares (`deploy/host/compose.yaml`).
 * A TCP proxy on the loopback (port 0): each connection's request head is read, rewritten as Cloudflare's edge and
 * `cloudflared` deliver it, written to the door, and the two sockets piped both ways (an upgrade's frames included). The
 * door sees the stand-in's socket as its peer: 127.0.0.1, as it would see `cloudflared`.
 *
 * The visitor -- the address Cloudflare's edge saw -- is the test's: a request names it in `X-Test-Visitor`, which the
 * stand-in takes off. What the stand-in sends is **Cloudflare's documented behaviour, unmeasured here** (no connection to
 * Cloudflare from a test; the real tunnel's check is the owner's, the plan's SA-12b): `CF-Connecting-IP` set to the
 * visitor (a client's own replaced), the visitor appended to `X-Forwarded-For` (a client's own entries kept before it),
 * `X-Forwarded-Proto: https`, and the edge's markers (`CF-Ray`, `CF-Visitor`, `CF-IPCountry`, `CDN-Loop`). The other
 * modes are the cases a real tunnel must rule out:
 * - `stripped`: the zone removes the visitor's address headers (Cloudflare's "Remove visitor IP headers" transform): no
 *   `CF-Connecting-IP`, no `X-Forwarded-For`, the markers kept;
 * - `appends-loopback`: `cloudflared` appending its own peer (the loopback) to `X-Forwarded-For` after the visitor.
 * A plain request is sent on with `Connection: close`, so a client's kept-alive socket never carries a second request
 * the stand-in did not rewrite.
 */
export type TunnelFrontMode = 'cloudflare' | 'stripped' | 'appends-loopback';

export interface TunnelFront {
  /** The stand-in's port on the loopback: the client connects here, never to the door. */
  readonly port: number;
  stop(): Promise<void>;
}

/** The headers the edge writes itself: a client's own are dropped, as Cloudflare drops or replaces them. */
const EDGE_OWN = new Set(['cf-connecting-ip', 'cf-ray', 'cf-visitor', 'cf-ipcountry', 'cdn-loop', 'true-client-ip', 'x-forwarded-proto', 'x-test-visitor']);

function rewrite(head: string, mode: TunnelFrontMode): string {
  const [requestLine, ...lines] = head.split('\r\n');
  const kept: string[] = [];
  let visitor = '';
  let xff: string[] = [];
  let upgrade = false;
  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const name = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    const lower = name.toLowerCase();
    if (lower === 'x-test-visitor') { visitor = value; continue; }
    if (lower === 'x-forwarded-for') { xff.push(value); continue; }
    if (lower === 'upgrade' && value.toLowerCase() === 'websocket') upgrade = true;
    if (EDGE_OWN.has(lower)) continue;
    if (lower === 'connection') continue;
    kept.push(`${name}: ${value}`);
  }
  if (visitor === '') throw new Error('the stand-in front needs X-Test-Visitor');
  const out = [requestLine!, ...kept, upgrade ? 'Connection: Upgrade' : 'Connection: close'];
  out.push('CF-Ray: 0000000000000000-TST', 'CF-Visitor: {"scheme":"https"}', 'CF-IPCountry: XX', 'CDN-Loop: cloudflare', 'X-Forwarded-Proto: https');
  if (mode === 'stripped') return `${out.join('\r\n')}\r\n\r\n`;
  xff = [...xff, visitor];
  if (mode === 'appends-loopback') xff.push('127.0.0.1');
  out.push(`CF-Connecting-IP: ${visitor}`, `X-Forwarded-For: ${xff.join(', ')}`);
  return `${out.join('\r\n')}\r\n\r\n`;
}

/** Starts the stand-in in front of the door listening on `door` (127.0.0.1). */
export async function startTunnelFront(o: { door: number; mode?: TunnelFrontMode }): Promise<TunnelFront> {
  const mode = o.mode ?? 'cloudflare';
  const open = new Set<Socket>();
  const server: Server = createServer((client) => {
    open.add(client);
    client.on('close', () => open.delete(client));
    client.on('error', () => client.destroy());
    let buffered = Buffer.alloc(0);
    const onData = (chunk: Buffer): void => {
      buffered = Buffer.concat([buffered, chunk]);
      const end = buffered.indexOf('\r\n\r\n');
      if (end < 0) return;
      client.off('data', onData);
      client.pause();
      const head = buffered.subarray(0, end).toString('latin1');
      const rest = buffered.subarray(end + 4);
      let rewritten: string;
      try { rewritten = rewrite(head, mode); } catch { client.destroy(); return; }
      const up = connect({ port: o.door, host: '127.0.0.1' });
      open.add(up);
      up.on('close', () => { open.delete(up); client.destroy(); });
      up.on('error', () => up.destroy());
      client.on('close', () => up.destroy());
      up.once('connect', () => {
        up.write(rewritten);
        if (rest.length > 0) up.write(rest);
        client.pipe(up);
        up.pipe(client);
        client.resume();
      });
    };
    client.on('data', onData);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const a = server.address();
  const port = typeof a === 'object' && a ? a.port : 0;
  return {
    port,
    stop: async () => {
      for (const s of open) s.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
