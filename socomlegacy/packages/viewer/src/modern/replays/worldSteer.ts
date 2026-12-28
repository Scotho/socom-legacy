import { PAD_PRESS, stickZonesOf, strongest, type Input, type PadLike, type PadSource } from '../../gamepad';
import type { GamePad } from '../../setupPad';
import { SCENIC_LOOK, type SpectatorMode } from '../../spectatorView';
import type { ReplaySteerHeld, ReplayWorldHost } from './worldHost';

/**
 * RVK-B (LATER 966, V21.R7; the owner, 2026-11-12: "The replay mode should be fully navigable with keyboard and mouse.
 * Every view."): the test room's read of the replay viewer's steer lane (`./worldHost` `ReplaySteerLane`), framed as
 * the viewer's world only (`../../main.ts`, `REPLAY_WORLD !== null`, where its pad input is built). A browser adaptation
 * with no original -- the game plays no recording back -- that changes nothing a match does: the viewer, in its own page,
 * holds its keyboard and mouse (the frame stays deaf: no key or pointer gate of the frame changes), and hands the world
 * only what a pad would hand it.
 *
 * - **Held** (the keyboard's): merged into the frame's input as a second pad (`steerInput`: on each axis the larger push,
 *   the lift as the pad's Square up / crouch down, the boost as the stick boost), so FREE flies by `feedCamera`'s own lanes
 *   and SCENIC turns and zooms by the spectator's own sticks (`SpectatorView.pad`, SCENIC_LOOK_AXES_READING). An idle lane
 *   hands the input back as it was -- the same object -- so the frame is today's.
 * - **The drag and the wheel** (the mouse's): FREE turns by the fly camera's own drag look (`FlyCamera.lookBy`, its
 *   `look` at its `LOOK` per pixel) and trims its fly speed by the camera's own wheel (one `wheel` event on its canvas per
 *   notch, `FlyCamera.onWheel`'s step and bounds); SCENIC turns and zooms by `SpectatorView.scenicBy`, the sticks' own path
 *   over a step (`REPLAY_DRAG_LOOK_RADIANS_PER_PX_ADAPTATION`, `REPLAY_WHEEL_ZOOM_STICK_SECONDS_ADAPTATION`). PLAYER takes
 *   neither: the follow pose is the page's each frame.
 * - **Under the frame's own menu** (`menu`: the START menu, a screen that holds the pad) the lane is read and dropped, as
 *   the pad's sticks are held there.
 */

/**
 * REPLAY_DRAG_LOOK_RADIANS_PER_PX_ADAPTATION: how far one pixel of the viewer's drag turns a scenic view -- the fly
 * camera's own drag look per pixel (`../../camera.ts` `LOOK`, 0.0028 rad), so a drag turns SCENIC as far as it turns FREE.
 * A browser adaptation: the original's scenic view turns by the stick alone (SCENIC_LOOK).
 */
export const REPLAY_DRAG_LOOK_RADIANS_PER_PX_ADAPTATION = 0.0028;

/**
 * REPLAY_WHEEL_ZOOM_STICK_SECONDS_ADAPTATION: one wheel notch on a scenic view, as the zoom stick held full for this many
 * seconds (SCENIC_ZOOM: x (1 + 0.1 x 1.3) = 1.13 a notch, about the fly camera's 1.15 a notch on its speed). A browser
 * adaptation: the original zooms by the left stick alone.
 */
export const REPLAY_WHEEL_ZOOM_STICK_SECONDS_ADAPTATION = 0.1;

/** Whether nothing is held (the deltas aside). */
const idle = (h: ReplaySteerHeld): boolean =>
  h.moveX === 0 && h.moveY === 0 && h.lift === 0 && !h.boost && h.lookX === 0 && h.lookY === 0;

/**
 * The frame's input with the lane's held values merged in, pure: on each axis the larger push (`strongest`, the pads'
 * own merge), Square's up (`jump`) for a lift up, the crouch for a lift down (the spectator's down, `feedCamera`), the
 * stick boost. Nothing held: `input` itself, untouched.
 */
