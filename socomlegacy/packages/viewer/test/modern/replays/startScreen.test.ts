// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { localStartMenuOptions, StartMenu, START_MENU_BAR, START_MENU_TYPE } from '../../../src/startMenu';
import { makeScreen } from './startFixture';
import { mountReplayMenu } from '../../../src/modern/replays/replayMenu';

describe('Replay START uses the match screen', () => {
  it('uses the actual spectator rows, HUD and selection bar, including while paused at the beginning', () => {
    const { screen, menu, hud } = makeScreen();
    expect(screen.open()).toBe(true);
    expect(menu.isOpen()).toBe(true);
    expect(hud.setStartMenu).toHaveBeenCalledWith(true);
    const rows = screen.targets();
    expect(rows.map(row => row.label)).toEqual(menu.labels());
    expect(rows.slice(0, 3).map(row => row.label)).toEqual(['RESUME', 'SETTINGS', 'ABORT']);
    const i = menu.state().placed.indexOf(START_MENU_TYPE.spectatorHud);
    expect(rows[i]?.top).toBe(START_MENU_BAR.rowY(i) + START_MENU_BAR.offset);
    screen.focus(i);
    screen.accept();
    expect(hud.setSpectatorHud).toHaveBeenCalledWith(false);
    expect(menu.state().cursor).toBe(START_MENU_TYPE.spectatorHud);
    screen.back();
    expect(menu.isOpen()).toBe(false);
    expect(menu.draw({ width: 640, height: 448 }, { white: { width: 1, height: 1 } }).quads).toEqual([]);
    expect(hud.setStartMenu).toHaveBeenLastCalledWith(false);
  });
  it('keeps the actual settings editor isolated from the replay controls and drops queued keys on teardown', () => {
    const { screen, settings } = makeScreen();
    screen.open();
    screen.focus(1);
    screen.accept();
    expect(settings.open).toHaveBeenCalledOnce();
    expect(screen.mode()).toBe('settings');
    screen.key('Right');
    expect(screen.settingsInput(new Set())).toEqual(new Set());
    expect(screen.settingsInput(new Set())).toEqual(new Set(['Right']));
    expect(screen.settingsInput(new Set())).toEqual(new Set());
    screen.back();
    expect(screen.settingsInput(new Set())).toEqual(new Set(['Triangle']));
    screen.close();
    expect(settings.isOpen()).toBe(false);
    expect(screen.mode()).toBe('closed');
  });
  it('C98-5: asks the page\'s START gate at each Accept and Back, as the live pad does at each press (`openTick`)', () => {
    let allowed = true;
    const { screen, menu, hud } = makeScreen(() => allowed);
    expect(screen.open()).toBe(true);
    const i = menu.state().placed.indexOf(START_MENU_TYPE.spectatorHud);
    screen.focus(i);
    allowed = false;   // a world reload, or another screen, takes the pad while START is open
    screen.accept();
    expect(hud.setSpectatorHud).not.toHaveBeenCalled();
    screen.back();
    expect(menu.isOpen()).toBe(true);
    allowed = true;    // the pad handed back: the same row acts
    screen.accept();
    expect(hud.setSpectatorHud).toHaveBeenCalledExactlyOnceWith(false);
  });
  it('keeps replay commands out of a live match and leaves its normal START gate intact', () => {
    const menu = new StartMenu({
      options: localStartMenuOptions(), seat: () => ({ multiplayer: true, spectator: false, comeFromLan: false }),
      allowed: () => true, sound: vi.fn(), title: () => '', caption: () => null,
    });
    menu.replayAction('open');
    expect(menu.isOpen()).toBe(false);
  });
  it('does not begin a settings gesture when capture is refused and accepts the next pointer', () => {
    const { screen } = makeScreen();
    const pointer = vi.spyOn(screen, 'pointer').mockImplementation(() => {});
    const walk = mountReplayMenu(document, { screen: () => screen, root: () => null, focus: el => el.focus(), closed: vi.fn(), leave: vi.fn() });
    document.body.append(walk.el);
    try {
      walk.open();
      walk.el.querySelectorAll('button')[1]!.click();
      expect(walk.settingsOpen()).toBe(true);
      walk.el.getBoundingClientRect = () => new DOMRect(20, 10, 400, 200);
      walk.el.setPointerCapture = vi.fn().mockImplementationOnce(() => { throw new DOMException('gone', 'NotFoundError'); });
      const press = (pointerId: number) => new PointerEvent('pointerdown', { pointerId, clientX: 220, clientY: 60, cancelable: true });
      const gone = press(7);
      const errors: string[] = [];
      const failed = (e: ErrorEvent) => { e.preventDefault(); errors.push(e.message); };
      window.addEventListener('error', failed);
      try { walk.el.dispatchEvent(gone); } finally { window.removeEventListener('error', failed); }
      expect(errors).toEqual([]);
      expect(gone.defaultPrevented).toBe(true);
      expect(pointer).not.toHaveBeenCalled();
      const next = press(8);
      walk.el.dispatchEvent(next);
      expect(pointer).toHaveBeenCalledExactlyOnceWith(next, 0.5, 0.25);
    } finally { walk.close(false); walk.el.remove(); }
  });

  it('mirrors the native confirmation and leaves the viewer only after YES', () => {
    const { screen, menu, abort } = makeScreen();
    const closed = vi.fn(), leave = vi.fn();
    const walk = mountReplayMenu(document, { screen: () => screen, root: () => null, focus: el => el.focus(), closed, leave });
    document.body.append(walk.el);
    const hit = (name: string) => [...walk.el.querySelectorAll('button')].find(b => b.textContent === name)!.click();
    try {
      expect(walk.open()).toBe(true);
      expect(walk.el.querySelector('.cx-replay-menu__title')).toBeNull();
      hit('ABORT');
      expect(menu.state().confirm?.yes).toBe(false);
      expect(document.activeElement?.textContent).toBe('NO');
      hit('NO');
      expect(leave).not.toHaveBeenCalled();
      hit('ABORT');
      hit('YES');
      expect(closed).toHaveBeenCalledWith(false);
      expect(leave).toHaveBeenCalledOnce();
      expect(abort).not.toHaveBeenCalled();
    } finally { walk.close(false); walk.el.remove(); }
  });
});
