// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { moveHudRect, positionOf, resizeHudGroup } from '../src/hudGestures';
import { mountHudEditor } from '../src/hudEditor';
import { BoundKeyReader, ControllerInput } from '../src/controllerInput';
import { PAD_BUTTON } from '../src/gamepad';
import { bindHooks, FEATURE_BINDS_KEY, featureRowRecord, PAGE_FEATURES, profileKeys, saveFeatureRow, START_MENU_BINDS_KEY } from '../src/padExtras';
import { ScoreboardKeys } from '../src/scoreboardKeys';
import { StartMenuKeys } from '../src/startMenuKeys';
import { installStreamerHotkey } from '../src/streamerMode';
import { NAME_TAGS_KEY } from '../src/nameTags';
import { hudGroupRects, type HudQuad } from '../src/hudLayout';
import { hudGroupMask, visibleHudGroups } from '../src/hudGroups';
import { offerStartMenuLauncher } from '../src/startMenuLauncher';
import { mountRoundTextLine } from '../src/roundTextLine';
import { Hud } from '../src/hud';
import { defaultHudPreferences, readHudPreferences, writeHudPreferences } from '../src/hudPreferences';

const frame = { width: 640, height: 448 };
const box = { x: 3, y: 71, w: 50, h: 20 };
describe('HUD editor gestures (browser adaptation)', () => {
  it('snaps each axis independently to screen and peer edges, and bypasses with Shift', () => {
    const peer = { ...box, x: 130, y: 95 };
    expect(moveHudRect(box, frame, [peer], 5)).toMatchObject({ x: 0, y: 75, guideX: 0, guideY: 95 });
    expect(moveHudRect(box, frame, [peer], 0)).toMatchObject({ x: 3, y: 71 });
    expect(moveHudRect({ ...box, x: 293, y: 217 }, frame, [], 5)).toMatchObject({ x: 295, y: 214 });
    expect(moveHudRect({ ...box, x: 194, y: 111 }, frame, [{ ...peer, w: 180, h: 52 }], 5)).toMatchObject({ x: 195, y: 111 });
  });
  it('saves normalized travel and keeps constrained axes when only the other axis moved', () => {
    expect(positionOf({ ...box, x: 590, y: 428 }, frame, { s: 1.25 })).toEqual({ s: 1.25, x: 1, y: 1 });
    expect(positionOf({ ...box, w: 640, y: 0 }, frame, { s: 2, x: .8, y: .4 })).toEqual({ s: 2, x: .8, y: 0 });
  });
  it('keeps a saved edge fraction when a fitted size leaves only floating point noise', () => {
    const narrow = { width: 1200, height: 900 };
    const composer = { s: 1, x: .8, y: .4 };
    const prefs = { ...defaultHudPreferences(), enabled: true, percent: 125, groups: { composer } };
    const rect = hudGroupRects(narrow, prefs).composer;
    expect(rect.w).toBeCloseTo(narrow.width);
    const moved = positionOf({ ...rect, x: 0, y: 0 }, narrow, composer);
    expect(moved).toEqual({ s: 1, x: .8, y: 0 });
    const wide = { ...narrow, width: 1600 };
    const restored = hudGroupRects(wide, { ...prefs, groups: { composer: moved } }).composer;
    expect(restored.x).toBeCloseTo(.8 * (wide.width - restored.w));
    expect(positionOf({ ...rect, h: narrow.height - 1e-13, y: 0 }, narrow, composer).y).toBe(.4);
  });
  it('resizes relative to the global base with a bounded local factor', () => {
    expect(resizeHudGroup({ ...box, w: 125, h: 125 }, 1.2, 25, 25)).toBe(1.4);
    expect(resizeHudGroup(box, 1, -200, 0)).toBe(.5);
    expect(resizeHudGroup(box, 1, 900, 0)).toBe(2);
  });
});