export function steerInput(input: Input, held: ReplaySteerHeld): Input {
  if (idle(held)) return input;
  return {
    ...input,
    moveX: strongest(input.moveX, held.moveX),
    moveY: strongest(input.moveY, held.moveY),
    lookX: strongest(input.lookX, held.lookX),
    lookY: strongest(input.lookY, held.lookY),
    jump: input.jump || held.lift > 0,
    crouch: input.crouch || held.lift < 0,
    boost: input.boost || held.boost,
  };
}

/** What the read turns: the fly camera's drag look, the canvas its wheel listens on, the page's spectator view. */
export interface SteerTargets {
  fly: { lookBy(dx: number, dy: number): void };
  wheel: EventTarget | null;
  spectator: { readonly mode: SpectatorMode; scenicBy(lookX: number, lookY: number, zoom: number): boolean } | null;
}

/**
 * The frame's read, once a frame (the module's doc): the lane taken (its deltas spent), the drag and the wheel applied to
 * the camera the spectator is in, and the input with the held values merged. No lane on the host: `input` itself.
 */
export function readReplaySteer(host: Pick<ReplayWorldHost, 'steer'>, input: Input, menu: boolean, to: SteerTargets): Input {
  const lane = host.steer;
  if (!lane || typeof lane.take !== 'function') return input;
  const f = lane.take();
  if (menu) return input;
  const mode = to.spectator?.mode ?? 'free';
  if (mode === 'free') {
    if (f.lookDx !== 0 || f.lookDy !== 0) to.fly.lookBy(f.lookDx, f.lookDy);
    const wheel = to.wheel;
    if (wheel && f.notches !== 0) {
      const View = (wheel as Partial<Node>).ownerDocument?.defaultView;
      const Wheel = View?.WheelEvent ?? globalThis.WheelEvent;
      for (let i = 0; i < Math.min(Math.abs(Math.round(f.notches)), 16); i++) {
        wheel.dispatchEvent(new Wheel('wheel', { deltaY: f.notches > 0 ? -1 : 1, cancelable: true }));
      }
    }
  } else if (mode === 'scenic' && to.spectator && (f.lookDx !== 0 || f.lookDy !== 0 || f.notches !== 0)) {
    const perPx = REPLAY_DRAG_LOOK_RADIANS_PER_PX_ADAPTATION / SCENIC_LOOK.rate;
    to.spectator.scenicBy(f.lookDx * perPx, -f.lookDy * perPx, f.notches * REPLAY_WHEEL_ZOOM_STICK_SECONDS_ADAPTATION);
  }
  return steerInput(input, f);
}

type PadOwner = Pick<ReplayWorldHost, 'scoreboard' | 'padHeld' | 'padShared' | 'padMasked'>;

/**
 * BXR-2 (browser adaptation): select the device and resolve its saved layout before applying the viewer's logical
 * masks. In particular SELECT may be on a physical shoulder, and a physical SELECT may now be a transport button.
 * One poll per frame also consumes the entering Cross mask just once.
 */
export function replayPadReader(host: PadOwner, pad: Pick<GamePad, 'poll'>, source: PadSource): () => PadLike | null {
  const gate = replayPadGate(host, { getGamepads: () => [pad.poll(source)] });
  return () => gate.getGamepads?.()[0] ?? null;
}

/**
 * LUI-15 (RB-21; the launcher submenus plan, row LUI-15; a browser adaptation with no original -- the game plays no
 * recording back): the test room's pad source, framed as the replay viewer's world. The frame polls the same pad the
 * viewer's page does (`../../main.ts` `padFrame`, once a frame, whatever has the parent's focus), and the console walks
 * the viewer's controls with it -- so one press moved both. While the host says its page holds the pad
 * (`ReplayWorldHost.padHeld`), each pad is listed as it is (its id, index, mapping, connected: no pad lost, no toast) but
 * at rest: every button up, every stick centred. Handed back, a button held through stays up until it is let go -- the
 * flush the loading hold makes (`padFlush`), so a walk's last press is never the world's -- and the sticks are live at
 * once except after a scoreboard hold, where a displaced stick must centre first. A host with no word, or a source without the Gamepad API: the source itself, the frame as before.
 */
