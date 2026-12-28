import { afterEach, expect, it, onTestFinished } from "vitest";
import { randomBytes } from "node:crypto";
import { connect, type Socket } from "node:net";
import WebSocket from "ws";
import { createGateway } from "../src/gateway.js";
import { freePort } from "./ports.js";

/**
 * Browser adaptation (gateway policy): a page connection the gateway refuses is told so and ended at once, and one
 * address holds no more than its share of the page connections.
 */
const ORIGIN = "http://localhost:5361";
const sockets: Socket[] = [];
let gateway: ReturnType<typeof createGateway> | undefined;
afterEach(async () => {
  for (const s of sockets.splice(0)) s.destroy();
  await gateway?.close();
  gateway = undefined;
});
async function start(): Promise<number> {
  const port = await freePort();
  gateway = createGateway({
    issuer: `http://127.0.0.1:${port}`,
    origins: [ORIGIN],
    development: true,
    trustedProxies: 1,
  });
  await gateway.listen(port);
  return port;
}
const healthy = async (port: number) =>
  (await fetch(`http://127.0.0.1:${port}/health`)).status;

/** A page connection opened by hand, which never answers a close: its status line, and when the gateway ended it. */
function raw(port: number, address: string): Promise<{ status: number; ended: Promise<number> }> {
  return new Promise((resolve, reject) => {
    const s = connect(port, "127.0.0.1");
    sockets.push(s);
    let head = "",
      opened = 0;
    const ended = new Promise<number>((done) => s.once("close", () => done(Date.now() - opened)));
    s.on("error", () => {});
    s.on("connect", () =>
      s.write(
        `GET /signal HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nOrigin: ${ORIGIN}\r\n` +
          `X-Forwarded-For: ${address}\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${randomBytes(16).toString("base64")}\r\n` +
          "Sec-WebSocket-Protocol: s2u-agent-v1, auth.unknown\r\n\r\n",
      ),
    );
    s.on("data", (d: Buffer) => {
      if (opened) return;
      head += d.toString("latin1");
      const m = /^HTTP\/1\.1 (\d+)/.exec(head);
      if (!m) return;
      opened = Date.now();
      resolve({ status: Number(m[1]), ended });
    });
    s.once("close", () => reject(new Error("closed before an answer")));
  });
}

it("a refused page is told 4003, and the gateway stays up", async () => {
  const port = await start();
  const uncaught: unknown[] = [];
  const seen = (e: unknown) => uncaught.push(e);
  process.on("uncaughtException", seen);
  onTestFinished(() => void process.off("uncaughtException", seen));
  const code = await new Promise<number>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/signal`, ["s2u-agent-v1", "auth.unknown"], { origin: ORIGIN });
    ws.once("open", () => ws.send("x".repeat(70_000)));
    ws.on("error", () => {});
    ws.once("close", resolve);
    setTimeout(() => reject(new Error("still open")), 10_000).unref();
  });
  expect(code).toBe(4003);
  await new Promise((done) => setTimeout(done, 100));
  expect(uncaught).toEqual([]);
  expect(await healthy(port)).toBe(200);
});

it("a refused page that never answers the close is ended within seconds", async () => {
  const port = await start();
  const one = await raw(port, "198.51.100.1");
  expect(one.status).toBe(101);
  const took = await Promise.race([one.ended, new Promise<number>((done) => setTimeout(() => done(Infinity), 5_000))]);
  expect(took).toBeLessThan(3_000);
});

// Tried again on a box that stalls for the second a refused page is given: some of the 32 have then ended before the rest ask.
it("one address holds its share of the page connections, and another address still connects", { retry: 2 }, async () => {
  const port = await start();
  const many = await Promise.all(Array.from({ length: 40 }, () => raw(port, "198.51.100.1")));
  expect(many.filter((c) => c.status === 101)).toHaveLength(32);
  expect(many.filter((c) => c.status === 403)).toHaveLength(8);
  expect((await raw(port, "198.51.100.2")).status).toBe(101);
  // What it held is free again once those have ended.
  await Promise.all(many.map((c) => c.ended));
  expect((await raw(port, "198.51.100.1")).status).toBe(101);
});
