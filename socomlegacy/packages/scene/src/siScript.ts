/**
 * `OBJECT_MOTION_SI_SCRIPT` (zAnim set 0, command 26): a node flown along a SoftImage script's frames (research 237 s6;
 * the decode `CMD26-chopper-decode.md`, sha256 413c1547..., atlas-parity, 2026-11-28 -- reading, pending review).
 *
 * - Registration: r0004 `FUN_0025c260`'s 26th entry (D4:L113225; name 0x418070 `OBJECT_MOTION_SI_SCRIPT`), begin 0x25fcb0,
 *   tick `FUN_0025fbc0`, no end; r0001 `FUN_0025bc20` D:L106890 (begin 0x25f140, tick `FUN_0025f050`).
 * - The record (`decodeSiScriptCommand`): +4 the u16 count of 60-byte sub-records from +8 (stride 0x3c, D:L108567 in
 *   `FUN_0025f050`); in each, +4 the flags (0x10 hold the key, 1 add the offset), +5 the node (a reference of the running
 *   animation, `FUN_0026f4e0` D:L108596), +7 the script (an index into the animation's set's SoftImage list,
 *   `FUN_0026c820` D:L108606), +0x14..+0x1c the offset; +0xc (the time into the frame), +0x10 (the byte cursor) and +0x38
 *   (the frames run) are the command's own runtime (`SiSubState`).
 * - The script's data (`Script_Data`, `readSiFrames`): frames of a 16-byte header (+0 the track flags: 1 a position, 2 a
 *   rotation, 4 a third track skipped; +4 the start and +8 the end, seconds on the command's clock) and one 80-byte track
 *   per flag bit (D:L108620-108632).
 * - The tick (`siScriptTick`, `FUN_0025f050` D:L108529-108573 -> `FUN_0025f1b0` D:L108576-108646 -> `FUN_0025f3c0`
 *   D:L108649-108801; r0004 `FUN_0025fbc0` / `FUN_0025fd20` / `FUN_0025ff30`, D4:L114958-115230): every sub-record steps by
 *   the same dt from the command's clock, the pose sampled in closed form at the step's end (no integration: frame-rate
 *   independent); the command is done when every sub-record's cursor has reached its script's end, and hands on the least
 *   time any sub-record left over.
 *
 * Nothing here collides or plays: the tick calls only the node lookup, the script lookup and the node's two setters.
 */

export type SiVec3 = [number, number, number];
export type SiQuat = [number, number, number, number];

/**
 * CMD26_BEGIN_BODY_READING (research 237 s6; was `CMD26_BEGIN_BODY_PLACEHOLDER`, retired 2026-11-29 by the review of
 * e45123ab25): the begin (r0004 0x25fcb0-0x25fd1f, r0001 0x25f140-0x25f1a7, 112 bytes) has no body in either decompiled
 * export; read from both ELFs' instructions it is a loop over the u16 count at +4, sub-records of stride 60 from +8, that
 * zeroes each one's +0x10 cursor, +0xc time and +0x38 count -- word for word the same in the two, no call, nothing loaded
 * -- which is what the tick needs to run from frame 0 (it never resets +0x10 itself). The port starts every begin from
 * that state. [reading, pending review: a disassembly, not the decompiled text; no capture.]
 */
export const CMD26_BEGIN_BODY_READING = 'resetsEachSubRecord' as const;

/**
 * CMD26_QUAT_W_READING (research 237 s6; was `CMD26_QUAT_W_PLACEHOLDER`, retired 2026-11-29 by the review of
 * e45123ab25): the rotation is `FUN_003070c0(exp(v), key)` (r0001 D:L206148-206162; r0004 `FUN_00324460`): a Hamilton
 * product, exp(v) on the left -- x, y, z exp(v) x key + key.w exp(v) + exp(v).w key, w exp(v).w key.w - exp(v) . key. The
 * decompiled line that writes w is mangled in both exports ("w - (fStack_4 + dot)"); the two functions' instructions,
 * read from the ELFs, are the same and give the Hamilton w. Then `FUN_00307270` (D:L206210-206219) normalises by
 * sqrt(w^2 + x^2 + y^2 + z^2). [reading, pending review: a disassembly, not the decompiled text; no capture.]
 */
export const CMD26_QUAT_W_READING = 'hamilton' as const;

