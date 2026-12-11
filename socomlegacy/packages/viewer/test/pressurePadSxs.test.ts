import { expect, it } from 'vitest';
import {
  PRESSURE_SXS_POLL_MS_ADAPTATION, PRESSURE_SXS_POLL_TIMEOUT_MS_ADAPTATION, PRESSURE_SXS_REFUSED_POLLS_ADAPTATION, PressurePad, pressureHidMode, type PressureHidMode,
} from '../src/pressurePad';

/**
 * DS3-SXS (product track; a browser adaptation, OT.R28 -- nothing of the game): the WebHID reader under DsHidMini's SXS
 * mode. The owner's physical DS3 on Windows, DsHidMini 3.28.0 in SXS, with a DevTools probe (2026-11-29; research 373,
 * "Windows: the stock driver and DsHidMini SXS"): one Joystick collection with input report 0 and feature report 0; input
 * report 0 is 12 bytes and carries no pressure; `receiveFeatureReport(0)` answers 49 bytes, byte 0 the report ID and
 * bytes 1..48 the DS3's own USB state at SDL's offsets (Triangle's pressure at byte 22). The four lines below are that
 * probe's, byte for byte. Fake devices only: not a capture of the original.
 */
const hex = (s: string): Uint8Array => Uint8Array.from(s.trim().split(/\s+/).map((b) => parseInt(b, 16)));
const IDLE = hex('00 3f 00 00 00 00 81 7c 7a 7f 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 02 ee 12 00 00 00 00 12 d7 77 00 5c 0c 02 f3 01 91 01 ff 01');
const LIGHT_1 = hex('00 3f 00 10 00 00 81 7c 7a 80 00 00 00 00 00 00 00 00 00 00 00 00 27 00 00 00 00 00 00 02 ee 12 00 00 00 00 12 d7 77 00 5a 0b 02 f3 01 91 01 00 02');
const LIGHT_2 = hex('00 3f 00 10 00 00 81 7d 7a 7f 00 00 00 00 00 00 00 00 00 00 00 00 2e 00 00 00 00 00 00 02 ee 12 00 00 00 00 12 d7 77 00 56 0c 02 f2 01 92 01 ff 01');
const FIRM = hex('00 3f 00 10 00 00 81 7d 7b 80 00 00 00 00 00 00 00 00 00 00 00 00 ff 00 00 00 00 00 00 02 ee 12 00 00 00 00 12 d7 77 00 4e 0e 02 eb 01 93 01 07 02');
const INPUT_0 = hex('00 00 00 08 80 7c 7b 85 00 00 00 00');

/** WebHID's `HIDCollectionInfo`, the fields the reader reads. */
type Collections = readonly { usagePage: number; usage: number; inputReports: { reportId: number }[]; featureReports: { reportId: number }[] }[];
const SXS: Collections = [{ usagePage: 1, usage: 4, inputReports: [{ reportId: 0 }], featureReports: [{ reportId: 0 }] }];
const NATIVE: Collections = [{ usagePage: 1, usage: 4, inputReports: [{ reportId: 1 }], featureReports: [{ reportId: 1 }, { reportId: 0xf2 }, { reportId: 0xf5 }] }];
// SDF's shape (research note DS3-BLUETOOTH-PRESSURE-NOTE): a Game Pad on report 1 plus a vendor collection -- "other" here
// only by its usage; GPJ's two collections on reports 1 and 2.
const OTHER: Collections = [{ usagePage: 1, usage: 5, inputReports: [{ reportId: 2 }], featureReports: [] }];

type Send = (e: { reportId: number; data: DataView }) => void;
const flush = (): Promise<void> => new Promise((res) => setTimeout(res, 0));

