import { expect, it } from 'vitest';
import { pressureReport, pressureButtonOrder, PressurePad, PRESSURE_ORDER_KEY, type PressureOrderStore } from '../src/pressurePad';

it('reads the Sony USB format with report ID separated, including light Triangle and neutral d-pad', () => {
  const data = new DataView(new ArrayBuffer(48));
  for (const i of [5, 6, 7, 8]) data.setUint8(i, 128);
  data.setUint8(21, 51); // SDL full-report byte 22: Triangle (WebHID payload excludes ID).
  data.setUint8(2, 0x10); // Triangle digital bit, not Cross.
  const p = pressureReport(1, data)!;
  expect(p.buttons[3]).toEqual({ pressed: true, value: 0.2 });
  expect(p.buttons[0]).toEqual({ pressed: false, value: 0 });
  expect(p.buttons.slice(12, 16).map((b) => b.value)).toEqual([0, 0, 0, 0]);
  expect(p.axes.every((x) => Math.abs(x) < 0.004)).toBe(true);
  expect(pressureReport(2, data)).toBeNull();
  expect(pressureReport(1, new DataView(new ArrayBuffer(6)))).toBeNull();
});

it('drops stale reports and removes listeners on disconnect', async () => {
  let now = 0;
  const input = new PressurePad(() => now);
  let report: ((e: { reportId: number; data: DataView }) => void) | undefined;
  const d = { vendorId: 0x054c, productId: 0x0268, opened: false,
    async open() { this.opened = true; }, async close() { this.opened = false; },
    async receiveFeatureReport() { return new DataView(new ArrayBuffer(8)); }, async sendReport() {},
    addEventListener(_type: 'inputreport', cb: NonNullable<typeof report>) { report = cb; },
    removeEventListener() { report = undefined; } };
  const hid = { requestDevice: async () => [d], addEventListener() {}, removeEventListener() {} };
  expect(await input.connect(hid)).toBe(true);
  expect(input.read()!.buttons.every((b) => b.value === 0)).toBe(true);
  report!({ reportId: 1, data: new DataView(new ArrayBuffer(48)) });
  expect(input.read()).not.toBeNull();
  now = 251;
  expect(input.read()!.buttons.every((b) => b.value === 0)).toBe(true);
  expect(input.read()!.axes).toEqual([0, 0, 0, 0]);
  await input.disconnect();
  expect(input.read()).toBeNull();
  expect(d.opened).toBe(false);
  expect(report).toBeUndefined();
});

it('stalled USB reports keep the selected controller identity instead of falling back to another held pad', async () => {
  const { GamePad } = await import('../src/setupPad');
  const { pressurePad, PRESSURE_PAD_ID, PRESSURE_PAD_INDEX } = await import('../src/pressurePad');
  const { vi } = await import('vitest');
  const neutral = { id: PRESSURE_PAD_ID, index: PRESSURE_PAD_INDEX, connected: true, mapping: 'standard', nativePressure: true,
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), axes: [0, 0, 0, 0] };
  const other = { ...neutral, id: 'Other pad', index: 0, nativePressure: false, axes: [1, 1, 1, 1],
    buttons: neutral.buttons.map(() => ({ pressed: true, value: 1 })) };
  const spy = vi.spyOn(pressurePad, 'read').mockReturnValue(neutral);
  try {
    const game = new GamePad({ wanted: `${PRESSURE_PAD_INDEX}:${PRESSURE_PAD_ID}`, waitForRest: false });
    const read = game.poll({ getGamepads: () => [other] })!;
    expect(read.id).toBe(PRESSURE_PAD_ID);
    expect(read.axes).toEqual([0, 0, 0, 0]);
    expect(read.buttons.every((b) => b.value === 0)).toBe(true);
  } finally { spy.mockRestore(); }
});