const clean: (() => void)[] = [];
afterEach(() => { for (const f of clean.splice(0)) f(); document.body.replaceChildren(); writeHudPreferences(defaultHudPreferences()); });
function key(code: string, type = 'keydown') {
  const event = new KeyboardEvent(type, { code, bubbles: true, cancelable: true });
  document.body.dispatchEvent(event);
  return event;
}
// Both hosts' predicate (main.ts, matchMount.ts): the scoreboard's reader, then START's.
function fixture(board?: ScoreboardKeys, start?: StartMenuKeys) {
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  canvas.getBoundingClientRect = () => new DOMRect(40, 10, 1280, 448);
  let enabled = true, visible = hudGroupMask.ammo | hudGroupMask.compass;
  const preview = vi.fn();
  const editor = mountHudEditor(canvas, { preview, shortcutTakes: e => !!board?.takes(e) || !!start?.takes(e),
    available: () => enabled ? { ...frame, binoculars: false, spectator: false, visible } : null });
  clean.push(editor.dispose);
  const button = (action: string) => document.querySelector<HTMLButtonElement>('[data-hud-action="' + action + '"]')!;
  return { editor, preview, button, draw(mask: number) { visible = mask; editor.frame(); }, block() { enabled = false; } };
}
describe('Alt ownership and persistence', () => {
  it.each(['AltLeft', 'AltRight'])('leaves the full %s press to the bound game action, including its release', code => {
    const reader = new BoundKeyReader({ frame: () => {} });
    reader.want([code]);
    const old = profileKeys.codes;
    profileKeys.codes = [code];
    document.addEventListener('keydown', reader.onDown, true);
    document.addEventListener('keyup', reader.onUp, true);
    clean.push(() => {
      document.removeEventListener('keydown', reader.onDown, true);
      document.removeEventListener('keyup', reader.onUp, true);
      profileKeys.codes = old;
    });
    const { editor } = fixture();
    expect(key(code).defaultPrevented).toBe(false);
    expect(editor.active()).toBe(false);
    expect(reader.isDown(code)).toBe(true);
    key(code, 'keyup');
    expect(reader.isDown(code)).toBe(false);
    key(code === 'AltLeft' ? 'AltRight' : 'AltLeft');
    expect(editor.active()).toBe(true);
  });
  it('leaves Alt alone while listening for a new binding', () => {
    const { editor } = fixture();
    bindHooks.listening = true;
    try {
      expect(key('AltLeft').defaultPrevented).toBe(false);
      expect(editor.active()).toBe(false);
    } finally { bindHooks.listening = false; }
  });
  it('yields a saved secondary Alt chord to the scoreboard until its key is released', () => {
    const board = new ScoreboardKeys(() => true);
    const { editor } = fixture(board);
    board.bindKey(window);
    clean.push(() => { board.unbindKey(); localStorage.removeItem(FEATURE_BINDS_KEY); });
    localStorage.setItem(FEATURE_BINDS_KEY, featureRowRecord(null, 'scoreboard', [null, { kind: 'key', code: 'KeyX', alt: true }]));
    key('AltLeft');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyX', altKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    expect(editor.active()).toBe(false);
    expect(board.held()).toBe(true);
    key('AltLeft', 'keyup');
    expect(board.held()).toBe(true);
    key('KeyX', 'keyup');
    expect(board.held()).toBe(false);
  });
  function altX(init: KeyboardEventInit = {}) {
    const event = new KeyboardEvent('keydown', { code: 'KeyX', altKey: true, bubbles: true, cancelable: true, ...init });
    document.body.dispatchEvent(event);
    return event;
  }
  it('only yields the report chord while the scoreboard is held', () => {
    const board = new ScoreboardKeys(() => true);
    const { editor } = fixture(board);
    board.bindKey(window);
    clean.push(() => { board.unbindKey(); localStorage.removeItem(FEATURE_BINDS_KEY); });
    localStorage.setItem(FEATURE_BINDS_KEY, featureRowRecord(null, 'damageReport', [null, { kind: 'key', code: 'KeyX', alt: true }]));
    key('AltLeft'); altX(); key('KeyX', 'keyup');
    expect(editor.active()).toBe(true);
    expect(board.hold()).toEqual({ select: false, report: false });
    key('AltLeft', 'keyup');
    key('Tab'); key('AltLeft'); altX({ shiftKey: true }); key('KeyX', 'keyup');
    expect(editor.active()).toBe(false);
    expect(board.hold()).toEqual({ select: true, report: true });
    key('Tab', 'keyup'); key('AltLeft', 'keyup');
  });
  it('yields the scoreboard chord only when its listener is enabled', () => {
    let enabled = false;
    const board = new ScoreboardKeys(() => enabled);
    const { editor } = fixture(board);
    board.bindKey(window);
    clean.push(() => { board.unbindKey(); localStorage.removeItem(FEATURE_BINDS_KEY); });
    localStorage.setItem(FEATURE_BINDS_KEY, featureRowRecord(null, 'scoreboard', [{ kind: 'key', code: 'KeyX', alt: true }, null]));
    key('AltLeft'); altX(); key('KeyX', 'keyup');
    expect(editor.active()).toBe(true);
    enabled = true;
    altX(); expect(board.held()).toBe(true);
    key('KeyX', 'keyup'); expect(board.held()).toBe(false);
  });
  it('does not forward a scoreboard repeat if the editor owns its release', () => {
    const board = new ScoreboardKeys(() => true);
    const { editor } = fixture(board);
    board.bindKey(window);
    clean.push(() => { board.unbindKey(); localStorage.removeItem(FEATURE_BINDS_KEY); });
    localStorage.setItem(FEATURE_BINDS_KEY, featureRowRecord(null, 'scoreboard', [null, { kind: 'key', code: 'KeyX', alt: true, shift: true }]));
    key('AltLeft'); altX(); altX({ repeat: true, shiftKey: true }); key('KeyX', 'keyup');
    expect(board.held()).toBe(false);
    expect(editor.active()).toBe(true);
  });
  it.each(['chatAll', 'chatTeam'] as const)('does not yield an offline %s chord to an inactive line', id => {
    const { editor } = fixture();
    const hud = new Hud();
    localStorage.setItem(FEATURE_BINDS_KEY, featureRowRecord(null, id, [{ kind: 'key', code: 'KeyX', alt: true }, null]));
    const { dispose, line } = mountRoundTextLine({
      hud, win: window, online: () => false, kbmControls: false, readOnly: false, whisper() {}, actors: () => [], sender: () => null,
    });
    clean.push(() => { dispose(); hud.dispose(); localStorage.removeItem(FEATURE_BINDS_KEY); });
    key('AltLeft'); altX();
    expect(editor.active()).toBe(true);
    expect(line.open).toBe(false);
  });
  it('gives a matching feature chord priority over an editor key while preserving exact modifiers', () => {
    const { editor } = fixture();
    const toast = vi.fn();
    const heard: string[] = [];
    const hear = (e: KeyboardEvent) => heard.push(e.code);
    window.addEventListener('keydown', hear);
    clean.push(() => { window.removeEventListener('keydown', hear); localStorage.removeItem(FEATURE_BINDS_KEY); });
    localStorage.setItem(FEATURE_BINDS_KEY, featureRowRecord(null, 'nameTags', [{ kind: 'key', code: 'KeyX', alt: true }, null]));
    key('AltRight');
    altX(); key('KeyX', 'keyup');
    expect(editor.active()).toBe(true);  // No listener has been installed yet.
    clean.push(installStreamerHotkey(window, toast), () => localStorage.removeItem(NAME_TAGS_KEY));
    for (const shiftKey of [true, false]) {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyX', altKey: true, shiftKey, bubbles: true, cancelable: true }));
      expect(editor.active()).toBe(shiftKey);
      key('KeyX', 'keyup');
    }
    expect(heard).toEqual(['KeyX']);
    expect(toast).toHaveBeenCalledTimes(1);
  });
  it('only counts visible quads of editable groups, including partially clipped and fading elements', () => {
    const quad: HudQuad = { element: 'panel', texture: 'test', x: 15, y: 40, w: 40, h: 20, turn: 0,
      u0: 0, v0: 0, u1: 1, v1: 1, rgba: [1, 1, 1, 1] };
    expect(visibleHudGroups(frame, [
      quad, { ...quad, element: 'compass', rgba: [1, 1, 1, 0] }, { ...quad, element: 'message', y: -20 },
      { ...quad, element: 'voice', w: 0 }, { ...quad, element: 'fader' },
      { ...quad, element: 'name', rgba: [1, 1, 1, 0], alphaRight: .2 },
    ])).toBe(hudGroupMask.ammo | hudGroupMask.health);
  });
  it('shows only drawn targets until Show hidden is checked, without changing settings or Undo', () => {
    const { button, draw } = fixture();
    const shown = () => [...document.querySelectorAll<HTMLElement>('[data-hud-group]:not([hidden])')].map(el => el.dataset.hudGroup);
    key('AltLeft');
    const toggle = button('hidden');
    expect(toggle.getAttribute('role')).toBe('checkbox');
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(shown()).toEqual(['ammo', 'compass']);
    expect(button('pick-zoom').hidden).toBe(true);
    toggle.focus(); key('Space');
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(shown()).toHaveLength(17);
    expect(button('pick-zoom').hidden).toBe(false);
    button('elements').click(); button('pick-zoom').click();
    toggle.click();
    expect(document.querySelector('.hud-edit .is-selected')).toBeNull();
    expect(shown()).toEqual(['ammo', 'compass']);
    draw(hudGroupMask.feed);
    expect(shown()).toEqual(['feed']);
    toggle.click(); key('AltLeft', 'keyup'); key('AltLeft');
    expect(shown()).toEqual(['feed']);
    expect(readHudPreferences()).toEqual(defaultHudPreferences());
    expect(button('undo').disabled).toBe(true);
  });
  it('keeps a drag through changes in drawn regions and releases a vanished target on drop', () => {
    const { draw } = fixture();
    key('AltLeft');
    const target = document.querySelector<HTMLElement>('[data-hud-group="compass"]')!;
    const pointer = (type: string, x: number) => target.dispatchEvent(new PointerEvent(type, { pointerId: 1, bubbles: true, clientX: x, clientY: 50, button: 0 }));
    pointer('pointerdown', 1150); pointer('pointermove', 920);
    draw(hudGroupMask.feed);
    expect(target.hidden).toBe(false);
    pointer('pointerup', 920);
    expect(target.hidden).toBe(true);
    expect(readHudPreferences().groups.compass?.x).toBeDefined();
  });
  it('does not apply held scale arrows to the entire HUD when a temporary region disappears', () => {
    const { button, draw } = fixture();
    key('AltLeft'); draw(hudGroupMask.feed);
    button('elements').click(); button('pick-feed').click(); button('plus').focus();
    key('ArrowRight'); draw(hudGroupMask.ammo);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', repeat: true, cancelable: true }));
    expect(readHudPreferences()).toMatchObject({ percent: 100, groups: { feed: { s: 1.05 } } });
    expect(button('elements').getAttribute('aria-expanded')).toBe('false');
    key('ArrowRight', 'keyup');
  });
  it('discards a pointer press that began on a scale target that disappeared before release', () => {
    const { button, draw } = fixture();
    key('AltLeft'); draw(hudGroupMask.feed);
    button('elements').click(); button('pick-feed').click();
    const click = () => button('plus').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    const press = () => button('plus').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    press(); draw(0); click();
    expect(readHudPreferences()).toEqual(defaultHudPreferences());
    press(); click();
    expect(readHudPreferences().percent).toBe(105);
  });
  it('tracks the main render path and the shared layout path as regions appear and disappear', () => {
    const hud = new Hud();
    clean.push(() => hud.dispose());
    const px = { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(255) };
    hud.setBitmaps({ 'compass_lo.tif': px, 'newweapnbkrnd.tif': px, 'font_text_01.tif': px });
    hud.setVisible(true); hud.step(2);
    const render = () => hud.render({ autoClear: true, getDrawingBufferSize: v => v.set(640, 448), render() {} });
    render();
    const has = (mask: number) => !!(hud.editableFrame()!.visible & mask);
    expect(has(hudGroupMask.ammo)).toBe(true);
    expect(has(hudGroupMask.zoom)).toBe(false);
    hud.patch({ zoom: 3 }); render();
    expect(has(hudGroupMask.ammo)).toBe(false);
    expect(has(hudGroupMask.zoom)).toBe(true);
    const visible = hud.editableFrame()!.visible;
    hud.layoutFrame(frame, 0);
    expect(hud.editableFrame()!.visible).toBe(visible);
  });
  it('explains the hovered target and the resize grip, and removes help on leave or drag', () => {
    const { button } = fixture();
    key('AltLeft');
    const target = document.querySelector<HTMLElement>('[data-hud-group="compass"]')!;
    const help = () => document.querySelector<HTMLElement>('[role="tooltip"]:not([hidden])');
    const pointer = (el: Element, type: string) => el.dispatchEvent(new PointerEvent(type, {
      pointerId: 1, pointerType: 'mouse', bubbles: true, clientX: 1150, clientY: 70, button: 0,
    }));
    pointer(target, 'pointerover');
    expect(help()?.textContent).toContain('Compass');
    expect(help()?.textContent).toContain('Drag to move');
    pointer(target.querySelector('i')!, 'pointerover');
    expect(help()?.textContent).toContain('Drag to resize');
    pointer(target, 'pointerout');
    expect(help()).toBeNull();
    button('elements').click(); button('pick-compass').focus();
    expect(help()?.textContent).toContain('Compass');
    key('Escape');
    expect(help()).toBeNull();
    pointer(target, 'pointerover'); pointer(target, 'pointerdown');
    expect(help()).toBeNull();
  });
  it('does not undo over a layout replaced in settings, by import or in another tab', () => {
    const { button } = fixture();
    key('AltLeft'); button('plus').click(); button('plus').click();
    expect(button('undo').disabled).toBe(false);
    button('undo').click(); expect(readHudPreferences().percent).toBe(105);
    expect(button('undo').disabled).toBe(false);
    key('AltLeft', 'keyup');
    const imported = { ...defaultHudPreferences(), enabled: true, percent: 150, groups: { timer: { s: .8 } } };
    writeHudPreferences(imported);
    key('AltRight');
    expect(button('undo').disabled).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ', ctrlKey: true, cancelable: true }));
    expect(readHudPreferences()).toEqual(imported);
    button('minus').click();
    button('undo').click();
    expect(readHudPreferences()).toEqual(imported);
  });
  it('uses a compact − / percent / + stepper with settings and dock at the end of the top row', () => {
    const { button } = fixture();
    key('AltLeft');
    const scale = document.querySelector('.hud-edit .hud-scale')!;
    expect(scale.querySelector('input[type=range]')).toBeNull();
    expect([...scale.querySelectorAll('button, output')].map(el => el.getAttribute('data-hud-action') ?? el.textContent))
      .toEqual(['elements', 'minus', '100%', 'plus', 'settings', 'dock']);
    expect(button('dock').title).toBe('Move toolbar to bottom');
    button('dock').click();
    expect(button('dock').title).toBe('Move toolbar to top');
    key('AltLeft', 'keyup'); key('AltLeft');
    expect(button('dock').title).toBe('Move toolbar to bottom');
  });
  it('keeps the chosen dock when selecting or restoring an overlapping element', () => {
    const { button } = fixture();
    key('AltLeft');
    const panel = document.querySelector<HTMLElement>('.hud-edit aside')!;
    const compass = document.querySelector<HTMLElement>('[data-hud-group="compass"]')!;
    panel.getBoundingClientRect = () => new DOMRect(12, 12, 356, 91);
    compass.getBoundingClientRect = () => new DOMRect(280, 30, 90, 90);
    button('elements').click(); button('pick-compass').click();
    expect(button('dock').title).toBe('Move toolbar to bottom');
    button('dock').click(); button('home').click();
    expect(button('dock').title).toBe('Move toolbar to top');
  });
  it('keeps repeated arrows on scale at both limits without opening the picker or nudging', () => {
    const { button } = fixture();
    writeHudPreferences({ ...defaultHudPreferences(), enabled: true, percent: 195, groups: { compass: { s: .55 } } });
    const hold = (code: string) => {
      key(code);
      window.dispatchEvent(new KeyboardEvent('keydown', { code, repeat: true, cancelable: true }));
      key(code, 'keyup');
    };
    key('AltLeft'); button('plus').focus(); hold('ArrowRight');
    expect(document.activeElement).toBe(button('minus'));
    expect(button('elements').getAttribute('aria-expanded')).toBe('false');
    button('elements').click(); button('pick-compass').click();
    button('minus').focus(); hold('ArrowLeft');
    expect(document.activeElement).toBe(button('plus'));
    expect(readHudPreferences().groups.compass).toEqual({ s: .5 });
  });
  it('edits only the active scale by keyboard or pointer and restores the previous value with Undo', () => {
    const { button } = fixture();
    key('AltLeft');
    const percent = document.querySelector('.hud-edit output')!;
    expect(percent.getAttribute('aria-label')).toBe('HUD scale');
    expect(document.querySelector('.hud-edit .is-selected')).toBeNull();
    button('plus').querySelector('svg')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(readHudPreferences().percent).toBe(105);
    button('elements').click();
    expect(button('elements').getAttribute('aria-expanded')).toBe('true');
    button('pick-compass').click();
    expect(button('elements').getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button('elements'));
    expect(percent.getAttribute('aria-label')).toBe('Compass size');
    expect(percent.textContent).toBe('100%');
    button('plus').focus(); key('ArrowRight');
    expect(readHudPreferences()).toMatchObject({ percent: 105, groups: { compass: { s: 1.05 } } });
    expect(readHudPreferences().groups.compass?.x).toBeUndefined();
    button('undo').click();
    expect(percent.textContent).toBe('100%');
    button('all').click();
    expect(percent.textContent).toBe('105%');
    expect(percent.getAttribute('aria-label')).toBe('HUD scale');
    expect(document.querySelector('.hud-edit .is-selected')).toBeNull();
  });
  it('shows the whole Ammo tag without changing its negative game margin, and keeps movement contextual', () => {
    const { button, editor } = fixture();
    key('AltLeft');
    const ammo = document.querySelector<HTMLElement>('[data-hud-group="ammo"]')!;
    expect(ammo.style.left).toBe('0%');
    expect(ammo.style.width).toBe('25%');
    expect(hudGroupRects(frame, readHudPreferences()).ammo.x).toBe(-10);
    button('elements').click(); button('pick-ammo').click();
    button('move').click();
    expect(button('move').getAttribute('aria-expanded')).toBe('true');
    key('Escape');
    expect(document.activeElement).toBe(button('move'));
    expect(editor.active()).toBe(true);
    expect(button('move').getAttribute('aria-expanded')).toBe('false');
    expect(readHudPreferences()).toEqual(defaultHudPreferences());
  });
  it('never moves the last element from Entire HUD, and hands the arrows back after pointing', () => {
    const { button } = fixture();
    key('AltLeft'); key('ArrowLeft');
    expect(readHudPreferences()).toEqual(defaultHudPreferences());
    button('minus').focus();
    const compass = document.querySelector<HTMLElement>('[data-hud-group="compass"]')!;
    for (const type of ['pointerdown', 'pointerup']) {
      compass.dispatchEvent(new PointerEvent(type, { pointerId: 1, bubbles: true, clientX: 1150, clientY: 55, button: 0 }));
    }
    key('ArrowLeft');
    const before = readHudPreferences();
    expect(before.groups.compass?.x).toBeDefined();
    expect(before.groups.compass?.s).toBe(1);
    button('all').click(); key('ArrowLeft');
    expect(readHudPreferences()).toEqual(before);
  });
  it('lets the keyboard and pad choose a target before nudging, including after returning to Entire HUD', () => {
    const { editor, button } = fixture();
    key('AltLeft'); key('ArrowRight');
    expect(document.activeElement).toBe(button('pick-all'));
    key('ArrowRight'); key('Enter');
    expect(document.querySelector('.hud-edit .is-selected')?.getAttribute('data-hud-group')).toBe('ammo');
    button('all').click();
    const press = (index: number) => editor.pad({
      id: 'pad', index: 0, connected: true, mapping: 'standard', axes: [],
      buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: i === index, value: Number(i === index) })),
    });
    press(-1); press(15); press(-1); press(15); press(-1); press(15); press(-1); press(0);
    expect(document.querySelector('.hud-edit .is-selected')?.getAttribute('data-hud-group')).toBe('compass');
    expect(readHudPreferences()).toEqual(defaultHudPreferences());
    press(-1); press(14);
    expect(readHudPreferences().groups.compass?.x).toBeDefined();
    press(-1); press(4); press(-1); press(4);
    expect(document.querySelector('.hud-edit .is-selected')).toBeNull();
    press(-1); press(7);
    expect(readHudPreferences().percent).toBe(105);
  });
  it('allows the short-screen picker to scroll without passing the wheel to the match', () => {
    const { button } = fixture();
    key('AltLeft'); button('elements').click();
    const wheel = vi.fn();
    document.addEventListener('wheel', wheel);
    clean.push(() => document.removeEventListener('wheel', wheel));
    const scroll = () => button('pick-ammo').dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 90 }));
    expect(scroll()).toBe(true);
    expect(wheel).not.toHaveBeenCalled();
    key('Escape');
    expect(scroll()).toBe(false);
  });
  it('respects both stepper limits and keeps the other scale unchanged', () => {
    const { button } = fixture();
    writeHudPreferences({ ...defaultHudPreferences(), enabled: true, percent: 195, groups: { ammo: { s: .55 } } });
    key('AltLeft'); button('plus').click();
    expect(button('plus').disabled).toBe(true);
    button('elements').click(); button('pick-ammo').click();
    expect(button('plus').disabled).toBe(false);
    button('minus').click();
    expect(button('minus').disabled).toBe(true);
    expect(readHudPreferences()).toMatchObject({ percent: 200, groups: { ammo: { s: .5 } } });
  });
  it('withholds a held nudge through release while passing releases for keys already down at entry', () => {
    const { editor } = fixture();
    key('KeyA'); key('AltLeft');
    expect(key('KeyA', 'keyup').defaultPrevented).toBe(false);
    expect(key('ArrowRight').defaultPrevented).toBe(true);
    key('AltLeft', 'keyup');
    expect(editor.active()).toBe(false);
    const held = new KeyboardEvent('keydown', { code: 'ArrowRight', bubbles: true, cancelable: true, repeat: true });
    document.body.dispatchEvent(held);
    expect(held.defaultPrevented).toBe(true);
    expect(key('ArrowRight', 'keyup').defaultPrevented).toBe(true);
    expect(key('ArrowRight').defaultPrevented).toBe(false);
  });
  it('requires explicit controller confirmation even after focus leaves the buttons', () => {
    const { editor, button } = fixture();
    const before = { ...defaultHudPreferences(), percent: 125, enabled: true };
    writeHudPreferences(before);
    key('AltLeft'); button('reset').click(); key('AltLeft', 'keyup');
    button('cancel').blur();
    const poll = (pressed: boolean) => editor.pad({
      id: 'pad', index: 0, connected: true, mapping: 'standard', axes: [], buttons: [{ pressed, value: Number(pressed) }],
    });
    poll(false); poll(true);
    expect(readHudPreferences()).toEqual(before);
  });
  // C108-3: the real reader (`ControllerInput.poll` -> `hudPad` -> `editorPad`) replaces its pad while the editor is open.
  it.each([
    ['a scale step', PAD_BUTTON.R2, false],
    ['a focused Reset all confirmation', PAD_BUTTON.Cross, true],
  ] as const)('a replacement controller starts from its own sample: %s it already holds does not act', (_, held, confirm) => {
    const { editor, button } = fixture();
    const input = new ControllerInput();
    input.editorActive = editor.active;
    input.editorPad = editor.pad;
    const pad = (index: number, id: string, down?: number) => input.poll({ getGamepads: () => [{
      index, id, connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 18 }, (_, i) => ({ pressed: i === down, value: i === down ? 1 : 0 })),
    }] });
    const before = { ...defaultHudPreferences(), percent: 125, enabled: true };
    writeHudPreferences(before);
    pad(0, 'first');
    key('AltLeft');
    if (confirm) { button('reset').click(); button('confirm').focus(); }
    expect(editor.active()).toBe(true);
    pad(0, 'first');
    pad(1, 'second', held);
    pad(1, 'second', held);
    expect(readHudPreferences()).toEqual(before);
    // The replacement's own fresh press still acts.
    pad(1, 'second');
    pad(1, 'second', held);
    expect(readHudPreferences()).not.toEqual(before);
  });
  it('uses the live buffer, hides when menus take over and restores saved edits on the next mount', () => {
    const canvas = document.createElement('canvas');
    const hud = new Hud();
    hud.setBitmaps({ 'compass_lo.tif': { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(255) } });
    hud.setVisible(true);
    const mount = () => mountHudEditor(canvas, { available: () => hud.editableFrame(), preview: p => hud.customize(p) });
    const editor = mount();
    clean.push(editor.dispose);
    hud.layoutFrame(frame, 1);
    key('AltLeft');
    expect(editor.active()).toBe(true);
    document.querySelector<HTMLButtonElement>('[data-hud-action="plus"]')!.click();
    hud.setStartMenu(true); editor.frame();
    expect(editor.active()).toBe(false);
    editor.dispose();
    hud.setStartMenu(false); hud.customize(defaultHudPreferences());
    const next = mount();
    clean.push(next.dispose, () => hud.dispose());
    expect(hud.layoutFrame(frame, 1).quads.find(q => q.element === 'compass')!.w).toBeCloseTo(96 * 1.05);
    hud.setVisible(false);
    hud.setSpectator({ followed: null, stats: null });
    key('AltLeft');
    hud.layoutFrame(frame, .1); next.frame();
    const shown = (id: string) => !!document.querySelector('[data-hud-group="' + id + '"]:not([hidden])');
    expect(shown('compass')).toBe(false);
    expect(shown('stats')).toBe(false); // no stats or font in this fixture
    for (const path of ['teammate', 'own'] as const) {
      hud.setSpectator({ path, followed: null, stats: null });
      const pass = hud.layoutFrame(frame, .1); next.frame();
      expect(shown('ammo')).toBe(pass.quads.some(q => q.element === 'panel'));
      expect(shown('compass')).toBe(pass.quads.some(q => q.element === 'compass'));
      expect(shown('stance')).toBe(false);
      expect(shown('stats')).toBe(false);
    }
    hud.setSpectatorHud(false); next.frame();
    expect(next.active()).toBe(false);
  });
  it('cancels a handle resize on lost capture and saves separate global and local scales on release', () => {
    const { button } = fixture();
    key('AltLeft'); button('plus').click();
    const handle = document.querySelector<HTMLElement>('[data-hud-group="compass"] i')!;
    const pointer = (type: string, dx = 0) => handle.dispatchEvent(new PointerEvent(type, {
      pointerId: 2, bubbles: true, clientX: 900 + 2 * dx, clientY: 150 + dx, button: 0,
    }));
    pointer('pointerdown'); pointer('pointermove', 32); pointer('lostpointercapture');
    expect(readHudPreferences().groups.compass).toBeUndefined();
    pointer('pointerdown'); pointer('pointermove', 32); pointer('pointerup', 32);
    const saved = readHudPreferences();
    expect(saved.percent).toBe(105);
    expect(saved.groups.compass?.s).toBe(1.2);
  });
  it('yields Alt chords bound to open team chat without sending input to play', () => {
    const { editor } = fixture();
    const hud = new Hud();
    const { dispose, line } = mountRoundTextLine({
      hud, win: window, online: () => true, kbmControls: false, readOnly: false, whisper() {}, actors: () => [], sender: () => null,
      chatKeys: () => ({ all: [], team: [{ kind: 'key', code: 'KeyY', alt: true }] }),
    });
    clean.push(dispose);
    key('AltLeft');
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyY', altKey: true, cancelable: true }));
    expect(line.open).toBe(true);
    expect(editor.active()).toBe(false);
    expect(hud.history.open).toBe(true);
  });
  it('does not mistake focus moving to the launcher iframe for losing the window', () => {
    const prior = document.createElement('button');
    document.body.append(prior); prior.focus();
    const { editor, button } = fixture();
    let open = false;
    clean.push(offerStartMenuLauncher(document, {
      isOpen: () => open,
      open() { open = true; window.dispatchEvent(new Event('blur')); },
    }));
    key('AltLeft'); button('settings').focus(); button('settings').click();
    key('AltLeft', 'keyup'); open = false; editor.frame();
    expect(document.activeElement).toBe(prior);
  });
  it('defaults to Cancel and confirms only after focusing Reset all', () => {
    const { button } = fixture();
    const before = { ...defaultHudPreferences(), percent: 150, enabled: true };
    writeHudPreferences(before);
    key('AltLeft'); button('reset').click(); key('AltLeft', 'keyup');
    expect(document.activeElement).toBe(button('cancel'));
    key('Enter');
    expect(readHudPreferences()).toEqual(before);
    key('AltLeft'); button('reset').click(); key('AltLeft', 'keyup');
    key('Tab');
    expect(document.activeElement).toBe(button('confirm'));
    key('Space');
    expect(readHudPreferences()).toEqual(defaultHudPreferences());
  });
  it('opens the actual HUD tab, swallowing Alt release without closing the launcher', () => {
    const { editor, button } = fixture();
    let open = false;
    const launcher = { isOpen: () => open, open: vi.fn(() => { open = true; }) };
    clean.push(offerStartMenuLauncher(document, launcher));
    expect(key('AltLeft').defaultPrevented).toBe(true);
    button('settings').click();
    expect(launcher.open).toHaveBeenCalledWith({ settings: 'hud' });
    key('AltLeft', 'keyup');
    expect(open).toBe(true);
    expect(editor.active()).toBe(true);
    open = false; editor.frame();
    expect(editor.active()).toBe(false);
  });
  it('consumes plain Escape before START, then yields the next fresh press', () => {
    const { editor, button } = fixture();
    // The replay stack adds the START reader. Exercise it whenever present, and always probe the same capture phase.
    type Reader = { bind(target: Window): void; unbind(): void; take(): boolean };
    const modules = import.meta.glob<{ StartMenuKeys: new (enabled: () => boolean) => Reader }>(
      '../src/startMenuKeys.ts', { eager: true });
    const Reader = modules['../src/startMenuKeys.ts']?.StartMenuKeys;
    expect(!!Reader).toBe(PAGE_FEATURES.some(f => String(f.id) === 'startMenu'));
    const probe = vi.fn((e: KeyboardEvent) => e.code);
    window.addEventListener('keydown', probe, true);
    const start = Reader && new Reader(() => true);
    start?.bind(window);
    clean.push(() => { window.removeEventListener('keydown', probe, true); start?.unbind(); });
    key('AltLeft'); button('reset').click(); key('AltLeft', 'keyup');
    expect(editor.active()).toBe(true);
    probe.mockClear();
    key('Escape'); key('Escape', 'keyup');
    expect(editor.active()).toBe(false);
    expect(probe).not.toHaveBeenCalled();
    if (start) expect(start.take()).toBe(false);
    key('Escape'); key('Escape', 'keyup');
    expect(probe).toHaveBeenCalledTimes(1);
    if (start) { expect(start.take()).toBe(true); expect(start.take()).toBe(false); }
  });
  it('confirms Reset all after Alt release, keeps font smoothing off and offers undo on the next edit', () => {
    const before = { ...defaultHudPreferences(), smoothing: false, enabled: true, percent: 125, groups: { compass: { s: 1.2, x: 1, y: 0 } } };
    writeHudPreferences(before);
    const { editor, button } = fixture();
    key('AltLeft'); button('reset').click(); key('AltLeft', 'keyup');
    expect(editor.active()).toBe(true);
    expect(readHudPreferences()).toEqual(before);
    button('confirm').click();
    expect(readHudPreferences()).toEqual({ ...defaultHudPreferences(), smoothing: false });
    key('AltLeft'); button('undo').click();
    expect(readHudPreferences()).toEqual(before);
  });
  it('previews a stretched move, commits on pointerup, cancels on blur and resets only position on double-click', () => {
    writeHudPreferences({ ...defaultHudPreferences(), groups: { compass: { s: 1.2 } } });
    const { preview, editor } = fixture();
    key('AltLeft');
    const target = document.querySelector<HTMLElement>('[data-hud-group="compass"]')!;
    const pointer = (type: string, x: number) => target.dispatchEvent(new PointerEvent(type, { pointerId: 1, bubbles: true, clientX: x, clientY: 70, button: 0 }));
    pointer('pointerdown', 1140); pointer('pointermove', 580);
    expect(preview.mock.lastCall?.[0].groups.compass.x).toBeLessThan(.6);
    expect(readHudPreferences().groups.compass?.x).toBeUndefined();
    pointer('pointerup', 580);
    const saved = readHudPreferences();
    expect(saved.groups.compass?.x).toBeDefined();
    pointer('pointerdown', 580); pointer('pointermove', 80);
    window.dispatchEvent(new Event('blur'));
    expect(editor.active()).toBe(false);
    expect(preview.mock.lastCall?.[0]).toEqual(saved);
    key('AltLeft');
    document.querySelector('[data-hud-group="compass"]')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(readHudPreferences().groups.compass).toEqual({ s: 1.2 });
  });
  it('steps from displayed scale, consumes key and wheel input, cancels on takeover and releases listeners', () => {
    writeHudPreferences({ ...defaultHudPreferences(), percent: 150 });
    const { button, editor, block } = fixture();
    key('AltLeft'); button('plus').click();
    expect(readHudPreferences()).toMatchObject({ enabled: true, percent: 105 });
    expect(key('KeyX').defaultPrevented).toBe(true);
    expect(document.body.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true }))).toBe(false);
    block(); editor.frame();
    expect(editor.active()).toBe(false);
    editor.dispose();
    expect(key('AltLeft').defaultPrevented).toBe(false);
    expect(document.querySelector('[data-hud-group]')).toBeNull();
  });
});