/** A fake device of `collections`; its feature report 0 answers `feature()` (a held promise when `hold`). */
function rig(collections: Collections | undefined, o: { fail?: boolean; hold?: boolean; failOnRelease?: boolean } = {}) {
  let now = 0;
  const ticks: (() => void)[] = [];
  let stops = 0;
  const timeouts: { fn: () => void; ms: number; live: boolean }[] = [];
  const input = new PressurePad(() => now, (fn) => { ticks.push(fn); return () => { stops++; ticks.splice(ticks.indexOf(fn), 1); }; },
    (fn, ms) => { const t = { fn, ms, live: true }; timeouts.push(t); return () => { t.live = false; }; });
  let send: Send = () => {};
  let feature: Uint8Array = IDLE;
  let release = (): void => {};
  const log: string[] = [];
  let inFlight = 0, maxInFlight = 0;
  // The fake device's own shape, so the fake HidAccess's disconnect callback takes the device type the source passes.
  type FakeDevice = typeof device;
  let lost: (e: { device: FakeDevice }) => void = () => {};
  const device = {
    vendorId: 0x054c, productId: 0x0268, opened: false, collections,
    async open() { this.opened = true; }, async close() { this.opened = false; },
    addEventListener(_t: 'inputreport', cb: Send) { send = cb; }, removeEventListener() {},
    async receiveFeatureReport(id: number) {
      log.push(`get ${id.toString(16)}`);
      inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        if (o.hold) await new Promise<void>((res) => { release = res; });
        if (o.failOnRelease) throw new DOMException('Failed to receive the feature report.', 'NotAllowedError');
        if (o.fail) throw new DOMException('Failed to receive the feature report.', 'NotAllowedError');
        // WebHID's DataView over a buffer the page does not own: an offset into a larger one, as Chromium may hand it.
        const buf = new ArrayBuffer(feature.length + 4);
        new Uint8Array(buf, 4).set(feature);
        return new DataView(buf, 4, feature.length);
      } finally { inFlight--; }
    },
    async sendReport(id: number) { log.push(`send ${id.toString(16)}`); },
  };
  const hid = {
    requestDevice: async () => [device],
    addEventListener(_t: 'disconnect', cb: (e: { device: FakeDevice }) => void) { lost = cb; }, removeEventListener() {},
  };
  const inputReport = (id = 0, bytes = INPUT_0): void => send({ reportId: id, data: new DataView(bytes.buffer.slice(0)) });
  return {
    input, hid, device, log, ticks, inputReport, timeouts,
    expire: () => { for (const t of timeouts.splice(0)) if (t.live) t.fn(); },
    stops: () => stops, maxInFlight: () => maxInFlight, release: () => release(),
    setFeature: (b: Uint8Array) => { feature = b; }, tick: () => { for (const t of [...ticks]) t(); },
    time: (t: number) => { now = t; }, lose: () => lost({ device }),
  };
}
const triangle = (p: PressurePad): number => p.read()?.buttons[3]?.value ?? -1;

it('classifies a device by its collections: native, sxs, other', () => {
  const modes: [Collections | undefined, PressureHidMode][] = [[NATIVE, 'native'], [SXS, 'sxs'], [OTHER, 'other'], [undefined, 'native'], [[], 'native']];
  for (const [c, mode] of modes) expect(pressureHidMode(c)).toBe(mode);
});

it('the poll period is a labelled browser adaptation, well inside the 250 ms stale rule', () => {
  expect(PRESSURE_SXS_POLL_MS_ADAPTATION).toBeGreaterThan(0);
  expect(PRESSURE_SXS_POLL_MS_ADAPTATION).toBeLessThan(250);
  expect(PRESSURE_SXS_REFUSED_POLLS_ADAPTATION).toBe(3);
});

it('SXS: the mode is readable, and no wake sequence is sent (DsHidMini already runs the pad)', async () => {
  const r = rig(SXS);
  expect(r.input.mode()).toBeNull();
  await r.input.connect(r.hid);
  expect(r.input.mode()).toBe('sxs');
  expect(r.log.filter((l) => l !== 'get 0')).toEqual([]);
  expect(r.log.some((l) => l.startsWith('send'))).toBe(false);
});