it('a report stall cancels pressure and requires real button release before accepting another held press', async () => {
  let now = 0;
  const input = new PressurePad(() => now);
  let send: (e: { reportId: number; data: DataView }) => void = () => {};
  const device = { vendorId: 0x054c, productId: 0x0268, opened: false,
    async open() { this.opened = true; }, async close() { this.opened = false; },
    async receiveFeatureReport() { return new DataView(new ArrayBuffer(8)); }, async sendReport() {},
    addEventListener(_type: 'inputreport', cb: typeof send) { send = cb; }, removeEventListener() {} };
  await input.connect({ requestDevice: async () => [device], addEventListener() {}, removeEventListener() {} });
  const report = (pressure: number) => { const data = new DataView(new ArrayBuffer(48)); data.setUint8(21, pressure); if (pressure) data.setUint8(2, 0x10); send({ reportId: 1, data }); };
  report(204);
  expect(input.read()!.buttons[3]!.value).toBe(0.8);
  now = 251;
  expect(input.read()!.stanceCancelled).toBe(true);
  report(204);
  expect(input.read()!.stanceCancelled).toBe(true);
  expect(input.read()!.buttons[3]!.value).toBe(0);
  report(0);
  expect(input.read()!.stanceCancelled).toBeUndefined();
  report(204);
  expect(input.read()!.buttons[3]!.value).toBe(0.8);
  await input.disconnect();
});

// Physical 2026-10-31 capture, Sony-compatible PS2 USB interface: pressure channels agree with Sony,
// digital bits do not. Triangle header 00 01 00 00 00; R1 header 00 20 00 00 00.
it('does not turn the captured Triangle press into SELECT or the captured R1 press into d-pad right', async () => {
  const { padInput, PAD_LAYOUT } = await import('../src/gamepad');
  const make = (bit: number, offset: number, pressure: number) => {
    const d = new DataView(new ArrayBuffer(48));
    d.setUint8(1, bit); d.setUint8(offset, pressure);
    for (const axis of [5, 6, 7, 8]) d.setUint8(axis, 128);
    return padInput(pressureReport(1, d, pressureButtonOrder(1, d)!), PAD_LAYOUT);
  };
  const triangle = make(1, 21, 17);
  expect(triangle.stance).toBe(true);
  expect(triangle.scoreboard).toBe(false);
  const r1 = make(32, 20, 39);
  expect(r1.fire).toBe(true);
  expect(r1.leanRight).toBe(false);
});

it('retains the identified adapter layout for captured SELECT, START, L3 and R3 digital-only reports', async () => {
  const { padInput, PAD_LAYOUT } = await import('../src/gamepad');
  let send: (e: { reportId: number; data: DataView }) => void = () => {};
  const input = new PressurePad(() => 0);
  const device = { vendorId: 0x054c, productId: 0x0268, opened: false,
    async open() { this.opened = true; }, async close() { this.opened = false; },
    async receiveFeatureReport() { return new DataView(new ArrayBuffer(8)); }, async sendReport() {},
    addEventListener(_t: 'inputreport', cb: typeof send) { send = cb; }, removeEventListener() {} };
  await input.connect({ requestDevice: async () => [device], addEventListener() {}, removeEventListener() {} });
  const emit = (bits: number, triangle = 0) => {
    const data = new DataView(new ArrayBuffer(48));
    data.setUint8(1, bits & 255); data.setUint8(2, bits >> 8); data.setUint8(21, triangle);
    for (const a of [5, 6, 7, 8]) data.setUint8(a, 128);
    send({ reportId: 1, data }); return input.read()!;
  };
  // Unknown layout stays neutral instead of treating adapter SELECT (bit 8) as Sony L2.
  expect(emit(256).buttons.every((b) => !b.pressed)).toBe(true);
  const triangle = padInput(emit(1, 17), PAD_LAYOUT);
  expect(triangle.stancePressure).toBeCloseTo(17 / 255);
  expect(triangle.scoreboard).toBe(false);
  emit(0);
  for (const [bits, button] of [[256, 8], [512, 9], [1024, 10], [2048, 11]] as const) {
    const p = emit(bits);
    expect(p.buttons.flatMap((b, i) => b.pressed ? [i] : [])).toEqual([button]);
    emit(0);
  }
  expect(pressureButtonOrder(1, new DataView(new ArrayBuffer(48)))).toBeNull();
  await input.disconnect();
});

/**
 * LATER 2018 (DS3-TRIANGLE-NO-LOCK; product track, a browser adaptation, OT.R28 -- nothing of the game): the Triangle press
 * no longer locks the controller. Under SXS (DsHidMini driving a real DualShock 3) the Sony order is preset -- an
 * assumption, unverified: the only check is the owner's own pad. Otherwise the gate stays (the PS2-to-USB adapter shares
 * 054c:0268 and orders its digital bits otherwise) but the settled order is saved per device and restored on connect, so
 * the press is needed once ever. Fake devices only.
 */
