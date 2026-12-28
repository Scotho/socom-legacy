import type { PadLike } from './gamepad';
import { pageSettings } from './pageStore';

/** Browser adaptation: Sony 054c:0268 USB reports, independently read through WebHID.
 * SDL HIDAPI PS3 HandleStatePacket / button_axis_offsets (research 373 §2).
 * WebHID separates report ID 1 from its payload; SDL's offsets include that byte.
 */
export type PressureButtonOrder = 'sony' | 'ps2-adapter';

/** Only identify from an unambiguous pressure/button pair observed on this connection. Research 373 §4.
 * VID/PID alone does not identify the digital layout: the tested adapter and Sony share it.
 */
export function pressureButtonOrder(reportId: number, data: DataView): PressureButtonOrder | null {
  if (reportId !== 1 || data.byteLength !== 48) return null;
  const bits = data.getUint8(1) | (data.getUint8(2) << 8) | (data.getUint8(3) << 16);
  const pairs = [[21, 12, 0], [20, 11, 5]] as const; // Triangle, R1: physical captures and SDL
  let sony = true, adapter = true, observed = false;
  for (const [pressure, sonyBit, adapterBit] of pairs) {
    if (data.getUint8(pressure) === 0) continue;
    observed = true;
    sony &&= !!(bits & (1 << sonyBit));
    adapter &&= !!(bits & (1 << adapterBit));
  }
  return !observed || sony === adapter ? null : sony ? 'sony' : 'ps2-adapter';
}

export function pressureReport(reportId: number, data: DataView, order: PressureButtonOrder = 'sony'): PadLike | null {
  if (reportId !== 1 || data.byteLength !== 48) return null;
  const byte = (i: number): number => data.getUint8(i - 1);
  const bits = byte(2) | (byte(3) << 8) | (byte(4) << 16);
  const bitOf = [14, 13, 15, 12, 10, 11, 8, 9, 0, 3, 1, 2, 4, 6, 7, 5, 16];
  const pressureOf = [24, 23, 25, 22, 20, 21, 18, 19, 0, 0, 0, 0, 14, 16, 17, 15, 0];
  const buttons = bitOf.map((bit, i) => {
    const offset = pressureOf[i]!;
    // The tested adapter's twelve pressure channels retain Sony's order, while its digital bits do not.
    // Read its pressure buttons from those channels; its four digital-only buttons were captured separately.
    const digitalBit = order === 'ps2-adapter' ? ({ 8: 8, 9: 9, 10: 10, 11: 11 } as Record<number, number>)[i] : bit;
    const digital = digitalBit !== undefined && (bits & (1 << digitalBit)) !== 0;
    const value = offset ? byte(offset) / 255 : digital ? 1 : 0;
    return { pressed: order === 'ps2-adapter' && offset !== 0 ? value > 0 : digital, value };
  });
  return { id: PRESSURE_PAD_ID, index: PRESSURE_PAD_INDEX, connected: true, mapping: 'standard', nativePressure: true,
    buttons, axes: [6, 7, 8, 9].map((i) => (byte(i) - 127.5) / 127.5) };
}
export const PRESSURE_PAD_ID = 'PlayStation USB · native pressure';
/**
 * DS3-PRESSURE (f) (a browser adaptation): the last input report's ID, its payload's length and first eight bytes in hex
 * (report ID -1 before any). DS3-SXS: the device's mode (`PressureHidMode`) and, under SXS, the last feature report 0's
 * length and head and the failed polls counted since the last one that answered.
 */
export interface PressureDiagnostics {
  reportId: number; length: number; head: string;
  mode?: PressureHidMode;
  feature?: { length: number; head: string; failures: number };
}
/**
 * DS3-SXS (product track; a browser adaptation, OT.R28 -- nothing of the game): what the WebHID device is, read from its
 * `collections` on open.
 * - `native`: Sony's own USB report 1 (input report 1 listed): the plain wired DS3, which `startDualShock3` wakes.
 * - `sxs`: DsHidMini's SXS mode: input report 0 and feature report 0, no input report 1. Measured on the owner's DS3
 *   under DsHidMini 3.28.0 (2026-11-29, a physical pad and a DevTools probe, not a capture of the original; research 373,
 *   "Windows: the stock driver and DsHidMini SXS"): one Joystick collection (usage page 1, usage 4); input report 0 is
 *   12 bytes with no pressure; feature report 0 answers 49 bytes, the report ID and then the DS3's own 48-byte USB state
 *   at SDL's offsets (Triangle's pressure measured at byte 22; the other eleven assumed at SDL's offsets, unverified).
 * - `other`: any other shape (DsHidMini's SDF or GPJ mode, an unknown driver), which this reader cannot read.
 * A device that lists no collections is read as `native`, today's path: it cannot be told.
 */