/** One 80-byte track: +0 the key (xyzw), +0x10 the linear rate, +0x20 / +0x30 / +0x40 each axis's cubic a, b, c, d. */
export interface SiTrack {
  key: SiQuat;
  rate: SiVec3;
  /** Per axis x, y, z: [a, b, c, d] of a + u(b + u(c + u d)) (D:L108729-108741, D:L108775-108781). */
  cubic: [readonly number[], readonly number[], readonly number[]];
}

/** One frame of `Script_Data`: its byte offset, the header's flags and times, and its tracks. */
export interface SiFrame {
  at: number;
  /** The header's +0 word: 1 a position track, 2 a rotation track, 4 a third track the tick skips unread. */
  flags: number;
  start: number;
  end: number;
  position: SiTrack | null;
  rotation: SiTrack | null;
  /** 16 + 80 per flag bit: the cursor's advance (D:L108620-108632). */
  size: number;
}

/** A SoftImage script as the tick reads it: `Script_Params` +4 bit 0 (spline, D:L108724) and its frames. */
export interface SiScript {
  spline: boolean;
  /** `Script_Params` +0x10: the data's size, the cursor's end (D:L108613, D:L108633). */
  size: number;
  frames: readonly SiFrame[];
}

function track(v: DataView, o: number): SiTrack {
  const f = (k: number): number => v.getFloat32(o + 4 * k, true);
  return {
    key: [f(0), f(1), f(2), f(3)],
    rate: [f(4), f(5), f(6)],
    cubic: [[f(8), f(9), f(10), f(11)], [f(12), f(13), f(14), f(15)], [f(16), f(17), f(18), f(19)]],
  };
}

/** Bytes a frame of `flags` takes: the header and one track per bit 1, 2, 4. */
export function siFrameSize(flags: number): number {
  return 16 + ((flags & 1) ? 80 : 0) + ((flags & 2) ? 80 : 0) + ((flags & 4) ? 80 : 0);
}

/** `Script_Data` to its frames, in order (the walk the cursor makes). Throws on a frame that runs past the data. */
export function readSiFrames(data: Uint8Array): SiFrame[] {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const out: SiFrame[] = [];
  let at = 0;
  while (at < data.byteLength) {
    if (at + 16 > data.byteLength) throw new Error(`SI script: a frame header at ${at} runs past ${data.byteLength} bytes`);
    const flags = v.getUint32(at, true), size = siFrameSize(flags);
    if (at + size > data.byteLength) throw new Error(`SI script: the frame at ${at} (flags ${flags}) runs past ${data.byteLength} bytes`);
    let p = at + 16;
    const position = (flags & 1) ? track(v, p) : null;
    if (flags & 1) p += 80;
    const rotation = (flags & 2) ? track(v, p) : null;
    out.push({ at, flags, start: v.getFloat32(at + 4, true), end: v.getFloat32(at + 8, true), position, rotation, size });
    at += size;
  }
  return out;
}

/** A script from its `Script_Params` word and its `Script_Data`. */
export function siScriptOf(word: number, data: Uint8Array): SiScript {
  return { spline: (word & 1) !== 0, size: data.byteLength, frames: readSiFrames(data) };
}

/** One sub-record of a command-26 record (60 bytes from +8 + 60 k). */
export interface SiSub {
  /** +4: 0x10 holds the frame's key (no curve), 1 adds `offset` to the position (D:L108723, D:L108753-108757). */
  flags: number;
  /** +5 (a signed byte): the node, a reference of the running animation; 0 ends the sub-record at once (D:L108595). */
  node: number;
  /** +7: the script, an index into the animation's set's SoftImage list. */
  script: number;
  /** +0x14..+0x1c. */
  offset: SiVec3;
}

/** A command-26 record's bytes to its sub-records (+4 the count; 0 ends the command at once, D:L108543). */
export function decodeSiScriptCommand(bytes: Uint8Array): SiSub[] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = bytes.byteLength >= 6 ? v.getUint16(4, true) : 0;
  const out: SiSub[] = [];
  for (let k = 0; k < n; k++) {
    const o = 8 + 60 * k;
    if (o + 60 > bytes.byteLength) break;
    out.push({ flags: bytes[o + 4]!, node: v.getInt8(o + 5), script: bytes[o + 7]!, offset: [v.getFloat32(o + 0x14, true), v.getFloat32(o + 0x18, true), v.getFloat32(o + 0x1c, true)] });
  }
  return out;
}