type Send = (e: { reportId: number; data: DataView }) => void;
type Collections = readonly { usagePage: number; usage: number; inputReports: { reportId: number }[]; featureReports: { reportId: number }[] }[];
const SXS: Collections = [{ usagePage: 1, usage: 4, inputReports: [{ reportId: 0 }], featureReports: [{ reportId: 0 }] }];
const flush = (): Promise<void> => new Promise((res) => setTimeout(res, 0));
const memoryStore = (): PressureOrderStore & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, read: (k) => data.get(k) ?? null, save: (k, v) => { data.set(k, v); } };
};
/** A fake 054c:0268 device: native (report 1) by default, or SXS (feature report 0 answers `feature`, the 49-byte state). */
function device(o: { collections?: Collections; productName?: string } = {}) {
  let send: Send = () => {};
  let feature = new Uint8Array(49);
  const d = {
    vendorId: 0x054c, productId: 0x0268, opened: false, collections: o.collections, productName: o.productName,
    async open() { this.opened = true; }, async close() { this.opened = false; },
    async receiveFeatureReport(id: number) { return id === 0 ? new DataView(feature.buffer.slice(0)) : new DataView(new ArrayBuffer(8)); },
    async sendReport() {},
    addEventListener(_t: 'inputreport', cb: Send) { send = cb; }, removeEventListener() {},
  };
  const state = (bits: number, pressure: number, at = 21): DataView => {
    const data = new DataView(new ArrayBuffer(48));
    data.setUint8(1, bits & 255); data.setUint8(2, (bits >> 8) & 255); data.setUint8(at, pressure);
    for (const a of [5, 6, 7, 8]) data.setUint8(a, 128);
    return data;
  };
  return {
    d,
    /** A native report 1: the digital bits (Sony bit 12 = Triangle; the adapter's bit 0) and Triangle's pressure byte. */
    emit: (bits: number, triangle = 0) => send({ reportId: 1, data: state(bits, triangle) }),
    /** Under SXS: the next feature report 0 (the report ID, then the 48-byte state); a pressure byte at `at` (21 Triangle). */
    setFeature: (bits: number, pressure = 0, at = 21) => { feature = new Uint8Array(49); feature.set(new Uint8Array(state(bits, pressure, at).buffer), 1); },
  };
}
const access = (dev: { d: unknown }) => ({ requestDevice: async () => [dev.d], getDevices: async () => [dev.d], addEventListener() {}, removeEventListener() {} }) as never;
const pressed = (p: PressurePad): number[] => p.read()!.buttons.flatMap((b, i) => b.pressed ? [i] : []);

it('LATER 2018: under SXS the Sony order is preset -- read() gives real values with no Triangle press', async () => {
  const dev = device({ collections: SXS });
  // Cross held lightly (Sony bit 14, its pressure byte 23): no Triangle or R1 press, so nothing could settle the order.
  dev.setFeature(0x4000, 0x27, 23);
  const input = new PressurePad(() => 0, () => () => {}, () => () => {}, memoryStore());
  await input.connect(access(dev));
  expect(input.ordered()).toBe(true);              // known before any report
  await flush(); await flush();
  expect(input.read()!.buttons[0]!.value).toBeCloseTo(0x27 / 255);
  expect(pressed(input)).toEqual([0]);
  await input.disconnect();
});

it('LATER 2018: a native pad is still gated on its first ever connect, the adapter case kept (an empty store)', async () => {
  const dev = device();
  const store = memoryStore();
  const input = new PressurePad(() => 0, undefined, undefined, store);
  await input.connect(access(dev));
  expect(input.ordered()).toBe(false);
  dev.emit(256);                                   // adapter SELECT (bit 8), which Sony's order reads as L2
  expect(input.read()!.buttons.every((b) => !b.pressed)).toBe(true);
  dev.emit(1, 0xff);                               // a firm Triangle on the adapter: bit 0 with pressure
  expect(input.ordered()).toBe(true);
  expect(store.data.has(PRESSURE_ORDER_KEY)).toBe(true);
  await input.disconnect();
});