export type PressureHidMode = 'native' | 'sxs' | 'other';
interface HidCollection { usagePage?: number; usage?: number; inputReports?: readonly { reportId: number }[]; featureReports?: readonly { reportId: number }[] }
export function pressureHidMode(collections: readonly HidCollection[] | undefined): PressureHidMode {
  if (!collections || collections.length === 0) return 'native';
  const ids = (k: 'inputReports' | 'featureReports'): Set<number> => new Set(collections.flatMap((c) => (c[k] ?? []).map((r) => r.reportId)));
  const input = ids('inputReports'), feature = ids('featureReports');
  if (input.has(1)) return 'native';
  if (input.has(0) && feature.has(0)) return 'sxs';
  return 'other';
}
/**
 * DS3-SXS (a browser adaptation, no original; a browser measure): how often the reader polls feature report 0 under SXS
 * when no input report has asked for one (each input report asks too; never more than one read is in flight). Well inside
 * the 250 ms stale rule (`read`): about one frame at 60 Hz. The per-call latency of `receiveFeatureReport` is unmeasured;
 * the owner's next pad session measures it (LATER 1117).
 */
export const PRESSURE_SXS_POLL_MS_ADAPTATION = 16;
/**
 * DS3-SXS (a browser adaptation, no original): how many feature report 0 polls in a row may fail before the Connect row
 * says the reads are refused ('refused'). One failure is not said: a read can fail once while a pad is replugged.
 */
export const PRESSURE_SXS_REFUSED_POLLS_ADAPTATION = 3;
/**
 * DS3-SXS (a browser adaptation, no original; a browser measure): one window of a feature report 0 read -- each window a
 * read stays out counts one failure (so a device that never answers still reaches 'refused'), but no new read starts
 * until it settles: one read per device, ever (Codex, e8acfa7c9e and d75ad425ac). A late good answer for the same
 * session is taken and resets the count; one for an ended session only frees the device. Well over the poll period;
 * the real per-call latency is unmeasured (LATER 1117).
 */
export const PRESSURE_SXS_POLL_TIMEOUT_MS_ADAPTATION = 250;
export const PRESSURE_PAD_INDEX = 65536;

/**
 * LATER 2018 (DS3-TRIANGLE-NO-LOCK; product track, a browser adaptation, OT.R28 -- nothing of the game): the page's key for
 * the settled button order, one JSON record `{ [device]: PressureButtonOrder }` (`pressureOrderDevice` names the device),
 * listed in `./pageStore`'s inventory. Saved once a press settles the order, read on each connect / reopen, so the
 * one Triangle press is needed once per device ever, not on every load.
 */
export const PRESSURE_ORDER_KEY = 's2u.viewer.pressureOrder';
/** Where the settled order is read and written (`./padBinding` `PadBindingStore`'s shape). Either side may throw. */
export interface PressureOrderStore {
  read(key: string): string | null;
  save(key: string, value: string): void;
}
/** The page's own: `./pageStore` `pageSettings` (the page's settings path, guarded; a refused write is reported there). */
export const PAGE_PRESSURE_ORDER_STORE: PressureOrderStore = {
  read: (key) => pageSettings.get(key),
  save: (key, value) => { pageSettings.set(key, value); },
};
/**
 * LATER 2018: what "the same device" is for a saved order -- vendor and product, the WebHID mode, and the product name when
 * the browser gives one. A Sony pad and the tested PS2-to-USB adapter share 054c:0268 (research 373 §4) and, on the
 * native path, the report shape too, so nothing this reader has always tells them apart: the product name only may. The
 * mode is in the key so an order saved on one path is never restored on the other (under SXS the preset stands unless
 * an SXS press settled otherwise). The remaining risk -- two devices of one name on one mode -- is met in `take`: an order
 * restored or preset is only assumed, and the first firm Triangle or R1 press that contradicts it replaces it and is saved.
 */
export function pressureOrderDevice(device: { vendorId: number; productId: number; productName?: string }, mode: PressureHidMode): string {
  const hex = (n: number): string => n.toString(16).padStart(4, '0');
  return `${hex(device.vendorId)}:${hex(device.productId)}:${mode}${device.productName ? `:${device.productName}` : ''}`;
}
function readOrders(store: PressureOrderStore | null): Record<string, PressureButtonOrder> {
  try {
    const raw = store?.read(PRESSURE_ORDER_KEY);
    const v: unknown = raw ? JSON.parse(raw) : null;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: Record<string, PressureButtonOrder> = {};
    for (const [k, o] of Object.entries(v)) if (o === 'sony' || o === 'ps2-adapter') out[k] = o;
    return out;
  } catch { return {}; }   // unreadable storage or a record this build cannot read: nothing restored, the gate stays
}