it('native: the wake sequence still runs, and no feature report 0 is polled', async () => {
  const r = rig(NATIVE);
  await r.input.connect(r.hid);
  expect(r.input.mode()).toBe('native');
  expect(r.log).toEqual(['get f2', 'get f5', 'send f5']);
  expect(r.ticks).toHaveLength(0);
});

it('other: no wake, no poll, and the state says unreadable', async () => {
  const r = rig(OTHER);
  await r.input.connect(r.hid);
  expect(r.input.mode()).toBe('other');
  expect(r.log).toEqual([]);
  expect(r.ticks).toHaveLength(0);
  expect(r.input.status()).toBe('unreadable');
});

it('SXS: the 12-byte input report 0 is not unreadable, and polls feature report 0', async () => {
  const r = rig(SXS);
  await r.input.connect(r.hid);
  await flush();   // the read made on open settles first (one in flight)
  r.log.length = 0;
  r.inputReport();
  await flush();
  expect(r.input.status()).toBe('reports');
  expect(r.log).toEqual(['get 0']);
  const d = r.input.diagnostics()!;
  expect(d).toMatchObject({ reportId: 0, length: 12, head: '00 00 00 08 80 7c 7b 85', mode: 'sxs' });
  expect(d.feature).toEqual({ length: 49, head: '00 3f 00 00 00 00 81 7c', failures: 0 });
});

it('SXS: Triangle light reads 0.15-0.19 and firm reads 1.0, through the poll', async () => {
  const r = rig(SXS);
  await r.input.connect(r.hid);
  await flush();   // the read made on open settles first (one in flight)
  for (const [line, lo, hi] of [[LIGHT_1, 0.15, 0.19], [LIGHT_2, 0.15, 0.19], [FIRM, 1, 1]] as const) {
    r.setFeature(line);
    r.tick();
    await flush();
    const v = triangle(r.input);
    expect(v).toBeGreaterThanOrEqual(lo);
    expect(v).toBeLessThanOrEqual(hi);
    expect(r.input.read()?.buttons[3]?.pressed).toBe(true);
  }
  expect(r.input.status()).toBe('pressure');
});

it('SXS: the timer alone refreshes a quiet input stream (no input report at all)', async () => {
  const r = rig(SXS);
  await r.input.connect(r.hid);
  await flush();   // the read made on open settles first (one in flight)
  expect(r.ticks).toHaveLength(1);
  r.setFeature(LIGHT_1);
  r.tick();
  await flush();
  expect(r.input.status()).toBe('pressure');
  r.time(200);
  r.setFeature(LIGHT_2);
  r.tick();
  await flush();
  r.time(400);   // 200 ms after the last poll: inside the stale rule, so the frame stands
  expect(triangle(r.input)).toBeCloseTo(0x2e / 255, 5);
});

it('SXS: a 48-byte answer is read as is; another length is unreadable', async () => {
  const r = rig(SXS);
  await r.input.connect(r.hid);
  await flush();   // the read made on open settles first (one in flight)
  r.setFeature(LIGHT_1.slice(1));
  r.tick();
  await flush();
  expect(triangle(r.input)).toBeCloseTo(0x27 / 255, 5);
  r.setFeature(LIGHT_1.slice(0, 40));
  r.tick();
  await flush();
  expect(r.input.status()).toBe('unreadable');
  expect(r.input.diagnostics()?.feature?.length).toBe(40);
});

it('SXS: never more than one poll in flight', async () => {
  const r = rig(SXS, { hold: true });
  await r.input.connect(r.hid);
  for (let i = 0; i < 5; i++) { r.inputReport(); r.tick(); }
  await flush();
  expect(r.maxInFlight()).toBe(1);
  expect(r.log.filter((l) => l === 'get 0')).toHaveLength(1);
  r.release();
  await flush();
  r.tick();
  await flush();
  expect(r.log.filter((l) => l === 'get 0')).toHaveLength(2);
  expect(r.maxInFlight()).toBe(1);
});