/** `FUN_003067b0` (D:L205820-205845): the quaternion of the log `v` -- (v sin|v| / |v|, cos|v|), the identity at 0. */
export function siQuatExp(v: SiVec3): SiQuat {
  const n2 = v[2] * v[2] + v[0] * v[0] + v[1] * v[1];
  if (n2 === 0) return [0, 0, 0, 1];
  const n = Math.sqrt(n2), s = Math.sin(n) / n;
  return [v[0] * s, v[1] * s, v[2] * s, Math.cos(n)];
}

/** `FUN_003070c0` (D:L206148-206162): a (x) b, `CMD26_QUAT_W_READING`'s w. */
export function siQuatMul(a: SiQuat, b: SiQuat): SiQuat {
  return [
    a[1] * b[2] - a[2] * b[1] + b[3] * a[0] + a[3] * b[0],
    a[2] * b[0] - a[0] * b[2] + b[3] * a[1] + a[3] * b[1],
    a[0] * b[1] - a[1] * b[0] + b[3] * a[2] + a[3] * b[2],
    a[3] * b[3] - (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]),
  ];
}

/** `FUN_00307270` (D:L206210-206219): q / sqrt(w^2 + x . x). */
export function siQuatNormalize(q: SiQuat): SiQuat {
  const k = 1 / Math.sqrt(q[3] * q[3] + (q[0] * q[0] + q[1] * q[1] + q[2] * q[2]));
  return [q[0] * k, q[1] * k, q[2] * k, q[3] * k];
}

const cubicAt = (c: readonly number[], u: number): number => c[0]! + u * (c[1]! + u * (c[2]! + u * c[3]!));

/** The position track at `u` seconds into its frame (D:L108722-108759): the curve, the line, or the key; plus the offset. */
export function siPosition(t: SiTrack, u: number, spline: boolean, sub: Pick<SiSub, 'flags' | 'offset'>): SiVec3 {
  let p: SiVec3;
  if ((sub.flags & 0x10) === 0) {
    p = spline ? [cubicAt(t.cubic[0], u), cubicAt(t.cubic[1], u), cubicAt(t.cubic[2], u)]
      : [t.key[0] + t.rate[0] * u, t.key[1] + t.rate[1] * u, t.key[2] + t.rate[2] * u];
  } else {
    p = spline ? [t.cubic[0][0]!, t.cubic[1][0]!, t.cubic[2][0]!] : [t.key[0], t.key[1], t.key[2]];
  }
  if ((sub.flags & 1) !== 0) p = [p[0] + sub.offset[0], p[1] + sub.offset[1], p[2] + sub.offset[2]];
  return p;
}

/**
 * The rotation track at `u` (D:L108761-108796): the log v -- the rate x u (`FUN_00309180`) or each axis's curve --
 * made a quaternion (`siQuatExp`) on the left of the key (`siQuatMul`) and normalised; with flag 0x10, the key as is.
 */
export function siRotation(t: SiTrack, u: number, spline: boolean, sub: Pick<SiSub, 'flags'>): SiQuat {
  if ((sub.flags & 0x10) !== 0) return [t.key[0], t.key[1], t.key[2], t.key[3]];
  const v: SiVec3 = spline ? [cubicAt(t.cubic[0], u), cubicAt(t.cubic[1], u), cubicAt(t.cubic[2], u)] : [t.rate[0] * u, t.rate[1] * u, t.rate[2] * u];
  return siQuatNormalize(siQuatMul(siQuatExp(v), t.key));
}

/** A sub-record's runtime: +0xc the time into the frame, +0x10 the byte cursor, +0x38 the frames run (`CMD26_BEGIN_BODY_READING`: zero at the begin). */
export interface SiSubState { time: number; cursor: number; count: number }

/** What one sub-record's step wrote: the node's own translation and rotation (`FUN_003157d0`, `FUN_00315790`), where its frame has them. */
export interface SiPose { translation?: SiVec3; rotation?: SiQuat }

function frameAt(script: SiScript, cursor: number): SiFrame | undefined {
  // The frames are in cursor order; a cursor always stands at a frame's start (it advances by `size` only).
  let lo = 0, hi = script.frames.length - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1, f = script.frames[m]!;
    if (f.at === cursor) return f;
    if (f.at < cursor) lo = m + 1; else hi = m - 1;
  }
  return undefined;
}