it('LATER 2018: the settled order is restored on a later connect and on reopen, a fresh reader on the same store', async () => {
  expect(PRESSURE_ORDER_KEY).toBe('s2u.viewer.pressureOrder');
  const store = memoryStore();
  const first = new PressurePad(() => 0, undefined, undefined, store);
  const dev = device();
  await first.connect(access(dev));
  dev.emit(1, 0xff);                               // settles 'ps2-adapter'
  await first.disconnect();
  for (const how of ['connect', 'reopen'] as const) {
    const again = new PressurePad(() => 0, undefined, undefined, store);
    const dev2 = device();
    expect(how === 'connect' ? await again.connect(access(dev2)) : await again.reopen(access(dev2))).toBe(true);
    expect(again.ordered()).toBe(true);            // no press needed
    dev2.emit(256);                                // the adapter's SELECT reads as SELECT straight away
    expect(pressed(again)).toEqual([8]);
    await again.disconnect();
  }
});

it('LATER 2018: a saved order is not restored across a mode change or onto a device of another name', async () => {
  const store = memoryStore();
  const first = new PressurePad(() => 0, undefined, undefined, store);
  const dev = device({ productName: 'PS2 to USB' });
  await first.connect(access(dev));
  dev.emit(1, 0xff);                               // 'ps2-adapter', saved for this native device
  await first.disconnect();
  // The same ids under SXS: the Sony preset, not the adapter's saved order.
  const sxs = device({ collections: SXS, productName: 'PS2 to USB' });
  sxs.setFeature(0x4000, 0x27, 23);                // Cross, lightly: read only once an order is known
  const a = new PressurePad(() => 0, () => () => {}, () => () => {}, store);
  await a.connect(access(sxs));
  await flush(); await flush();
  expect(pressed(a)).toEqual([0]);
  await a.disconnect();
  // A native device of another product name: gated again.
  const b = new PressurePad(() => 0, undefined, undefined, store);
  await b.connect(access(device({ productName: 'PLAYSTATION(R)3 Controller' })));
  expect(b.ordered()).toBe(false);
  await b.disconnect();
});

it('LATER 2018: an assumed order is replaced by a firm press that contradicts it (and saved), never by a light one', async () => {
  const store = memoryStore();
  const first = new PressurePad(() => 0, undefined, undefined, store);
  const dev = device();
  await first.connect(access(dev));
  dev.emit(1, 0xff);                               // 'ps2-adapter' saved
  await first.disconnect();
  // A real Sony pad on the same ids and mode: the adapter's order restored, wrong.
  const pad = new PressurePad(() => 0, undefined, undefined, store);
  const sony = device();
  await pad.connect(access(sony));
  sony.emit(0x1000 | 1, 0x20);                     // light Triangle with Select held: both bits -- settles nothing
  sony.emit(0);
  sony.emit(0x1000, 0x20);                         // light: under the firm byte, not taken
  sony.emit(0);
  sony.emit(256);
  expect(pressed(pad)).toEqual([8]);               // still the adapter's reading
  sony.emit(0x1000, 0xff);                         // firm Triangle, Sony's bit: the order corrected
  sony.emit(0);
  sony.emit(256);                                  // Sony bit 8 = L2 (button 6)
  expect(pressed(pad)).toEqual([6]);
  await pad.disconnect();
  const third = new PressurePad(() => 0, undefined, undefined, store);
  const sony2 = device();
  await third.connect(access(sony2));
  sony2.emit(256);
  expect(pressed(third)).toEqual([6]);             // the correction was saved
  await third.disconnect();
});

it('LATER 2018: an unreadable or refusing store never throws: the gate simply stays', async () => {
  const broken: PressureOrderStore = { read: () => { throw new Error('denied'); }, save: () => { throw new Error('denied'); } };
  const garbage: PressureOrderStore = { read: () => '{not json', save: () => {} };
  for (const store of [broken, garbage]) {
    const input = new PressurePad(() => 0, undefined, undefined, store);
    const dev = device();
    await expect(input.connect(access(dev))).resolves.toBe(true);
    expect(input.ordered()).toBe(false);
    dev.emit(1, 0xff);
    expect(input.ordered()).toBe(true);
    await input.disconnect();
  }
});

it('LATER 2018: a reader made with no store saves nothing (only the page\'s own reader uses the page\'s storage)', async () => {
  const dev = device();
  const input = new PressurePad(() => 0);
  await input.connect(access(dev));
  dev.emit(1, 0xff);
  await input.disconnect();
  await input.connect(access(dev));
  expect(input.ordered()).toBe(false);
  await input.disconnect();
});