it('SXS: a refused poll never throws out of the reader; failures are counted and the state says so', async () => {
  const r = rig(SXS, { fail: true });
  await r.input.connect(r.hid);
  r.inputReport();
  await flush();
  expect(r.input.status()).toBe('reports');
  for (let i = 1; i < PRESSURE_SXS_REFUSED_POLLS_ADAPTATION; i++) { r.tick(); await flush(); }
  expect(r.input.status()).toBe('refused');
  expect(r.input.diagnostics()?.feature?.failures).toBe(PRESSURE_SXS_REFUSED_POLLS_ADAPTATION);
});

it('SXS: the timer stops on disconnect, and a poll answered after it is dropped', async () => {
  const r = rig(SXS, { hold: true });
  await r.input.connect(r.hid);
  r.tick();
  expect(r.ticks).toHaveLength(1);
  await r.input.disconnect();
  expect(r.ticks).toHaveLength(0);
  expect(r.stops()).toBe(1);
  r.setFeature(FIRM);
  r.release();
  await flush();
  expect(r.input.read()).toBeNull();
  expect(r.input.status()).toBe('none');
  expect(r.input.mode()).toBeNull();
});

it('SXS: the timer stops when the device is lost', async () => {
  const r = rig(SXS);
  await r.input.connect(r.hid);
  r.lose();
  await flush();
  expect(r.ticks).toHaveLength(0);
  expect(r.input.status()).toBe('none');
});

// Codex FAIL at e8acfa7c9e (F1): a timeout must not free the next read while the device's read is still pending -- hung
// reads would pile up. At most ONE receiveFeatureReport(0) is ever outstanding; each timeout window it stays out counts a
// failure (so a device that never answers still reaches 'refused'); a late good answer is taken and resets the count.
it('codex F1 (a): a read that never settles, with many ticks and input reports: one read at the device, refused after 3 windows', async () => {
  expect(PRESSURE_SXS_POLL_TIMEOUT_MS_ADAPTATION).toBeGreaterThan(PRESSURE_SXS_POLL_MS_ADAPTATION);
  expect(PRESSURE_SXS_POLL_TIMEOUT_MS_ADAPTATION).toBeLessThan(1000);
  const r = rig(SXS, { hold: true });
  await r.input.connect(r.hid);
  r.inputReport();
  await flush();
  for (let w = 1; w <= PRESSURE_SXS_REFUSED_POLLS_ADAPTATION; w++) {
    expect(r.input.status()).toBe('reports');
    r.expire();
    for (let i = 0; i < 10; i++) { r.tick(); r.inputReport(); }
    await flush();
  }
  expect(r.maxInFlight()).toBe(1);
  expect(r.log.filter((l) => l === 'get 0')).toHaveLength(1);
  expect(r.input.status()).toBe('refused');
  expect(r.input.diagnostics()?.feature?.failures).toBe(PRESSURE_SXS_REFUSED_POLLS_ADAPTATION);
});

it('codex F1 (b): a slow read (one window late, ~400 ms) is taken: the failures reset, never refused', async () => {
  const r = rig(SXS, { hold: true });
  await r.input.connect(r.hid);
  r.expire();          // 250 ms: one window, one failure, the read still out
  await flush();
  expect(r.input.diagnostics()?.feature?.failures).toBe(1);
  r.setFeature(LIGHT_1);
  r.release();         // ~400 ms: it answers
  await flush();
  expect(r.input.diagnostics()?.feature?.failures).toBe(0);
  expect(r.input.status()).not.toBe('refused');
  expect(triangle(r.input)).toBeCloseTo(0x27 / 255, 5);
});

