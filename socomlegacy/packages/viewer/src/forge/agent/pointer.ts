import { ForgeAgentError } from './api';

/**
 * A browser adaptation (FG.R2; an agent instrument, no original): an agent's mouse on the viewport. Every brush and every
 * drawn tool -- Scatter, texture and Vertex Paint, the AI map's brushes, Create's drag, box select, Knife, Clip, Mirror,
 * Polygon, the gizmo -- answers the viewport's pointer events (`../page` `input`, the Geometry editor's `deps.input`), so
 * the agent's clicks and strokes are those events, at the screen point where a world point is drawn now, and every
 * handler runs as for a hand's. A point not in view is refused (the camera is aimed first: the camera operations).
 */

/** The pointer an agent's events carry (an id no mouse, pen or touch of the browser's takes). */
export const AGENT_POINTER_ID = 7331;
/** A stroke's moves at most this far apart on the screen, in CSS pixels (a hand's drag reads as many). */
export const AGENT_STROKE_STEP_PX = 6;
/** The most moves one stroke sends. */
export const AGENT_STROKE_MAX_MOVES = 4000;
/** Frames waited after a click or a stroke for the work it started (a placement, a brush's pending pieces) to land. */
export const AGENT_SETTLE_FRAMES = 6;

export type AgentPoint = readonly [number, number] | readonly [number, number, number];
export interface AgentModifiers { shift?: boolean; ctrl?: boolean; alt?: boolean }

/** What the driver asks of the page. */
export interface AgentPointerHost {
  /** The element the viewport's handlers listen on. */
  input: HTMLElement;
  /** Where world point `p` is drawn now, in client pixels, or null when it is behind the camera or out of the view. */
  project(p: readonly [number, number, number]): { x: number; y: number } | null;
  /** The next frame. */
  frame(): Promise<void>;
}

export interface AgentPointerArgs {
  points: readonly AgentPoint[];
  /** 'world' (default): [x, y, z] map points; 'screen': [x, y] in the view, -1..1 each way (y up). */
  space?: 'world' | 'screen';
  button?: 'left' | 'right' | 'middle';
  modifiers?: AgentModifiers;
}

const BUTTON = { left: 0, middle: 1, right: 2 } as const;
const BUTTONS = { left: 1, middle: 4, right: 2 } as const;

/** Each point's client pixels, or a refusal naming the first out of view. */
export function screenPoints(host: AgentPointerHost, a: AgentPointerArgs): { x: number; y: number }[] {
  const r = host.input.getBoundingClientRect();
  return a.points.map((p, i) => {
    if ((a.space ?? 'world') === 'screen') {
      if (p.length !== 2) throw new ForgeAgentError('INVALID_ARGUMENT', `points[${i}]: a screen point is [x, y]`);
      const [nx, ny] = p as readonly [number, number];
      if (Math.abs(nx) > 1 || Math.abs(ny) > 1) throw new ForgeAgentError('INVALID_ARGUMENT', `points[${i}]: a screen point is -1..1 each way`);
      return { x: r.left + ((nx + 1) / 2) * r.width, y: r.top + ((1 - ny) / 2) * r.height };
    }
    if (p.length !== 3) throw new ForgeAgentError('INVALID_ARGUMENT', `points[${i}]: a world point is [x, y, z]`);
    const s = host.project(p as readonly [number, number, number]);
    if (!s) throw new ForgeAgentError('OFF_SCREEN', `points[${i}] [${p.join(', ')}] is not in the view: aim the camera at it first`);
    return s;
  });
}

/** The moves of a drag through `pts`: each leg cut so no two moves are more than `AGENT_STROKE_STEP_PX` apart. */
export function strokePath(pts: readonly { x: number; y: number }[]): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = pts.length ? [pts[0]!] : [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!;
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / AGENT_STROKE_STEP_PX));
    for (let k = 1; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  if (out.length > AGENT_STROKE_MAX_MOVES) throw new ForgeAgentError('INVALID_ARGUMENT', `The stroke is ${out.length} moves long on screen; at most ${AGENT_STROKE_MAX_MOVES}: split it`);
  return out;
}

