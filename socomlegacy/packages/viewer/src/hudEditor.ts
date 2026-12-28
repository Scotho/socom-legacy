/** Browser adaptation for the in-match picture. Editing never changes a HUD visibility rule. */
import { hudGroupRects, type HudRect, type HudSpectatorView } from './hudLayout';
import { hudGroupMask } from './hudGroups';
import { type HudGroup, type HudPreferences, HUD_GROUPS, defaultHudPreferences, globalPercent,
  observeHudPreferences, readHudPreferences, writeHudPreferences, resetHudPositions } from './hudPreferences';
import { bufferOfClient } from './hudPointer';
import { roundLineTakes } from './roundLineKeys';
import { bindHooks, profileKeys } from './padExtras';
import { featureHotkeyTakes } from './streamerMode';
import { moveHudRect, positionOf, resizeHudGroup } from './hudGestures';
import { capturePointer, releasePointer } from './pointer';
import { startMenuLauncher, type StartMenuLauncher } from './startMenuLauncher';
import { PAD_BUTTON, type PadLike } from './gamepad';
import { padKey } from './controllerInput';
import { controls, labels } from './hudEditorView';

interface Frame {
  width: number; height: number; visible: number; binoculars: boolean; spectator: boolean; path?: HudSpectatorView['path'];
}
interface EditorHost {
  available(): Frame | null;
  preview(prefs: HudPreferences): void;
  shortcutTakes?(event: KeyboardEvent): boolean;
  suspend?(): void;
  resume?(): void;
}
interface Drag {
  id: number; start: { x: number; y: number }; client: DOMRect; rect: HudRect; base: HudRect;
  before: HudPreferences; resize: boolean; moved: boolean;
}
const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export function mountHudEditor(canvas: HTMLCanvasElement, host: EditorHost) {
  const doc = canvas.ownerDocument, win = doc.defaultView!;
  const listeners: (() => void)[] = [];
  function listen<K extends keyof WindowEventMap>(key: K, f: (e: WindowEventMap[K]) => void, capture = true) {
    win.addEventListener(key, f, { capture, passive: false });
    listeners.push(() => win.removeEventListener(key, f, capture));
  }
  let prefs = readHudPreferences(), selected: HudGroup = 'compass', ui: ReturnType<typeof controls> | undefined;
  let whole = true, showHidden = false;
  const shown = (id: HudGroup) => showHidden || !!(editing && (editing.visible & hudGroupMask[id]));
  let drawer: 'elements' | 'move' | null = null;
  let editing: Frame | null = null, drag: Drag | null = null, launcher: StartMenuLauncher | null = null;
  let alt: string | null = null, confirming = false, saved = true, locked = false;
  let prior: HTMLElement | null = null;
  const cancelledArrows = new Set<string>();
  const undo: HudPreferences[] = [];
  let writing = false;
  const active = () => !!editing || !!launcher;
  const groupRect = (f: Frame, p = prefs) => hudGroupRects(f, p, f.binoculars);
  const local = () => prefs.groups[selected] ?? { s: 1 };
  const update = (p: HudPreferences) => { prefs = p; host.preview(p); paint(); };
  function commit(next: HudPreferences, before = prefs, remember = true) {
    if (JSON.stringify(next) === JSON.stringify(before)) return;
    if (remember) { undo.push(before); if (undo.length > 40) undo.shift(); }
    writing = true;
    try { saved = writeHudPreferences(next); } finally { writing = false; }
    paint();
  }
  function place(p: ReturnType<typeof local>) {
    return { ...prefs, groups: { ...prefs.groups, [selected]: p } };
  }
  function paint() {
    if (!ui || !editing) return;
    const { width, height } = editing;
    if (!whole && !drag && !shown(selected)) {
      // Never redirect a held key to the entire HUD when the edited element fades.
      for (const code of owned) if (arrows[code]) cancelledArrows.add(code);
      whole = true;
      if (drawer === 'move') drawer = null;
    }
    const rects = groupRect(editing);
    const activeGroup = whole ? null : selected;
    for (const [id, box] of ui.boxes) {
      const visible = !!(editing.visible & hudGroupMask[id]);
      const choice = ui.choices.get(id)!;
      choice.hidden = !shown(id);
      choice.classList.toggle('is-dormant', !visible);
      box.hidden = confirming || (!shown(id) && id !== activeGroup);
      box.classList.toggle('is-dormant', !visible);
      box.classList.toggle('is-selected', id === activeGroup);
      if (box.hidden) continue;
      const r = rects[id], style = box.style;
      // The ammo panel bleeds off the left edge by design. Clip only the editing surface.
      const x = Math.max(0, r.x), y = Math.max(0, r.y);
      style.left = x / width * 100 + '%'; style.width = (Math.min(width, r.x + r.w) - x) / width * 100 + '%';
      style.top = y / height * 100 + '%'; style.height = (Math.min(height, r.y + r.h) - y) / height * 100 + '%';
      box.classList.toggle('is-align-right', x > width / 2);
      box.classList.toggle('is-align-bottom', y > height * .9);
    }
    const name = whole ? 'Entire HUD' : labels[selected];
    const value = currentPercent();
    const label = whole ? 'HUD scale' : name + ' size';
    ui.target.textContent = name;
    ui.elements.setAttribute('aria-label', 'Choose HUD element, ' + name);
    ui.percent.textContent = value + '%';
    ui.percent.setAttribute('aria-label', label);
    // Disabling a focused button drops focus. Keep held arrows on scale, never on movement.
    const focused = doc.activeElement;
    ui.minus.disabled = value <= 50; ui.plus.disabled = value >= 200;
    if (focused === ui.plus && ui.plus.disabled) ui.minus.focus();
    if (focused === ui.minus && ui.minus.disabled) ui.plus.focus();
    for (const [b, verb] of [[ui.minus, 'Decrease'], [ui.plus, 'Increase']] as const) {
      b.title = verb + ' ' + label; b.setAttribute('aria-label', b.title);
    }
    ui.hidden.setAttribute('aria-checked', String(showHidden));
    ui.group.hidden = whole;
    ui.undo.disabled = !undo.length;
    ui.main.hidden = confirming;
    ui.dialog.hidden = !confirming;
    ui.panel.classList.toggle('is-confirming', confirming);
    ui.picker.hidden = drawer !== 'elements'; ui.nudge.hidden = drawer !== 'move';
    ui.elements.setAttribute('aria-expanded', String(!ui.picker.hidden));
    ui.move.setAttribute('aria-expanded', String(!ui.nudge.hidden));
    if (!ui.picker.hidden) for (const [id, button] of ui.choices) {
      button.setAttribute('aria-current', String(id === (activeGroup ?? '')));
    }
    if (drawer === 'elements' && (!ui.picker.contains(doc.activeElement) || doc.activeElement?.closest('[hidden]'))) {
      ui.choices.get(activeGroup ?? '')?.focus();
    }
    ui.status.textContent = saved ? '' : 'Changes apply for this visit only';
  }
  function fit() {
    if (!ui) return;
    const box = canvas.getBoundingClientRect();
    ui.root.style.left = box.left + 'px';
    ui.root.style.top = box.top + 'px';
    ui.root.style.width = box.width + 'px';
    ui.root.style.height = box.height + 'px';
  }
  function finishDrag(accept = false) {
    if (!drag || !ui) return;
    ui.root.classList.remove('is-dragging');
    const d = drag; drag = null;
    releasePointer(ui.boxes.get(selected)!, d.id);
    ui.guideX.hidden = ui.guideY.hidden = true;
    if (d.moved) {
      if (accept) commit(prefs, d.before); else update(d.before);
    }
    if (!shown(selected)) paint();
  }
  function close(restore = true) {
    finishDrag(); drawer = null; editing = null; confirming = false; alt = null; launcher = null; lastPad = null;
    ui?.explain(); ui?.root.remove();
    if (restore && prior?.isConnected) prior.focus({ preventScroll: true });
    prior = null;
    if (locked && restore) host.resume?.();
    locked = false;
  }
  function nudge(dx: number, dy: number) {
    if (!editing) return;
    if (whole) { showDrawer('elements'); return; }
    const r = groupRect(editing)[selected], pixel = editing.height / 448;
    commit(place(positionOf({ ...r, x: r.x + dx * pixel, y: r.y + dy * pixel }, editing, local())));
  }
  function currentPercent() { return whole ? globalPercent(prefs) : Math.round(local().s * 100); }
  function scaleTo(percent: number) {
    return whole ? { ...prefs, enabled: true, percent } : place({ ...local(), s: percent / 100 });
  }
  function showDrawer(next: typeof drawer) {
    if (!ui) return;
    ui.explain();
    const previous = drawer;
    drawer = next;
    paint();
    if (next === 'elements') ui.choices.get(whole ? '' : selected)?.focus();
    else if (next === 'move') ui.nudge.querySelector('button')?.focus();
    else if (previous) ui[previous].focus();
  }
  function setTop(top: boolean) {
    if (!ui) return;
    ui.panel.classList.toggle('is-top', top);
    ui.dock.title = 'Move toolbar to ' + (top ? 'bottom' : 'top');
    ui.dock.setAttribute('aria-label', ui.dock.title);
  }
  function choose(id: HudGroup | null) {
    if (id && !shown(id)) return;
    whole = !id;
    if (id) selected = id;
    showDrawer(null);
  }
  function action(code: string) {
    if (!ui || !editing) return;
    finishDrag(); ui.explain();
    if (confirming) {
      if (code !== 'confirm' && code !== 'cancel') return;
      // Reset all restores layout only. Keep the player's separate font smoothing choice.
      if (code === 'confirm') commit({ ...prefs, ...defaultHudPreferences() });
      confirming = false;
      if (!alt) close();
      else { paint(); ui.reset.focus(); }
      return;
    }
    if (code.startsWith('pick-')) { choose(code === 'pick-all' ? null : code.slice(5) as HudGroup); return; }
    if (drawer && !arrows[code] && code !== 'elements' && code !== 'move') showDrawer(null);
    const direction = arrows[code];
    if (direction) { nudge(...direction); return; }
    switch (code) {
      case 'minus': case 'plus':
        commit(scaleTo(Math.max(50, Math.min(200, Math.round(currentPercent() / 5) * 5 + (code === 'plus' ? 5 : -5))))); break;
      case 'elements': case 'move': showDrawer(drawer === code ? null : code); break;
      case 'all': choose(null); ui.elements.focus(); break;
      case 'home': if (!whole) commit(resetHudPositions(prefs, selected)); break;
      case 'undo': { const p = undo.pop(); if (p) commit(p, prefs, false); break; }
      case 'hidden': showHidden = !showHidden; paint(); break;
      case 'dock': setTop(!ui.panel.classList.contains('is-top')); break;
      case 'reset': confirming = true; paint(); ui.cancel.focus(); break;
      case 'settings': {
        const target = startMenuLauncher(doc);
        // The launcher focuses its iframe synchronously. Preserve the pre-edit focus and lock through that blur.
        launcher = target;
        try { target?.open({ settings: 'hud' }); }
        catch { launcher = null; }
        if (launcher?.isOpen()) { editing = null; ui.root.remove(); }
        else {
          launcher = null;
          ui.status.textContent = 'HUD settings are available in Launcher → Options → HUD';
        }
        break;
      }
    }
  }
  function startDrag(e: PointerEvent) {
    if (!ui || !editing || drag || e.button !== 0 || confirming) return;
    const target = e.target as HTMLElement;
    const id = target.closest<HTMLElement>('[data-hud-group]')?.dataset.hudGroup as HudGroup | undefined;
    if (!id) {
      if (target === ui.root) { if (drawer) showDrawer(null); else choose(null); }
      return;
    }
    if (!shown(id)) return;
    const client = canvas.getBoundingClientRect(), start = bufferOfClient(e.clientX, e.clientY, client, editing);
    if (!start || !capturePointer(ui.boxes.get(id)!, e.pointerId)) return;
    if (doc.activeElement === ui.minus) ui.minus.blur();
    else if (doc.activeElement === ui.plus) ui.plus.blur();
    choose(id);
    const rect = groupRect(editing)[id];
    const base = groupRect(editing, { ...prefs, groups: {} })[id];
    drag = { id: e.pointerId, client, start, before: prefs, rect, base, resize: target.tagName === 'I', moved: false };
    e.preventDefault();
  }
  function move(e: PointerEvent) {
    if (!drag || !ui || !editing || drag.id !== e.pointerId) return;
    const { client, rect, base, before, start } = drag;
    const at = bufferOfClient(e.clientX, e.clientY, client, editing);
    if (!at) return;
    const dx = at.x - start.x, dy = at.y - start.y;
    const sx = editing.width / client.width, sy = editing.height / client.height;
    if (!drag.moved && Math.hypot(dx / sx, dy / sy) < 3) return;
    drag.moved = true;
    ui.root.classList.add('is-dragging');
    if (drag.resize) {
      const s = resizeHudGroup(base, before.groups[selected]?.s ?? 1, dx, dy);
      const resized = groupRect(editing, place({ s }))[selected];
      update(place(positionOf({ ...resized, x: rect.x, y: rect.y }, editing, { ...local(), s })));
      return;
    }
    const peers = groupRect(editing);
    const others = HUD_GROUPS.filter(id => id !== selected && !ui!.boxes.get(id)!.hidden).map(id => peers[id]);
    const limit = e.shiftKey ? 0 : 7;
    const next = moveHudRect({ ...rect, x: rect.x + dx, y: rect.y + dy }, editing, others, limit * sx, limit * sy);
    ui.guideX.hidden = next.guideX === undefined; ui.guideY.hidden = next.guideY === undefined;
    if (next.guideX !== undefined) ui.guideX.style.setProperty('--snap', next.guideX / editing.width * 100 + '%');
    if (next.guideY !== undefined) ui.guideY.style.setProperty('--snap', next.guideY / editing.height * 100 + '%');
    update(place(positionOf(next, editing, local())));
  }
  function build() {
    const view = controls(doc), root = view.root;
    let pressedGroup: HudGroup | null = null;
    root.addEventListener('pointerdown', () => { pressedGroup = whole ? null : selected; });
    function inspect(target: EventTarget | null) {
      if (!editing || confirming || drag || !(target instanceof Element)) { view.explain(); return; }
      const box = target.closest<HTMLElement>('[data-hud-group]');
      const pick = target.closest<HTMLElement>('[data-hud-action^="pick-"]');
      const id = (box?.dataset.hudGroup ?? pick?.dataset.hudAction?.slice(5)) as HudGroup | undefined;
      view.explain(id, target.tagName === 'I');
    }
    root.addEventListener('pointerover', e => { if (e.pointerType !== 'touch') inspect(e.target); });
    root.addEventListener('pointerout', e => {
      if (!(e.relatedTarget instanceof Node) || !root.contains(e.relatedTarget)) view.explain();
    });
    root.addEventListener('focusin', e => { if (view.picker.contains(e.target as Node)) inspect(e.target); });
    root.addEventListener('focusout', () => view.explain());
    root.addEventListener('pointerdown', startDrag);
    root.addEventListener('pointermove', move);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      root.addEventListener(type, e => { if (drag?.id === e.pointerId) finishDrag(type === 'pointerup'); });
    }
    root.addEventListener('dblclick', e => {
      const id = (e.target as HTMLElement).closest<HTMLElement>('[data-hud-group]')?.dataset.hudGroup as HudGroup | undefined;
      if (id && shown(id)) { choose(id); action('home'); }
    });
    root.addEventListener('click', e => {
      const code = (e.target as Element).closest<HTMLElement>('[data-hud-action]')?.dataset.hudAction;
      // A pointer click can complete on the same button after its scale target disappeared.
      if (e.detail && (code === 'minus' || code === 'plus') && pressedGroup !== (whole ? null : selected)) return;
      if (code) action(code);
    });
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'touchstart', 'touchmove', 'touchend']) {
      root.addEventListener(type, e => e.stopPropagation());
    }
    return view;
  }
  function enter(code: string) {
    const frame = host.available();
    if (!frame || !frame.width || !frame.height || startMenuLauncher(doc)?.isOpen()) return;
    ui ??= build();
    prior = doc.activeElement as HTMLElement | null;
    locked = doc.pointerLockElement === canvas;
    if (locked) doc.exitPointerLock?.();
    host.suspend?.();
    editing = frame; alt = code;
    whole = true; showHidden = false;
    setTop(true);
    selected = frame.spectator ? 'stats' : 'compass';
    (doc.fullscreenElement ?? doc.body).append(ui.root);
    fit(); paint();
  }
  function take(e: Event) { e.preventDefault(); e.stopImmediatePropagation(); }
  function cycle(step: number) {
    const targets = [null, ...HUD_GROUPS.filter(shown)];
    const current = targets.indexOf(whole ? null : selected);
    choose(targets[(current + step + targets.length) % targets.length]!);
  }
  function stepFocus(code: string, reverse = false) {
    if (!ui) return;
    const area = confirming ? ui.dialog : drawer === 'elements' ? ui.picker : drawer === 'move' ? ui.nudge : ui.main;
    const buttons = [...area.querySelectorAll<HTMLElement>('button:enabled')].filter(b => !b.closest('[hidden]'));
    const current = buttons.indexOf(doc.activeElement as HTMLElement);
    const columns = drawer === 'elements' && (code === 'ArrowUp' || code === 'ArrowDown')
      ? win.getComputedStyle(ui.picker).gridTemplateColumns.split(' ').length : 1;
    const step = reverse || code === 'ArrowLeft' || code === 'ArrowUp' ? -columns : columns;
    buttons[(current + buttons.length + step) % buttons.length]?.focus();
  }
  // A nudge can outlast Alt. Suppress only keys first pressed here, until their physical release.
  const owned = new Set<string>();
  listen('keydown', e => {
    if (!e.repeat) cancelledArrows.delete(e.code);
    else if (editing && cancelledArrows.has(e.code)) { take(e); return; }
    if (!e.repeat) owned.delete(e.code); // a new press after focus loss, even if its keyup was missed
    else if (!editing && owned.has(e.code)) { take(e); return; }
    if (launcher) return;
    if (!editing && (e.code === 'AltLeft' || e.code === 'AltRight') && !e.repeat && !e.ctrlKey && !e.metaKey &&
        !bindHooks.listening && !profileKeys.codes.includes(e.code) &&
        !e.isComposing && !e.getModifierState('AltGraph') && !(e.target as HTMLElement)?.closest?.('input,select,textarea,[contenteditable=true]')) enter(e.code);
    if (!editing || !ui) return;
    // Only an active listener can claim a fresh shortcut. A repeat must stay with the owner of its release.
    if (!confirming && !e.repeat && e.altKey &&
        (roundLineTakes(e) || host.shortcutTakes?.(e) || featureHotkeyTakes(win, e))) { close(); return; }
    if (!e.repeat) owned.add(e.code);
    take(e);
    if (e.code === 'Escape') {
      if (confirming) action('cancel'); else if (drag) finishDrag(); else if (drawer) showDrawer(null); else close();
    } else if (drag) {
      return;
    } else if (e.code === 'Tab' || ((confirming || drawer === 'elements') && arrows[e.code])) {
      stepFocus(e.code, e.shiftKey);
    } else if ((e.code === 'Enter' || e.code === 'Space') && !e.repeat) {
      const focused = doc.activeElement as HTMLElement;
      if (ui.panel.contains(focused) && focused.tagName === 'BUTTON') focused.click();
    } else if ((doc.activeElement === ui.minus || doc.activeElement === ui.plus) && arrows[e.code]) {
      action(e.code === 'ArrowUp' || e.code === 'ArrowRight' ? 'plus' : 'minus');
    } else if (arrows[e.code]) action(e.code);
    else if (e.code === 'KeyZ' && e.ctrlKey && !e.repeat) action('undo');
  });
  listen('keyup', e => {
    cancelledArrows.delete(e.code);
    if (owned.delete(e.code)) take(e);
    if (e.code !== alt) return;
    alt = null;
    if (!launcher && !confirming) close();
  });
  listen('wheel', e => {
    if (!editing || !ui) return;
    const area = confirming ? ui.panel : drawer === 'elements' ? ui.picker : drawer === 'move' ? ui.nudge : null;
    if (area && e.target instanceof Node && area.contains(e.target)) e.stopImmediatePropagation();
    else take(e);
  });
  listen('blur', () => { if (editing && !launcher) close(false); }, false);
  listen('resize', () => { if (editing) { finishDrag(); ui?.explain(); fit(); } }, false);
  const off = observeHudPreferences(p => {
    finishDrag();
    // Our writes notify synchronously. Don't replay old snapshots over settings replaced elsewhere.
    if (!writing && JSON.stringify(p) !== JSON.stringify(prefs)) undo.length = 0;
    update(p);
  });
  host.preview(prefs);
  let lastPad: boolean[] | null = null, lastPadKey = '';
  function pad(p: PadLike | null) {
    if (!editing || !p) { lastPad = null; return; }
    // C108-3: a replacement controller (the reader's identity, `padKey`) starts from its own sample, never the old one's.
    const key = padKey(p);
    if (key !== lastPadKey) { lastPad = null; lastPadKey = key; }
    const now = p.buttons.map(b => b.pressed), prev = lastPad;
    lastPad = now;
    if (!prev || drag) return;
    const press = (id: number) => now[id] && !prev[id];
    if (press(PAD_BUTTON.Circle)) { if (confirming) action('cancel'); else if (drawer) showDrawer(null); else close(); return; }
    if (confirming && ui) {
      if (press(PAD_BUTTON.Left) || press(PAD_BUTTON.Right)) {
        (doc.activeElement === ui.confirm ? ui.cancel : ui.confirm).focus();
      }
      if (press(PAD_BUTTON.Cross)) action(doc.activeElement === ui.confirm ? 'confirm' : 'cancel');
      return;
    }
    if (drawer === 'elements' && ui) {
      for (const dir of ['Left', 'Right', 'Up', 'Down'] as const) if (press(PAD_BUTTON[dir])) stepFocus('Arrow' + dir);
      if (press(PAD_BUTTON.Cross) && ui.picker.contains(doc.activeElement)) (doc.activeElement as HTMLElement).click();
      return;
    }
    if (press(PAD_BUTTON.Triangle)) { action('hidden'); return; }
    const step = Number(!!press(PAD_BUTTON.R1)) - Number(!!press(PAD_BUTTON.L1));
    if (step) cycle(step);
    for (const dir of ['Left', 'Right', 'Up', 'Down'] as const) if (press(PAD_BUTTON[dir])) action('Arrow' + dir);
    if (press(PAD_BUTTON.L2)) action('minus');
    if (press(PAD_BUTTON.R2)) action('plus');
    if (press(PAD_BUTTON.Square)) action('home');
  }
  return {
    active, pad,
    interrupt() { close(false); },
    frame() {
      if (launcher) { if (!launcher.isOpen()) close(); return; }
      if (!editing) return;
      const f = host.available();
      if (!f || startMenuLauncher(doc)?.isOpen()) { close(false); return; }
      if (f.width !== editing.width || f.height !== editing.height || f.spectator !== editing.spectator ||
          f.path !== editing.path || f.binoculars !== editing.binoculars) {
        finishDrag(); ui?.explain(); editing = f; fit(); paint();
      } else if (f.visible !== editing.visible) {
        // A notification can fade while the pointer is captured. Keep the drag until release.
        editing = f; paint();
        if (ui?.root.querySelector('.is-inspecting[hidden]')) ui.explain();
      }
    },
    dispose() { close(false); off(); for (const remove of listeners.splice(0)) remove(); },
  };
}
