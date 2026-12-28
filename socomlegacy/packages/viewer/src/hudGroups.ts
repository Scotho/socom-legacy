/** Browser adaptation. Place whole HUD groups in drawing-buffer pixels, independently of the GPU backend. */
import type { HudElement, HudQuad } from './hudLayout';
import { globalPercent, HUD_GROUPS, type HudGroup, type HudPreferences } from './hudPreferences';

export interface HudRect { x: number; y: number; w: number; h: number }
type Frame = { width: number; height: number };

/** Variable-length lines can extend beyond their stable drag target. Move their ink together only
 * where a customized edge would clip it. Recalled rows can also extend above the normal panel. */
export function fitHudLines(quads: HudQuad[], first: number, frame: Frame, panel?: HudQuad): void {
  if (first >= quads.length) return;
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (let i = first; i < quads.length; i++) {
    const q = quads[i]!;
    left = Math.min(left, q.x - q.w / 2); right = Math.max(right, q.x + q.w / 2);
    top = Math.min(top, q.y - q.h / 2); bottom = Math.max(bottom, q.y + q.h / 2);
  }
  const scale = Math.min(1, frame.width / (right - left), frame.height / (bottom - top));
  const width = (right - left) * scale, height = (bottom - top) * scale;
  const x = Math.max(0, Math.min(frame.width - width, left));
  let y = Math.max(0, Math.min(frame.height - height, top));
  if (panel) {
    // Keep both the existing eight-row pitch and the user's anchor. Expand only on recall.
    const start = panel.y - panel.h / 2;
    panel.h = Math.max(panel.h, height);
    const origin = Math.min(start, frame.height - panel.h);
    panel.y = origin + panel.h / 2;
    y = Math.max(origin, Math.min(origin + panel.h - height, y));
  }
  if (scale === 1 && x === left && y === top) return;
  for (let i = first; i < quads.length; i++) {
    const q = quads[i]!;
    q.x = x + (q.x - left) * scale; q.y = y + (q.y - top) * scale;
    q.w *= scale; q.h *= scale;
  }
}
type Anchor = 0 | 0.5 | 1;
export type HudSlots = Record<HudGroup, { box: HudRect; ax: Anchor; ay: Anchor }>;
interface Transform { scale: number; dx: number; dy: number }
type Transforms = Partial<Record<HudGroup, Transform>>;

// Elements without a group (world labels, fades, the tactical map, menus, etc.) stay in their original space.
export const HUD_ELEMENT_GROUP: Partial<Record<HudElement, HudGroup>> = {
  panel: 'ammo', rounds: 'ammo', mags: 'ammo', icon: 'ammo', firemode: 'ammo',
  compass: 'compass', marks: 'compass', bar: 'health', name: 'health', box: 'timer', timer: 'timer', range: 'timer',
  roundScore: 'score', voice: 'voice', stance: 'stance', action: 'prompt', actionSides: 'prompt', actionCaption: 'prompt',
  holdBar: 'progress', c4FuseBar: 'progress', timerBar: 'timerBar', zoom: 'zoom', scopeRange: 'scopeRange',
  smallMessage: 'pickup', banner: 'feed', message: 'feed', textLine: 'composer', spectatorInfo: 'stats', help: 'help',
};

// Editor only. Keep one bit per group from the final pass, never the borrowed quads themselves.
export const hudGroupMask = Object.fromEntries(HUD_GROUPS.map((id, i) => [id, 1 << i])) as Record<HudGroup, number>;
export function visibleHudGroups(frame: Frame, quads: readonly HudQuad[]): number {
  let mask = 0;
  for (const q of quads) {
    const group = HUD_ELEMENT_GROUP[q.element];
    if (!group || (mask & hudGroupMask[group]) || (q.rgba[3] <= 0 && (q.alphaRight ?? 0) <= 0)) continue;
    const w = Math.abs(q.w), h = Math.abs(q.h);
    if (!w || !h || q.x + w / 2 <= 0 || q.y + h / 2 <= 0 || q.x - w / 2 >= frame.width || q.y - h / 2 >= frame.height) continue;
    mask |= hudGroupMask[group];
  }
  return mask;
}

/**
 * Global scale multiplies distances from the screen anchor. Local scale grows about the corresponding edge
 * of the group. Saved coordinates instead describe the fraction of each axis remaining after the group fits.
 * Never constrain the unmodified layout (the ammo background extends past the frame by design).
 */
export function groupLayout(frame: Frame, base: Frame, slots: HudSlots, prefs: HudPreferences) {
  const unit = frame.height / base.height;
  const global = globalPercent(prefs) / 100;
  const rects = {} as Record<HudGroup, HudRect>;
  const transforms: Transforms = {};
  let changed = false;
  for (const id of Object.keys(slots) as HudGroup[]) {
    const { box, ax, ay } = slots[id], saved = prefs.groups[id];
    const x0 = ax * frame.width + (box.x - ax * base.width) * unit;
    const y0 = box.y * unit;
    const bw = box.w * unit, bh = box.h * unit;
    if (global === 1 && (saved?.s ?? 1) === 1 && saved?.x === undefined) {
      rects[id] = { x: x0, y: y0, w: bw, h: bh };
      continue;
    }
    const scale = unit > 0 ? Math.min(global * (saved?.s ?? 1), frame.width / bw, frame.height / bh) : 1;
    const w = bw * scale, h = bh * scale;
    const left = ax * frame.width + (x0 - ax * frame.width + ax * bw) * global - ax * w;
    const top = ay * frame.height + (y0 - ay * frame.height + ay * bh) * global - ay * h;
    const x = saved?.x === undefined ? Math.max(0, Math.min(frame.width - w, left)) : saved.x * (frame.width - w);
    const y = saved?.y === undefined ? Math.max(0, Math.min(frame.height - h, top)) : saved.y * (frame.height - h);
    rects[id] = { x, y, w, h };
    transforms[id] = { scale, dx: x - x0 * scale, dy: y - y0 * scale };
    changed = true;
  }
  return { rects, transforms: changed ? transforms : null };
}

// Preferences are immutable snapshots. Keep just the last pass to avoid rebuilding every transform on every frame.
let last: { width: number; height: number; slots: HudSlots; prefs: HudPreferences; transforms: Transforms | null } | undefined;
export function groupTransforms(frame: Frame, base: Frame, slots: HudSlots, prefs: HudPreferences) {
  if (!last || last.prefs !== prefs || last.slots !== slots || last.width !== frame.width || last.height !== frame.height) {
    last = { width: frame.width, height: frame.height, slots, prefs, transforms: groupLayout(frame, base, slots, prefs).transforms };
  }
  return last.transforms;
}