interface ReportEvent { reportId: number; data: DataView }
interface HidDevice {
  vendorId: number; productId: number; opened: boolean;
  /** WebHID's product name (LATER 2018: part of the saved order's device key); absent on the older fakes. */
  productName?: string;
  /** WebHID's report descriptor by collection (DS3-SXS: `pressureHidMode`); absent on the older fakes. */
  collections?: readonly HidCollection[];
  open(): Promise<void>; close(): Promise<void>;
  receiveFeatureReport(reportId: number): Promise<DataView>;
  sendReport(reportId: number, data: BufferSource): Promise<void>;
  addEventListener(type: 'inputreport', cb: (e: ReportEvent) => void): void;
  removeEventListener(type: 'inputreport', cb: (e: ReportEvent) => void): void;
}
interface HidAccess {
  requestDevice(o: { filters: { vendorId: number; productId: number }[] }): Promise<HidDevice[]>;
  /** WebHID's devices this origin was already granted (no chooser, no gesture; LATER 2013 (i)); absent on the older fakes. */
  getDevices?(): Promise<HidDevice[]>;
  addEventListener(type: 'disconnect', cb: (e: { device: HidDevice }) => void): void;
  removeEventListener(type: 'disconnect', cb: (e: { device: HidDevice }) => void): void;
}

/**
 * PAD-DS3 (a browser adaptation, OT.R28; no original): how long a connected pad may send no input report before the
 * Connect row calls it silent -- "listed but silent", LATER 1117. Three seconds is long enough for a pad that streams
 * at USB rates (a report every few ms) to have spoken, and short enough that a player is not left waiting. B251: the same
 * time without a readable frame, after one, is a long stall (`PressurePad.standsDown`). Nothing of the game.
 */
export const PRESSURE_SILENT_MS_ADAPTATION = 3000;
/**
 * PAD-DS3 (a browser adaptation, no original; the review's finding 3): the longest the DS3 start sequence
 * (`startDualShock3`) may take on Connect before connect goes on without it -- a feature read that never settles must not
 * leave the row on "waking the controller..." for ever.
 */
export const PRESSURE_START_TIMEOUT_MS_ADAPTATION = 2000;
/**
 * DS3-PRESSURE (b) (product track; a browser adaptation, OT.R28 -- no original, nothing of the game): how many Triangle or
 * R1 presses (each counted once its pressure byte reaches `PRESSURE_UNREADABLE_FIRM_BYTE_ADAPTATION`, re-armed under
 * `PRESSURE_UNREADABLE_REARM_BYTE_ADAPTATION`; `pressureButtonOrder`'s pairs) whose button order stays unknown the reader
 * takes before the Connect row says 'unreadable'. A Sony pad or the tested adapter settles its order on its first press
 * (research 373 §4), so a handful of firm presses that settle nothing means a report this reader cannot read; eight is
 * small enough that a player trying a few presses reaches it, and large enough that a press or two caught mid-report does
 * not. A player who only ever touches lightly is never told (the price of never blaming a factory pad). It only changes a
 * line of words.
 */
export const PRESSURE_UNREADABLE_PRESSES_ADAPTATION = 8;
/**
 * DS3-PRESSURE (b), review F2: an undecided press counts only once its Triangle or R1 pressure byte reaches this (of 255):
 * a press firm enough that a DualShock 3's own digital bit is set with it, so a factory pad touched lightly eight times
 * (its bit has a threshold above zero pressure, research 373 section 2) is never blamed on a driver. A browser measure.
 */
export const PRESSURE_UNREADABLE_FIRM_BYTE_ADAPTATION = 0xc0;
/**
 * DS3-PRESSURE (b), re-review F1: a counted press re-arms once both bytes fall under this, not only at exactly 0, so a pad
 * or driver whose bytes rest a little above 0 still counts each firm press (a field resting at 0x40 or above never
 * re-arms: the count stops at one, quietly, and the readout still shows the bytes). Well under the firm byte, so it adds
 * no false count. A browser measure.
 */