// Plan 2026-12-14-hud-qol, Log (the #1101 integration check): START's keyboard reader is bound after the editor in both
// hosts, so the open editor sees a key first; a fresh Alt chord goes to START only while its reader would take it.
describe('START beside the editor (both hosts: editor first, one predicate)', () => {
  const press = (code: string, init: KeyboardEventInit = {}, type = 'keydown') => {
    const event = new KeyboardEvent(type, { code, bubbles: true, cancelable: true, ...init });
    document.body.dispatchEvent(event);
    return event;
  };
  function host(startOn: () => boolean = () => true) {
    const board = new ScoreboardKeys(() => true);
    const start = new StartMenuKeys(startOn);
    const ed = fixture(board, start);   // the editor's window listeners first, as both hosts mount it
    start.bind(window);
    board.bindKey(window);
    clean.push(() => {
      start.unbind(); board.unbindKey();
      localStorage.removeItem(FEATURE_BINDS_KEY); localStorage.removeItem(START_MENU_BINDS_KEY);
    });
    return { ...ed, board, start };
  }
  it('Escape with the editor open closes the editor and queues no START', () => {
    const { editor, start } = host();
    key('AltLeft');
    expect(editor.active()).toBe(true);
    expect(press('Escape', { altKey: true }).defaultPrevented).toBe(true);   // Alt still down: the key carries it
    expect(editor.active()).toBe(false);
    press('Escape', { altKey: true }, 'keyup'); key('AltLeft', 'keyup');
    expect(start.take()).toBe(false);
  });
  it('Escape with the editor closed opens START, as without the editor', () => {
    const { editor, start } = host();
    const e = press('Escape');
    expect(e.defaultPrevented).toBe(true);
    expect(editor.active()).toBe(false);
    press('Escape', {}, 'keyup');
    expect(start.take()).toBe(true);
    expect(start.take()).toBe(false);
  });
  it('a START rebound to a fresh Alt chord closes the editor and opens START while its reader is active', () => {
    let startOn = true;
    const { editor, start } = host(() => startOn);
    saveFeatureRow('startMenu', [{ kind: 'key', code: 'KeyX', alt: true }, null]);
    key('AltLeft');
    expect(press('KeyX', { altKey: true }).defaultPrevented).toBe(true);
    expect(editor.active()).toBe(false);
    expect(start.take()).toBe(true);
    press('KeyX', { altKey: true }, 'keyup'); key('AltLeft', 'keyup');
    startOn = false;   // START's reader inactive: the editor keeps the chord
    key('AltLeft');
    expect(press('KeyX', { altKey: true }).defaultPrevented).toBe(true);
    expect(editor.active()).toBe(true);
    expect(start.take()).toBe(false);
    press('KeyX', { altKey: true }, 'keyup'); key('AltLeft', 'keyup');
    startOn = true;   // a repeat stays with the editor that owns its release
    key('AltLeft'); press('KeyX', { altKey: true, repeat: true });
    expect(editor.active()).toBe(true);
    expect(start.take()).toBe(false);
  });
  it('the scoreboard holds through either of two bound keys with the editor closed, and gets neither while it is open', () => {
    const { editor, board, start } = host();
    localStorage.setItem(FEATURE_BINDS_KEY, featureRowRecord(null, 'scoreboard', [{ kind: 'key', code: 'Tab' }, { kind: 'key', code: 'KeyB' }]));
    key('Tab'); key('KeyB'); key('KeyB', 'keyup');
    expect(board.held()).toBe(true);
    key('KeyB'); key('Tab', 'keyup');
    expect(board.held()).toBe(true);
    key('KeyB', 'keyup');
    expect(board.held()).toBe(false);
    key('AltLeft');
    press('Tab', { altKey: true }); press('KeyB', { altKey: true });
    expect(editor.active()).toBe(true);
    expect(board.held()).toBe(false);
    press('Tab', { altKey: true }, 'keyup'); press('KeyB', { altKey: true }, 'keyup'); key('AltLeft', 'keyup');
    expect(editor.active()).toBe(false);
    key('KeyB');
    expect(board.held()).toBe(true);
    key('KeyB', 'keyup');
    expect(board.held()).toBe(false);
    expect(start.take()).toBe(false);
  });
});

