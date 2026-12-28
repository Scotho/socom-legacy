import type { PadButton } from '../gamepad';
import { START_MENU_BAR, START_MENU_CONFIRM_LAYOUT, START_MENU_CONFIRM_TEXT, START_MENU_TYPE, START_SETTINGS_TYPE, type StartMenu } from '../startMenu';

/** Browser adaptation. The match page alone draws START. The parent can visit its real rows
 * and send a press to Options, but cannot reach the match session, valves or abort callback. */
export interface ReplayStartTarget {
  id: string;
  label: string;
  selected: boolean;
  /** Hit rectangle in the same 640x448 coordinates as drawStartMenu. */
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ReplayStartScreen {
  open(): boolean;
  mode(): 'closed' | 'leave' | 'settings' | 'confirm' | 'rows';
  targets(): ReplayStartTarget[];
  focus(index: number): void;
  accept(): void;
  key(button: PadButton): void;
  pointer(event: PointerEvent | WheelEvent, x: number, y: number): void;
  back(): void;
  close(): void;
}

const ids = new Map<number, string>(Object.entries(START_MENU_TYPE).map(([name, id]) => [id, name]));
ids.set(START_SETTINGS_TYPE, 'settings');

export function replayStartScreen(menu: StartMenu, settings: { isOpen(): boolean; interrupt(): void }):
  ReplayStartScreen & { settingsInput(down: ReadonlySet<PadButton>): ReadonlySet<PadButton> } {
  // The editor consumes a release. Never carry the opening Cross into it or a queued key out.
  const keys: PadButton[] = [];
  let neutral = true;
  const clear = (): void => { keys.length = 0; neutral = true; };
  function key(button: PadButton): void {
    if (settings.isOpen() && keys.length < 2) keys.push(button);
  }
  return {
    open() { clear(); menu.replayAction('open'); return menu.isOpen(); },
    mode() {
      if (menu.aborted()) return 'leave';
      if (!menu.isOpen()) return 'closed';
      if (settings.isOpen()) return 'settings';
      return menu.state().confirm ? 'confirm' : 'rows';
    },
    targets() {
      const { confirm, placed, cursor } = menu.state();
      if (confirm) return START_MENU_CONFIRM_LAYOUT.buttons.map(({ outer: [left, top, right, bottom] }, i) => ({
        id: i ? 'no' : 'yes', label: i ? START_MENU_CONFIRM_TEXT.no : START_MENU_CONFIRM_TEXT.yes,
        selected: confirm.yes === (i === 0), left, top, width: right - left, height: bottom - top,
      }));
      const bar = START_MENU_BAR;
      return menu.labels().map((label, i) => ({
        id: ids.get(placed[i]!) ?? String(placed[i]), label, selected: cursor === placed[i],
        left: bar.x, top: bar.rowY(i) + bar.offset, width: bar.w, height: bar.h,
      }));
    },
    focus(index) { menu.replayAction(index); },
    accept() { if (settings.isOpen()) key('Cross'); else menu.replayAction('accept'); },
    back() { if (settings.isOpen()) key('Triangle'); else menu.replayAction('back'); },
    key,
    pointer(event, x, y) {
      // The parent keeps focus. Forward only editor gestures into the active native canvas,
      // with coordinates translated from the letterboxed picture to this frame.
      if (!settings.isOpen()) return;
      const canvas = [...document.querySelectorAll<HTMLCanvasElement>('canvas[data-native-settings], canvas[data-native-settings-gpu]')]
        .find(c => c.getClientRects().length && getComputedStyle(c).visibility === 'visible');
      if (!canvas) return;
      const at = { clientX: x * innerWidth, clientY: y * innerHeight, cancelable: true };
      if ('deltaY' in event) {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        const { deltaX, deltaY, deltaMode } = event;
        if (!canvas.dispatchEvent(new WheelEvent('wheel', { ...at, deltaX, deltaY, deltaMode }))) event.preventDefault();
      } else {
        const { pointerId, button, buttons, pointerType } = event;
        canvas.dispatchEvent(new PointerEvent(event.type, { ...at, pointerId, button, buttons, pointerType }));
      }
    },
    settingsInput(down) {
      if (!settings.isOpen()) { clear(); return down; }
      if (neutral) { neutral = false; return new Set(); }
      const button = keys.shift();
      if (!button) return down;
      neutral = true;
      return new Set([button]);
    },
    close() {
      clear();
      if (settings.isOpen()) settings.interrupt();
      menu.replayAction('close');
    },
  };
}