it('codex F1 (c): once a hung read finally settles, the polls resume (one at a time)', async () => {
  const r = rig(SXS, { hold: true });
  await r.input.connect(r.hid);
  for (let w = 0; w < PRESSURE_SXS_REFUSED_POLLS_ADAPTATION; w++) { r.expire(); r.tick(); await flush(); }
  expect(r.input.status()).toBe('refused');
  expect(r.log.filter((l) => l === 'get 0')).toHaveLength(1);
  r.release();         // the hung read settles at last (idle bytes)
  await flush();
  expect(r.input.status()).not.toBe('refused');
  r.tick();
  await flush();
  expect(r.log.filter((l) => l === 'get 0')).toHaveLength(2);
  expect(r.maxInFlight()).toBe(1);
});

// Codex FAIL at d75ad425ac (1): the bound is one read per DEVICE, not per session. A hung read A, its window counted,
// a disconnect, the SAME device reconnected: the new session issues no read while A is out (its windows still count),
// and A's late answer frees the device and nothing more. (Replaces the review's finding 1: the old "late answer after a
// disconnect is dropped" test, which could not fail.)
it('codex round 2 (1): the same device reconnected while its read hangs: one read at the device; the old answer frees it only', async () => {
  const r = rig(SXS, { hold: true });
  await r.input.connect(r.hid);
  r.expire();                       // read A outlives a window
  await flush();
  await r.input.disconnect();
  await r.input.connect(r.hid);     // the same fake device
  for (let i = 0; i < 10; i++) { r.tick(); r.inputReport(); }
  await flush();
  expect(r.maxInFlight()).toBe(1);
  expect(r.log.filter((l) => l === 'get 0')).toHaveLength(1);
  // the new session's windows still count while A is out
  for (let w = 0; w < PRESSURE_SXS_REFUSED_POLLS_ADAPTATION; w++) { r.expire(); r.tick(); await flush(); }
  expect(r.input.status()).toBe('refused');
  expect(r.log.filter((l) => l === 'get 0')).toHaveLength(1);
  r.setFeature(FIRM);
  r.release();                      // A answers at last, with firm bytes
  await flush();
  expect(triangle(r.input)).not.toBe(1);                                   // not taken into the new session's frame
  expect(r.input.read()?.buttons[3]?.pressed ?? false).toBe(false);
  expect(r.input.diagnostics()?.feature?.failures).toBe(PRESSURE_SXS_REFUSED_POLLS_ADAPTATION);   // not reset by A
  r.tick();                         // the device is free: the new session's next read issues
  await flush();
  expect(r.log.filter((l) => l === 'get 0')).toHaveLength(2);
  expect(r.maxInFlight()).toBe(1);
});

it('codex round 2 (1): a different device starts its own read at once, beside the old device\'s hung one', async () => {
  const a = rig(SXS, { hold: true });
  await a.input.connect(a.hid);
  const b = rig(SXS);
  await a.input.connect(b.hid);     // the same reader, another device
  await flush();
  expect(b.log.filter((l) => l === 'get 0').length).toBeGreaterThanOrEqual(1);
});

// The review's finding 3: a read that outlives a window and then rejects counts ONE failure, not two.
it('review round 2 (3): a read that outlives a window and then rejects counts once', async () => {
  const r = rig(SXS, { hold: true, failOnRelease: true });
  await r.input.connect(r.hid);
  r.expire();                       // the window counts it
  await flush();
  expect(r.input.diagnostics()?.feature?.failures).toBe(1);
  r.release();                      // then it rejects
  await flush();
  expect(r.input.diagnostics()?.feature?.failures).toBe(1);
});

it('review round 2 (3): a read that rejects inside its window counts once', async () => {
  const r = rig(SXS, { fail: true });
  await r.input.connect(r.hid);
  await flush();
  expect(r.input.diagnostics()?.feature?.failures).toBe(1);
});

it('review F3: a read that settles in time clears its timeout', async () => {
  const r = rig(SXS);
  await r.input.connect(r.hid);
  await flush();
  expect(r.timeouts.every((t) => !t.live)).toBe(true);
  expect(r.input.diagnostics()?.feature?.failures).toBe(0);
});