export const PRESSURE_UNREADABLE_REARM_BYTE_ADAPTATION = 0x40;
/**
 * The Connect row's state (PAD-DS3): none (not connected); connecting (the browser's chooser is open, or the device is
 * opening); starting (opened, the start sequence is running); waiting (connected, no report yet, inside the silent time);
 * silent (connected, no report within it); reports (reports arrive, no partial face press seen yet, or the button order
 * is not identified); pressure (a face button read strictly between 0 and 1 -- a real partial press); unreadable
 * (DS3-PRESSURE (b): the last report was not report 1 of 48 bytes, or `PRESSURE_UNREADABLE_PRESSES_ADAPTATION` Triangle /
 * R1 presses left the button order unknown -- most likely a driver that changes the report; DS3-SXS: a device of mode
 * `other`, or under SXS a feature report 0 of another length); refused (DS3-SXS: under SXS,
 * `PRESSURE_SXS_REFUSED_POLLS_ADAPTATION` failures in a row -- a read that rejected, or a timeout window a read stayed
 * out, each read counted once whichever comes first and again for each further window it stays out).
 */
export type PressureLinkStatus = 'none' | 'connecting' | 'starting' | 'waiting' | 'silent' | 'reports' | 'pressure' | 'unreadable' | 'refused';

/**
 * PAD-DS3 part 1 (a browser adaptation, OT.R28; granted by the owner, 2026-11-23, relayed by the main controller). The
 * wired DualShock 3's USB start, as SDL does it: SDL_hidapi_ps3.c, `HIDAPI_DriverPS3_InitDevice`, the `!is_bluetooth`
 * branch, "Set the controller into report mode over USB": read feature report 0xF2, read feature report 0xF5, then write
 * a one-byte output report -- the report ID (0xF5) only, which is what SDL's one-byte `SDL_hid_write` carries under
 * hidapi's convention. Nothing else is sent: no LED, no rumble, no 0xF4 (Bluetooth only in SDL), no feature report.
 * A reading, not yet run on a physical DS3 (the owner's test, 2026-11-24). Any step may throw; the caller keeps going.
 * `stillWanted` (the delta review's finding): asked before each later step, so a sequence the caller has given up on
 * (its timeout passed, or the pad was disconnected or replaced) sends nothing more -- above all not the output report.
 */
export async function startDualShock3(device: Pick<HidDevice, 'receiveFeatureReport' | 'sendReport'>, stillWanted: () => boolean = () => true): Promise<void> {
  await device.receiveFeatureReport(0xf2);
  if (!stillWanted()) return;
  await device.receiveFeatureReport(0xf5);
  if (!stillWanted()) return;
  await device.sendReport(0xf5, new Uint8Array(0));
}

/**
 * Codex round 2 (FAIL at d75ad425ac): the devices with a feature report 0 read outstanding, across sessions -- each with
 * the sessions waiting for it to settle. A reconnect of the same device must not start a second read while the old one
 * is out; a different device starts its own. Weak: a dropped device leaves no entry.
 */
const readsOut = new WeakMap<object, Set<() => void>>();

/**
 * DS3-SXS: the poll timer -- runs `fn` every `PRESSURE_SXS_POLL_MS_ADAPTATION` and answers its stop. The page's is
 * `setInterval`; the tests inject their own.
 */
export type PressurePollTimer = (fn: () => void) => () => void;
const intervalTimer: PressurePollTimer = (fn) => { const id = setInterval(fn, PRESSURE_SXS_POLL_MS_ADAPTATION); return () => clearInterval(id); };
/** DS3-SXS review F3: a one-shot timer -- runs `fn` once after `ms`, and answers its cancel. Injected by the tests. */
export type PressureTimeout = (fn: () => void, ms: number) => () => void;
const onceTimer: PressureTimeout = (fn, ms) => { const id = setTimeout(fn, ms); return () => clearTimeout(id); };

/**
 * One explicit connection per page -- or, on a later load, the same pad re-opened from WebHID's already-granted list
 * (`reopen`, LATER 2013 (i)). Only the start sequence above is ever sent (to a `native` device only), and under SXS
 * feature report 0 is only read; no background permission requests.
 */
