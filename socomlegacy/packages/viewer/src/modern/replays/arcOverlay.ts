/** Browser adaptation. One inactivity clock for the embedded and fullscreen replay.
 * Hiding is temporary. Neither the saved Stats choice nor the tag mode is edited. */
import { PAD_DEAD_ZONE } from '../../gamepad';
import { icon } from '../icons';

const IDLE_MS = 2500;
const INPUT = ['pointermove', 'pointerdown', 'pointerup', 'click', 'wheel', 'keydown', 'keyup'] as const;

export interface ArcOverlay {
  activity(): void;
  render(): void;
  dispose(): void;
}

interface OverlayOptions {
  hold(): boolean;
  dismiss(): void;
  show(shown: boolean): void;
}

// Camera sticks and world actions do not all pass through the console's button walker.
function padActive(nav: Navigator): boolean {
  try {
    const pads = nav.getGamepads?.();
    if (pads) for (const pad of pads) {
      if (pad?.connected && (pad.buttons.some(b => b.pressed) || pad.axes.some((v, i) => i < 4 && Math.abs(v) > PAD_DEAD_ZONE))) return true;
    }
  } catch { /* The browser can deny gamepad access. Logical input still wakes the viewer. */ }
  return false;
}

export function mountArcOverlay(root: HTMLElement, corner: HTMLElement, o: OverlayOptions): ArcOverlay {
  const doc = root.ownerDocument, win = doc.defaultView!;
  const eye = doc.createElement('button');
  eye.type = 'button';
  eye.className = 'cx-replay-btn';
  eye.dataset['arcEye'] = '';
  corner.append(eye);
  let last = Date.now(), manual = false, idle = false;
  function label(): void {
    eye.title = manual ? 'Show replay controls' : 'Hide replay controls';
    eye.setAttribute('aria-label', eye.title);
    eye.setAttribute('aria-pressed', String(manual));
    eye.replaceChildren(icon(manual ? 'eye-off' : 'eye', { className: 'cx-replay__icon' }, doc));
  }
  label();
  function sync(): void {
    if (manual || idle) root.dataset['overlay'] = manual ? 'hidden' : 'idle';
    else delete root.dataset['overlay'];
    o.show(!manual && !idle);
  }
  function activity(): void {
    last = Date.now();
    if (idle) { idle = false; sync(); }
  }
  function toggle(): void {
    activity();
    manual = !manual;
    if (manual) o.dismiss();
    // Only intentional hide removes buttons from the walk. When idle, input
    // restores the current pad position before the very first action runs.
    // Events owns its outer lock during recording. Keep the inner panel independent.
    for (const el of root.querySelectorAll<HTMLElement>('[data-transport], .cx-events__panel, .cx-replay-hud, .cx-replay-round')) {
      if (manual && el.contains(doc.activeElement)) eye.focus({ preventScroll: true });
      el.inert = manual;
    }
    label();
    sync();
  }
  eye.addEventListener('click', toggle);
  // A coarse pointer goes straight into the same-origin framed picture.
  let picture: Document | null = null;
  function bind(target: Document): void {
    for (const key of INPUT) target.addEventListener(key, activity, { capture: true, passive: true });
  }
  function unbind(target: Document): void {
    for (const key of INPUT) target.removeEventListener(key, activity, true);
  }
  function attachPicture(): void {
    const next = root.querySelector('iframe')?.contentDocument ?? null;
    if (picture === next) return;
    if (picture) unbind(picture);
    picture = next;
    if (picture) bind(picture);
  }
  bind(doc);
  root.addEventListener('load', attachPicture, true);
  doc.addEventListener('fullscreenchange', activity);
  attachPicture();
  return {
    activity,
    render() {
      if (manual) return;
      if (o.hold() || padActive(win.navigator)) activity();
      else if (!idle && Date.now() - last >= IDLE_MS) { idle = true; sync(); }
    },
    dispose() {
      unbind(doc);
      if (picture) unbind(picture);
      root.removeEventListener('load', attachPicture, true);
      doc.removeEventListener('fullscreenchange', activity);
      eye.removeEventListener('click', toggle);
      eye.remove();
    },
  };
}