describe('Both hosts bind the editor before START and ask START too (main.ts, matchMount.ts; held on the sources)', () => {
  const src = (f: string) => readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src', f), 'utf-8');
  const ASKS = 'shortcutTakes: e => scoreboardKeys.takes(e) || startKeys.takes(e),';
  it('main.ts: the editor mounts before START binds, asks both readers and clears START under its hold', () => {
    const main = src('main.ts');
    const mount = main.indexOf('const hudEditor = replayHud ? null : mountHudEditor(canvas, {');
    expect(mount).toBeGreaterThan(-1);
    expect(main.indexOf('if (!REPLAY_WORLD) startKeys.bind(globalThis);')).toBeGreaterThan(mount);
    expect(main.slice(mount, main.indexOf('});', mount))).toContain(ASKS);
    const hold = main.indexOf('if (loadingJoin.blocked || hudEditor?.active()) {');
    expect(hold).toBeGreaterThan(-1);
    expect(main.slice(hold, main.indexOf('claimR1 = false;', hold))).toContain('startKeys.clear();');
  });
  it('matchMount.ts: the editor mounts at attach before START binds, asks both readers and clears START under its hold', () => {
    const mm = src('matchMount.ts');
    const attach = mm.indexOf('const attachTo = (');
    const mount = mm.indexOf('mountHudEditor(canvas, {', attach);
    expect(mount).toBeGreaterThan(attach);
    expect(mm.indexOf('startKeys.bind(win as unknown as EventTarget);', attach)).toBeGreaterThan(mount);
    expect(mm.slice(mount, mm.indexOf('});', mount))).toContain(ASKS);
    expect(mm).toContain('const held = (o.blocked?.() ?? false) || !!hudEditor?.active();');
    expect(mm).toContain('if (held) startKeys.clear();');
  });
  it("START's own keydown asks the same takes(e) the editor asks", () => {
    const keys = src('startMenuKeys.ts');
    const down = keys.slice(keys.indexOf('private readonly down = '), keys.indexOf('take(): boolean'));
    expect(down).toContain('if (!this.takes(e)) return;');
  });
});
