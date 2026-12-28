import { connect, createServer, type Socket } from 'node:net';
import type { BrowserContext } from '@playwright/test';

/**
 * Two instruments for a spec whose players must all be seated before the room's launch countdown ends (a browser test's
 * own; nothing of the game). The countdown (`OWNER_LAUNCH_COUNTDOWN_S`, 10 s) starts at the first seat of the second side,
 * and a page takes about as long to load its map, so a third page's seat fell on either side of the launch.
 */

/** A door before the match server: a page's match socket waits here until `open`, its map loaded and nothing told yet. */
export interface JoinGate {
  readonly port: number;
  /** Resolves once a page asks for its match socket: everything before the join is done. */
  readonly asked: Promise<void>;
  open(): void;
  close(): void;
}

export async function joinGate(server: number): Promise<JoinGate> {
  const waiting: (() => void)[] = [], sockets = new Set<Socket>();
  let opened = false, ask!: () => void;
  const asked = new Promise<void>((r) => { ask = r; });
  const gate = createServer((page) => {
    sockets.add(page);
    page.on('error', () => page.destroy()).on('close', () => sockets.delete(page));
    page.once('data', (head) => {
      page.pause();
      const pass = (): void => {
        if (page.destroyed) return;                             // given up on while it waited: the page asks again
        const room = connect(server, '127.0.0.1');
        sockets.add(room);
        room.on('error', () => page.destroy()).on('close', () => { sockets.delete(room); page.destroy(); });
        page.on('close', () => room.destroy());
        room.write(head);
        page.pipe(room);
        room.pipe(page);
      };
      if (opened || !/^GET \/ws\b/.test(head.toString('latin1'))) pass();   // only the match socket waits, not a page's other asks
      else { waiting.push(pass); ask(); }
    });
  });
  await new Promise<void>((r) => { gate.listen(0, '127.0.0.1', r); });
  const at = gate.address();
  if (at === null || typeof at === 'string') throw new Error('the gate has no port');
  return {
    port: at.port,
    asked,
    open: () => { opened = true; for (const pass of waiting.splice(0)) pass(); },
    close: () => { for (const s of sockets) s.destroy(); gate.close(); },
  };
}

/**
 * The page's character type chosen before it joins, so its first message to the room carries it (`NetPageDeps.types`): at
 * the page's own `new WebSocket`, which comes after the map's kits are in and before that message is written. A type told
 * after the seat is refused once the round has started, as the game's ARMORY is closed to a living player.
 */
export async function typeBeforeJoin(context: BrowserContext, type: number): Promise<void> {
  await context.addInitScript((t) => {
    const Plain = globalThis.WebSocket;
    globalThis.WebSocket = class extends Plain {
      constructor(url: string | URL, protocols?: string | string[]) {
        if (new URL(url).pathname === '/ws' && !window.__viewer.setCharacterType(t)) throw new Error(`type ${t} is not offered before the join`);
        super(url, protocols);
      }
    };
  }, type);
}