/**
 * `FUN_0025f3c0` (D:L108649-108801): one frame's step from the clock `t` by `left.dt`. Returns the time consumed; leaves the
 * rest in `left.dt`; writes the pose through `write`. A frame not begun yet takes all the time (D:L108681-108682); the gap
 * to its start is consumed first (D:L108685-108689); past its end, when the next frame has the same flags and starts within
 * this step its pose is skipped (D:L108691-108713), else the step is clamped to the end (D:L108714-108718).
 */
function applyFrame(t: number, s: SiSubState, sub: SiSub, script: SiScript, f: SiFrame, left: { dt: number }, write: (p: SiPose) => void): number {
  const dt = left.dt;
  let gap = 0;
  if (t + dt < f.start) { left.dt = 0; return dt; }
  if (t < f.start) { gap = f.start - t; left.dt = dt - gap; t = f.start; }
  let step = left.dt;
  if (f.end < t + step) {
    const time = s.time, cursor = s.cursor;
    s.count++; s.cursor += f.size; s.time = 0;
    const next = s.cursor < script.size ? frameAt(script, s.cursor) : undefined;
    if (next && next.flags === f.flags && next.start < t + left.dt) {
      left.dt -= f.end - t;
      s.time = f.end;
      s.cursor = cursor;
      return gap + (f.end - t);
    }
    s.cursor = cursor; s.time = time; s.count--;
    step = f.end - t;
  }
  s.time += step;
  const pose: SiPose = {};
  if (f.position) pose.translation = siPosition(f.position, s.time, script.spline, sub);
  if (f.rotation) pose.rotation = siRotation(f.rotation, s.time, script.spline, sub);
  if (f.position || f.rotation) write(pose);
  left.dt -= step;
  return gap + step;
}

/**
 * `FUN_0025f1b0` (D:L108576-108646): one sub-record's tick from the command's clock `clock` by `left.dt`, the rest left in
 * `left.dt`. True when it is done -- its script's end reached (D:L108613, D:L108633) -- and also at once for a cursor
 * already at the end: an empty `Script_Data` (MP6's six `f18_*.zan`) ends in the tick it begins, the time untouched.
 */
export function siSubTick(s: SiSubState, sub: SiSub, script: SiScript, clock: number, left: { dt: number }, write: (p: SiPose) => void): boolean {
  if (script.size <= s.cursor) return true;
  let t = clock, done = false;
  for (;;) {
    const f = frameAt(script, s.cursor);
    if (!f) return true;                                  // not a frame's start: no frame the port can read (never on the disc)
    t += applyFrame(t, s, sub, script, f, left, write);
    if (left.dt > 0) {
      s.count++;
      s.cursor += f.size;
      s.time = 0;
      if (script.size <= s.cursor) done = true;
    }
    if (left.dt <= 0) break;
    if (done) return true;
  }
  return done;
}

/** One sub-record resolved for the tick: its record, its node and script (null: done at once, D:L108595-108611), its state. */
export interface SiSubRun { sub: SiSub; script: SiScript | null; resolved: boolean; state: SiSubState; write: (p: SiPose) => void }

/**
 * `FUN_0025f050` (D:L108529-108573): every sub-record ticked by the same `dt` from `clock`; done only when every one is,
 * the time left over the least any left (a done one leaves its dt whole). A record of no sub-records is done at once.
 */
export function siScriptTick(runs: readonly SiSubRun[], clock: number, dt: number): { done: boolean; left: number } {
  if (runs.length === 0) return { done: true, left: dt };
  let done = true, least = dt;
  for (const r of runs) {
    const left = { dt };
    const d = !r.resolved || r.script === null ? true : siSubTick(r.state, r.sub, r.script, clock, left, r.write);
    if (!d) done = false;
    if (left.dt <= least) least = left.dt;
  }
  return { done, left: least };
}

/** A new sub-record state, as the begin leaves it (`CMD26_BEGIN_BODY_READING`). */
export function siBeginState(): SiSubState {
  return { time: 0, cursor: 0, count: 0 };
}

/** A script's last frame's end: when its flight is over on the command's clock (0 for an empty script). */
export function siScriptDuration(script: SiScript): number {
  return script.frames.length ? script.frames[script.frames.length - 1]!.end : 0;
}