export function replayPadGate(host: PadOwner, source: PadSource): PadSource {
  if (typeof host.padHeld !== 'function' || typeof source.getGamepads !== 'function') return source;
  const read = source.getGamepads.bind(source);
  /** By pad index: the buttons held since the parent held the pad, kept up until each is let go. */
  const kept = new Map<number, Set<number>>();
  const spentSticks = new Map<number, Set<number>>();
  const down = (b: { readonly pressed: boolean; readonly value: number }): boolean => b.pressed || b.value >= PAD_PRESS;
  const up = { pressed: false, value: 0 } as const;
  const none: ReadonlySet<number> = new Set();
  /** `p` with the buttons `rest` names up and the axes `live` does not name centred. */
  const rested = (p: PadLike, rest: (i: number) => boolean, live: (j: number) => boolean): PadLike => ({
    ...p,  // keep the logical pad's calibrated stick zones and pressure flags
    id: p.id, index: p.index, connected: p.connected, mapping: p.mapping,
    axes: p.axes.map((a, j) => (live(j) ? a : 0)),
    buttons: p.buttons.map((b, i) => (rest(i) ? up : b)),
  });
  return {
    getGamepads(): ArrayLike<PadLike | null> {
      const pads = read() ?? [];
      let held = false;
      try { held = host.padHeld?.() === true; } catch { held = false; }   // a parent gone: the world keeps its pad
      // LUI-17 (RB.R9): what of the held pad the world still reads -- the pad map's world buttons and the right stick --
      // none while the replay menu is open, or from a share that throws
      let shareB = none, shareA = none;
      if (held) {
        try {
          const s = host.padShared?.() ?? null;
          if (s) { shareB = new Set(s.buttons); shareA = new Set(s.axes); }
        } catch { shareB = none; shareA = none; }
      }
      // LUI-17 mend: the buttons the world never reads, held or not (Circle, the page's way out); a throw masks nothing
      let maskB = none;
      try { maskB = new Set(host.padMasked?.() ?? []); } catch { maskB = none; }
      let board = false;
      try { board = host.scoreboard?.() === true; } catch { /* parent gone */ }
      const out: (PadLike | null)[] = [];
      for (let n = 0; n < pads.length; n++) {
        const p = pads[n] ?? null;
        if (!p) { out.push(null); continue; }
        const mine = kept.get(p.index) ?? new Set<number>();
        // held: a button the page keeps for itself is the page's press until let go; a shared one held through stays so
        p.buttons.forEach((b, i) => { if ((maskB.has(i) || (held && !shareB.has(i))) && down(b)) mine.add(i); else if (!down(b)) mine.delete(i); });
        if (mine.size) kept.set(p.index, mine); else kept.delete(p.index);
        // Only a scoreboard interrupts the same camera. Give each stick back independently at its own dead zone.
        let spent = spentSticks.get(p.index);
        if (board || spent) {
          spent ??= new Set<number>();
          const zones = stickZonesOf(p);
          for (const i of [0, 1] as const) {
            if (Math.hypot(p.axes[i * 2] ?? 0, p.axes[i * 2 + 1] ?? 0) <= zones[i]) spent.delete(i);
            else if (board) spent.add(i);
          }
          if (spent.size) spentSticks.set(p.index, spent); else spentSticks.delete(p.index);
        }
        const live = (j: number): boolean => (!held || shareA.has(j)) && !spent?.has(Math.floor(j / 2));
        if (held) out.push(rested(p, (i) => !shareB.has(i) || mine.has(i) || maskB.has(i), live));
        else out.push(mine.size || spent?.size ? rested(p, (i) => mine.has(i), live) : p);
      }
      return out;
    },
  };
}