export class PressurePad {
  private connectedAt = -1;
  private gotReport = false;
  private pressureSeen = false;
  private device: HidDevice | null = null;
  private access: HidAccess | null = null;
  private frame: PadLike | null = null;
  private at = 0;
  private connecting = false;
  private starting = false;
  private needsRest = false;
  /** B251: a long stall was seen (`standsDown`); let go by a frame with every button up (`take`). */
  private stalled = false;
  private order: PressureButtonOrder | null = null;
  /**
   * LATER 2018: the order was seen on this connection (a press settled it); false while it is only assumed (preset under
   * SXS, or restored from the store) -- then a firm press that contradicts it still replaces it (`take`).
   */
  private orderSeen = false;
  /** LATER 2018: the open device's key in the saved orders (`pressureOrderDevice`); null with none. */
  private orderKey: string | null = null;
  /** DS3-PRESSURE (b): the last report was not report 1 of 48 bytes; Triangle / R1 presses that settled no order; one is down. */
  private shapeBad = false;
  private undecided = 0;
  private undecidedDown = false;
  /** DS3-PRESSURE (f): the last report's readout (`diagnostics`); null before one. */
  private last: PressureDiagnostics | null = null;
  /** DS3-SXS: the open device's mode; the poll's stop, its read in flight, its last answer, and its failures in a row. */
  private hidMode: PressureHidMode | null = null;
  private stopPoll: (() => void) | null = null;
  private polling = false;
  private feature: { length: number; head: string } | null = null;
  private featureBad = false;
  private failures = 0;
  /** DS3-SXS: counts the disconnects, so a read answered after one (even for the same device reconnected) is dropped. */
  private session = 0;
  constructor(private readonly clock: () => number = () => performance.now(), private readonly timer: PressurePollTimer = intervalTimer,
    private readonly timeout: PressureTimeout = onceTimer,
    /** LATER 2018: where the settled order is kept across loads; none (the default: a test's own reader) keeps nothing. */
    private readonly store: PressureOrderStore | null = null) {}
  /** DS3-SXS: read-only; the connected device's mode, or null with none. It sends nothing. */
  mode(): PressureHidMode | null { return this.device?.opened ? this.hidMode : null; }
  /**
   * LATER 2013 (ii): read-only; the button order is known (`pressureButtonOrder`, settled by one Triangle or R1 press whose
   * pressure byte and digital bit agree) on the open device. Until then `read` gives the all-zero neutral pad, which the
   * pages do not read (B251, `standsDown`): the normal pad works, without pressure.
   * LATER 2018: known from the open, with no press, under SXS (the Sony order preset) and for
   * a device whose order was saved before (`PRESSURE_ORDER_KEY`). It sends nothing.
   */
  ordered(): boolean { return !!this.device?.opened && this.order !== null; }
  /** PAD-DS3: read-only; the Connect row's state. It sends nothing. */
  status(): PressureLinkStatus {
    if (this.starting && this.device?.opened) return 'starting';
    if (this.connecting) return 'connecting';
    if (!this.device?.opened) return 'none';
    if (this.hidMode === 'other') return 'unreadable';
    if (this.hidMode === 'sxs' && this.failures >= PRESSURE_SXS_REFUSED_POLLS_ADAPTATION) return 'refused';
    if (this.featureBad) return 'unreadable';
    if (!this.order && (this.shapeBad || this.undecided >= PRESSURE_UNREADABLE_PRESSES_ADAPTATION)) return 'unreadable';
    if (this.pressureSeen) return 'pressure';
    if (this.gotReport) return 'reports';
    return this.clock() - this.connectedAt >= PRESSURE_SILENT_MS_ADAPTATION ? 'silent' : 'waiting';
  }
  /** DS3-PRESSURE (f): read-only; the last report's ID, length and first eight bytes, or null. It sends nothing. */
  diagnostics(): PressureDiagnostics | null {
    // Codex F1: under SXS a counted failure is a readout too (a first read that hangs says so before any answer).
    if (!this.last && !this.feature && !(this.hidMode === 'sxs' && this.failures > 0)) return null;
    const d: PressureDiagnostics = { ...(this.last ?? { reportId: -1, length: 0, head: '' }) };
    if (this.hidMode) d.mode = this.hidMode;
    if (this.hidMode === 'sxs') d.feature = { ...(this.feature ?? { length: 0, head: '' }), failures: this.failures };
    return d;
  }
  private report = (e: ReportEvent): void => {
    this.gotReport = true;
    this.last = { reportId: e.reportId, length: e.data.byteLength, head: headOf(e.data) };
    // DS3-SXS: under SXS the input report (report 0, 12 bytes) carries no pressure. It is no unreadable report, only the
    // cue to read feature report 0, which holds the pad's own state (`poll`).
    if (this.hidMode === 'sxs') { this.poll(); return; }
    if (this.hidMode === 'other') return;
    // DS3-PRESSURE (b): a report of another shape is dropped (as `pressureReport` would) and said ('unreadable').
    this.shapeBad = e.reportId !== 1 || e.data.byteLength !== 48;
    if (this.shapeBad) return;
    this.take(e.data);
  };
  /**
   * DS3-SXS: one read of feature report 0, unless one is in flight. 49 bytes is the report ID and the 48-byte state (byte 0
   * skipped); 48 is the state as is; any other length is unreadable. A refused or failed read never throws out of here:
   * it is counted (`PRESSURE_SXS_REFUSED_POLLS_ADAPTATION`) and said by `status`. An answer for a device that is no longer
   * the connected one is dropped.
   */
  private poll = (): void => {
    const device = this.device;
    if (this.polling || !device?.opened || this.hidMode !== 'sxs') return;
    this.polling = true;
    const session = this.session;
    const current = (): boolean => this.session === session && this.device === device;
    // Codex (FAIL at e8acfa7c9e and d75ad425ac): at most ONE read is ever outstanding at the DEVICE, across sessions --
    // `polling` stays set until it settles, even past its timeout, and a session that finds its device's read still out
    // (a reconnect while it hangs) issues none: it waits on that read. Each PRESSURE_SXS_POLL_TIMEOUT_MS_ADAPTATION window
    // counts a failure for this session (a device that never answers still reaches 'refused'); a late good answer for
    // this session is taken and resets the count; an ended session's answer only frees the device. The review round 2's
    // finding 3: a read a window has counted is not counted again when it then rejects.
    let settled = false;
    let counted = false;
    let cancel = (): void => {};
    const arm = (): void => {
      cancel = this.timeout(() => { if (settled || !current()) return; this.failures++; counted = true; arm(); }, PRESSURE_SXS_POLL_TIMEOUT_MS_ADAPTATION);
    };
    const out = readsOut.get(device);
    if (out) {
      arm();
      out.add(() => { settled = true; cancel(); if (current()) this.polling = false; });
      return;
    }
    const waiting = new Set<() => void>();
    readsOut.set(device, waiting);
    arm();
    let pending: Promise<DataView>;
    try { pending = device.receiveFeatureReport(0); } catch (e) { pending = Promise.reject(e); }
    void pending.then((data) => {
      if (!current()) return;
      this.failures = 0;
      this.gotReport = true;
      this.feature = { length: data.byteLength, head: headOf(data) };
      this.featureBad = data.byteLength !== 49 && data.byteLength !== 48;
      if (this.featureBad) return;
      // The measured layout (research 373): SDL's offsets past the report ID, so `pressureReport` reads it as report 1's payload.
      this.take(data.byteLength === 49 ? new DataView(data.buffer, data.byteOffset + 1, 48) : data);
    }, () => { if (current() && !counted) this.failures++; })
      .finally(() => {
        settled = true; cancel();
        readsOut.delete(device);
        for (const wake of waiting) wake();   // a later session on this device may read now; nothing else of it is touched
        if (current()) this.polling = false;
      });
  };
  /** The 48-byte USB state (native report 1's payload, or SXS's feature report 0 past its ID) into the frame. */
  private take(data: DataView): void {
    if (!this.orderSeen) {
      const seen = pressureButtonOrder(1, data);
      // LATER 2018: with no order, the first press settles it as before (LATER 2013). An assumed order (the SXS preset, or
      // one restored) is confirmed or replaced only by a FIRM press (PRESSURE_UNREADABLE_FIRM_BYTE_ADAPTATION): at that
      // pressure a DualShock 3's own digital bit is set, so a light press with another button held never flips it.
      const firm = Math.max(data.getUint8(21), data.getUint8(20)) >= PRESSURE_UNREADABLE_FIRM_BYTE_ADAPTATION;
      if (seen && (!this.order || firm)) {
        this.order = seen; this.orderSeen = true;
        this.saveOrder(seen);
      }
    }
    // Until identified, keep the connected identity neutral rather than guessing and triggering another action.
    if (!this.order) {
      // DS3-PRESSURE (b): a Triangle (21) or R1 (20) press that settled no order counts once, when its pressure byte reaches
      // PRESSURE_UNREADABLE_FIRM_BYTE_ADAPTATION (a light touch under the pad's digital threshold never counts); it re-arms
      // once both fall under PRESSURE_UNREADABLE_REARM_BYTE_ADAPTATION (a pad resting at 1-2 still re-arms).
      const peak = Math.max(data.getUint8(21), data.getUint8(20));
      if (peak >= PRESSURE_UNREADABLE_FIRM_BYTE_ADAPTATION && !this.undecidedDown) { this.undecided++; this.undecidedDown = true; }
      if (peak < PRESSURE_UNREADABLE_REARM_BYTE_ADAPTATION) this.undecidedDown = false;
      return;
    }
    const frame = pressureReport(1, data, this.order);
    if (frame) {
      const now = this.clock();
      // Face buttons (Cross, Circle, Square, Triangle) strictly between 0 and 1: a real partial press. Not
      // `pressureDetect`'s 0.05..0.95 band (it would import this module's ids back: a cycle); a light press under 0.05 counts.
      if (frame.buttons.slice(0, 4).some((b) => b.value > 0 && b.value < 1)) this.pressureSeen = true;
      if (this.frame && now - this.at > 250) this.needsRest = true;
      if (frame.buttons.every((b) => !b.pressed && b.value === 0)) { this.needsRest = false; this.stalled = false; }
      this.frame = frame; this.at = now;
    }
  }
  /** LATER 2018: keep `order` for the open device; a store that cannot be read or written keeps nothing and throws nothing. */
  private saveOrder(order: PressureButtonOrder): void {
    if (!this.store || !this.orderKey) return;
    const orders = readOrders(this.store);
    if (orders[this.orderKey] === order) return;
    orders[this.orderKey] = order;
    try { this.store.save(PRESSURE_ORDER_KEY, JSON.stringify(orders)); } catch { /* kept for this connection only */ }
  }
  /**
   * DS3-SXS: read-only; the last frame while it is fresh (inside `read`'s 250 ms), else null -- for the Pressure
   * controller setup's meters, which must not mark the frame stale as `read` does. It sends nothing.
   */
  peek(): PadLike | null {
    return this.device?.opened && this.frame && this.clock() - this.at <= 250 ? this.frame : null;
  }
  private lost = (e: { device: HidDevice }): void => { if (e.device === this.device) void this.disconnect(); };
  read(): PadLike | null {
    // Browser adaptation: stale USB input must not leave movement or fire held after reports stop.
    if (!this.device?.opened) return null;
    if (this.frame && this.clock() - this.at <= 250 && !this.needsRest) return this.frame;
    if (this.frame) this.needsRest = true;
    // Keep its identity present: GamePad must not fall back to another person's device when USB reports pause. Whether
    // this neutral pad counts as a pad at all is the pad list's to say (B251: `standsDown`, `./controllerInput` `connectedPads`).
    return { id: PRESSURE_PAD_ID, index: PRESSURE_PAD_INDEX, connected: true, mapping: 'standard', nativePressure: true, stanceCancelled: true,
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), axes: [0, 0, 0, 0] };
  }
  /**
   * B251 (product track; a browser adaptation, OT.R28 -- no original, nothing of the game): the open device has nothing to
   * read, so `read`'s neutral pad is only a stand-in and must not keep a working pad from being read.
   * - 'never': no readable frame on this connection -- no report at all, reports whose button order is not known yet, a
   *   mode this reader cannot read, or SXS reads refused or of a wrong length.
   * - 'stalled': it gave one, then none for `PRESSURE_SILENT_MS_ADAPTATION`; so until a frame with every button up, so
   *   the page never comes back to this pad with a button held.
   * - null: neither (a stall shorter than that keeps `read`'s neutral pad), or no open device.
   */
  standsDown(): 'never' | 'stalled' | null {
    if (!this.device?.opened) return null;
    if (!this.frame) return 'never';
    if (this.clock() - this.at >= PRESSURE_SILENT_MS_ADAPTATION) this.stalled = true;
    return this.stalled ? 'stalled' : null;
  }
  /**
   * Connect: the browser's chooser (`requestDevice`). LATER 2013 (i): with `o.granted` (`reopen`'s path) the first
   * 054c:0268 of the devices this origin was already granted (`getDevices`: no chooser, no gesture), none answering false;
   * opened and read the same way either way. One body for both, so Connect's own steps and timing are unchanged.
   */
  async connect(access = (globalThis.navigator as unknown as { hid?: HidAccess })?.hid, o: { granted?: boolean } = {}): Promise<boolean> {
    if (!access) throw new Error('This browser does not offer WebHID. Use a browser with USB HID support.');
    if (this.connecting) return false;
    this.connecting = true;
    try {
      const device = o.granted
        ? (await access.getDevices?.() ?? []).find((d) => d.vendorId === 0x054c && d.productId === 0x0268)
        : (await access.requestDevice({ filters: [{ vendorId: 0x054c, productId: 0x0268 }] }))[0];
      if (!device) return false;
      if (device.vendorId !== 0x054c || device.productId !== 0x0268) throw new Error('Unsupported pressure controller.');
      await this.disconnect();
      await device.open();
      this.device = device; this.access = access;
      this.connectedAt = this.clock(); this.gotReport = false; this.pressureSeen = false;
      this.hidMode = pressureHidMode(device.collections);
      // LATER 2018: the order known from the open where it can be -- an order this device settled before (saved per device
      // and mode, `pressureOrderDevice`), else under SXS the Sony order. Both only assumed: a firm press that contradicts
      // one replaces it (`take`). A native device with nothing saved keeps the gate: the PS2-to-USB adapter is real.
      // SXS mode implies the Sony order -- unverified; the only check is the owner's own pad. (DsHidMini drives a real
      // DualShock 3; no adapter under DsHidMini has been seen, and none was tried.)
      this.orderKey = pressureOrderDevice(device, this.hidMode);
      this.order = readOrders(this.store)[this.orderKey] ?? (this.hidMode === 'sxs' ? 'sony' : null);
      this.orderSeen = false;
      device.addEventListener('inputreport', this.report);
      access.addEventListener('disconnect', this.lost);
      // DS3-SXS: DsHidMini already runs the pad, so no wake sequence: its state is read from feature report 0, on each
      // input report and on the timer (a quiet input stream still refreshes). A device of another shape gets neither.
      if (this.hidMode === 'sxs') { this.stopPoll = this.timer(this.poll); this.poll(); }
      if (this.hidMode !== 'native') return true;
      // PAD-DS3 part 1: the start sequence, once, after open() and with the listeners already on so no report is missed.
      // A failure is not fatal: the device stays open and, if nothing arrives, the status reaches 'silent' by the timeout.
      this.starting = true;
      // The review's finding 3: a feature read that never settles must not hold 'starting' (and `connecting`) for ever --
      // the sequence races PRESSURE_START_TIMEOUT_MS_ADAPTATION; on the timeout connect goes on, and silence says the rest.
      let timer: ReturnType<typeof setTimeout> | undefined;
      // The delta review's finding: once the race is over (done, failed or timed out) or this device is no longer the
      // connected one, a still-running sequence sends nothing more (`startDualShock3`'s stillWanted).
      let wanted = true;
      try {
        await Promise.race([
          startDualShock3(device, () => wanted && this.device === device),
          new Promise<void>((done) => { timer = setTimeout(done, PRESSURE_START_TIMEOUT_MS_ADAPTATION); }),
        ]);
      } catch { /* the pad may still stream; silence says so after the timeout */ } finally { clearTimeout(timer); wanted = false; }
      this.starting = false;
      // The silent time runs from the end of the sequence, so a slow start is not counted as silence.
      if (this.device === device) this.connectedAt = this.clock();
      return true;
    } finally { this.connecting = false; this.starting = false; }
  }
  /**
   * LATER 2013 (i) (DS3-SXS-ROWS; product track, a browser adaptation, OT.R28 -- nothing of the game): the WebHID link is
   * per document, so a reload or a navigation (joining a room is a `location.assign`) dropped it. On load the page asks
   * WebHID for the devices this origin was ALREADY granted (`getDevices()`: no chooser, no user gesture, never
   * `requestDevice`) and opens the first 054c:0268 among them exactly as Connect opens the chosen one (`connect`'s one body: the same
   * start sequence for a `native` pad, the same SXS poll). Answers whether it opened one. Nothing to do -- no WebHID, no
   * `getDevices`, nothing granted, a pad already open or a Connect under way -- answers false; it never throws (a refused
   * `getDevices` or a failed open is false too, and leaves the reader at 'none').
   */
  async reopen(access = (globalThis.navigator as unknown as { hid?: HidAccess } | undefined)?.hid): Promise<boolean> {
    if (!access?.getDevices || this.connecting || this.device?.opened) return false;
    try {
      return await this.connect(access, { granted: true });
    } catch {
      await this.disconnect();
      return false;
    }
  }
  async disconnect(): Promise<void> {
    const device = this.device;
    this.device = null; this.frame = null; this.needsRest = false; this.stalled = false; this.order = null; this.orderSeen = false; this.orderKey = null;
    this.connectedAt = -1; this.gotReport = false; this.pressureSeen = false;
    this.shapeBad = false; this.undecided = 0; this.undecidedDown = false; this.last = null;
    this.stopPoll?.(); this.stopPoll = null; this.polling = false; this.session++;
    this.hidMode = null; this.feature = null; this.featureBad = false; this.failures = 0;
    this.access?.removeEventListener('disconnect', this.lost); this.access = null;
    if (!device) return;
    device.removeEventListener('inputreport', this.report);
    try { if (device.opened) await device.close(); } catch { /* unplugged already */ }
  }
}
/** The page's reader; LATER 2018: its settled orders kept in the page's storage (`PRESSURE_ORDER_KEY`). */
export const pressurePad = new PressurePad(undefined, undefined, undefined, PAGE_PRESSURE_ORDER_STORE);

/** The first eight bytes of `data` in hex (the readout's head). */
function headOf(data: DataView): string {
  return Array.from({ length: Math.min(8, data.byteLength) }, (_, i) => data.getUint8(i).toString(16).padStart(2, '0')).join(' ');
}
