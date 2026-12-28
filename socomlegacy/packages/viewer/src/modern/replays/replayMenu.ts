import { capturePointer } from '../../pointer';
import type { ReplayStartScreen } from '../../replay/startScreen';
import type { PadButton } from '../../gamepad';

/** Browser adaptation. START is drawn by the match HUD in the frame. Only the focus and pointer
 * targets live in the parent, which owns the selected pad and keyboard on both Watch routes. */
interface ReplayMenuHost {
  root(): HTMLElement | null;
  screen(): ReplayStartScreen | null;
  focus(el: HTMLElement): void;
  closed(restore: boolean): void;
  leave(): void;
}

export function mountReplayMenu(doc: Document, host: ReplayMenuHost) {
  const el = doc.createElement('div');
  el.dataset['replayMenu'] = '';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.hidden = true;
  const win = doc.defaultView;
  let screen: ReplayStartScreen | null = null;
  let mode: ReturnType<ReplayStartScreen['mode']> = 'closed';
  let frame = 0;
  let observer: ResizeObserver | undefined;
  function align(): void {
    const stage = host.root()?.querySelector('.cx-replay__world > :first-child');
    if (!stage || !el.parentElement) return;
    const box = stage.getBoundingClientRect(), layer = el.parentElement.getBoundingClientRect();
    Object.assign(el.style, {
      left: `${box.left - layer.left}px`, top: `${box.top - layer.top}px`,
      width: `${box.width}px`, height: `${box.height}px`,
    });
  }
  function close(restore = true): void {
    if (!screen) return;
    win?.cancelAnimationFrame?.(frame);
    observer?.disconnect();
    observer = undefined;
    screen.close();
    screen = null;
    mode = 'closed';
    el.hidden = true;
    el.replaceChildren();
    host.closed(restore);
  }
  function editorPointer(event: PointerEvent | WheelEvent): void {
    if (mode !== 'settings' || !screen) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    if ('pointerId' in event && event.type === 'pointerdown') {
      event.preventDefault();
      if (!capturePointer(el, event.pointerId)) return;
    }
    screen.pointer(event, (event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
  }
  for (const type of ['pointerdown', 'pointerup', 'pointermove', 'pointercancel', 'lostpointercapture', 'wheel'] as const) {
    el.addEventListener(type, editorPointer, { passive: false });
  }
  function refresh(): void {
    if (!screen) return;
    mode = screen.mode();
    if (mode === 'leave') { close(false); host.leave(); return; }
    if (mode === 'closed') { close(); return; }
    el.replaceChildren();
    el.setAttribute('aria-label', mode === 'confirm' ? 'Leave replay?' : mode === 'settings' ? 'Settings' : 'Start menu');
    if (mode === 'settings') {
      const editor = doc.createElement('button');
      editor.type = 'button';
      editor.dataset['menuEditor'] = '';
      editor.textContent = 'Settings';
      editor.addEventListener('click', e => { if (!e.detail) screen?.accept(); });
      el.append(editor);
      host.focus(editor);
      return;
    }
    // drawStartMenu centres its 640 x 448 frame, scaling by height even in widescreen.
    let selected: HTMLButtonElement | undefined;
    screen.targets().forEach(({ id, label, left, top, width, height, selected: active }, i) => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.dataset['menuItem'] = id;
      b.textContent = label;
      b.style.left = `calc(50% + ${100 * (left - 320) / 448}cqh)`;
      b.style.top = `${100 * top / 448}%`;
      b.style.width = `${100 * width / 448}cqh`;
      b.style.height = `${100 * height / 448}%`;
      b.addEventListener('focus', () => screen?.focus(i));
      b.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && (e.movementX || e.movementY) && doc.activeElement !== b) host.focus(b); });
      b.addEventListener('click', () => {
        if (!screen || b.parentElement !== el) return;
        screen.focus(i);
        screen.accept();
        refresh();
      });
      el.append(b);
      if (active) selected = b;
    });
    if (selected) host.focus(selected);
  }
  function poll(): void {
    if (!screen) return;
    // A level rebuild or lock can take the frame away while START owns focus.
    if (host.screen() !== screen) { close(); return; }
    if (screen.mode() !== mode) refresh();
    if (screen) frame = win?.requestAnimationFrame?.(poll) ?? 0;
  }
  function open(): boolean {
    const current = host.screen();
    if (!current?.open()) return false;
    screen = current;
    el.hidden = false;
    const stage = host.root()?.querySelector('.cx-replay__world > :first-child');
    if (stage && win?.ResizeObserver) {
      observer = new win.ResizeObserver(align);
      observer.observe(stage);
      if (el.parentElement) observer.observe(el.parentElement);
    }
    align();
    refresh();
    poll();
    return !!screen;
  }
  function back(): void {
    screen?.back();
    if (mode !== 'settings') refresh();
  }
  function key(button: PadButton): boolean {
    if (mode !== 'settings') return false;
    screen?.key(button);
    return true;
  }
  return { el, isOpen: () => !!screen, settingsOpen: () => mode === 'settings', open, back, key, close };
}