function pointerEvent(type: string, at: { x: number; y: number }, button: 'left' | 'right' | 'middle', held: boolean, m: AgentModifiers): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true, cancelable: true, composed: true,
    pointerId: AGENT_POINTER_ID, pointerType: 'mouse', isPrimary: true,
    clientX: at.x, clientY: at.y, screenX: at.x, screenY: at.y,
    button: type === 'pointermove' ? -1 : BUTTON[button], buttons: held ? BUTTONS[button] : 0,
    shiftKey: !!m.shift, ctrlKey: !!m.ctrl, altKey: !!m.alt, metaKey: false,
  });
}

/** The modifier keys held (as a hand holds them: their keydown first, their keyup after; the editors watch these). */
function holdKeys(doc: Document, m: AgentModifiers, down: boolean): void {
  const keys: [boolean | undefined, string, string][] = [[m.shift, 'Shift', 'ShiftLeft'], [m.ctrl, 'Control', 'ControlLeft'], [m.alt, 'Alt', 'AltLeft']];
  for (const [on, key, code] of keys) {
    if (!on) continue;
    doc.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { key, code, bubbles: true, cancelable: true, shiftKey: !!m.shift, ctrlKey: !!m.ctrl, altKey: !!m.alt }));
  }
}

async function settle(host: AgentPointerHost): Promise<void> { for (let i = 0; i < AGENT_SETTLE_FRAMES; i++) await host.frame(); }

/** A click at one point (hovered there first, as a hand's arrives); `double` clicks twice and sends the double-click. */
export async function agentClick(host: AgentPointerHost, a: AgentPointerArgs & { double?: boolean }): Promise<{ at: { x: number; y: number } }> {
  if (a.points.length !== 1) throw new ForgeAgentError('INVALID_ARGUMENT', 'A click is at one point');
  const [at] = screenPoints(host, a);
  const button = a.button ?? 'left', m = a.modifiers ?? {}, el = host.input, doc = el.ownerDocument;
  holdKeys(doc, m, true);
  try {
    el.dispatchEvent(pointerEvent('pointermove', at!, button, false, m));
    await host.frame();
    for (let i = 0; i < (a.double ? 2 : 1); i++) {
      el.dispatchEvent(pointerEvent('pointerdown', at!, button, true, m));
      el.dispatchEvent(pointerEvent('pointerup', at!, button, false, m));
      if (button === 'left') el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: at!.x, clientY: at!.y, detail: i + 1, shiftKey: !!m.shift, ctrlKey: !!m.ctrl, altKey: !!m.alt }));
      else if (button === 'right') el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: at!.x, clientY: at!.y, button: 2 }));
    }
    if (a.double) el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: at!.x, clientY: at!.y, detail: 2, shiftKey: !!m.shift, ctrlKey: !!m.ctrl, altKey: !!m.alt }));
  } finally { holdKeys(doc, m, false); }
  await settle(host);
  return { at: at! };
}

/** A drag through every point: pressed at the first, moved along (a frame between moves), let go at the last. */
export async function agentStroke(host: AgentPointerHost, a: AgentPointerArgs): Promise<{ moves: number }> {
  if (a.points.length < 2) throw new ForgeAgentError('INVALID_ARGUMENT', 'A stroke is two points or more');
  const path = strokePath(screenPoints(host, a));
  const button = a.button ?? 'left', m = a.modifiers ?? {}, el = host.input, doc = el.ownerDocument;
  holdKeys(doc, m, true);
  try {
    el.dispatchEvent(pointerEvent('pointermove', path[0]!, button, false, m));
    await host.frame();
    el.dispatchEvent(pointerEvent('pointerdown', path[0]!, button, true, m));
    await host.frame();
    for (const p of path.slice(1)) {
      el.dispatchEvent(pointerEvent('pointermove', p, button, true, m));
      await host.frame();
    }
    el.dispatchEvent(pointerEvent('pointerup', path[path.length - 1]!, button, false, m));
  } finally { holdKeys(doc, m, false); }
  await settle(host);
  return { moves: path.length - 1 };
}
