import { vi } from 'vitest';
import { localStartMenuOptions, StartMenu } from '../../../src/startMenu';
import { replayStartScreen } from '../../../src/replay/startScreen';

/** `allowed`: the page's START gate (`StartMenuDeps.allowed`), open by default. */
export function makeScreen(allowed: () => boolean = () => true) {
  let editing = false;
  const settings = { open: vi.fn(() => { editing = true; }), isOpen: () => editing, interrupt: () => { editing = false; } };
  const hud = { setStartMenu: vi.fn(), setSpectatorHud: vi.fn() };
  const abort = vi.fn();
  const menu = new StartMenu({
    abort,
    options: localStartMenuOptions(), hud, settings, replay: true,
    seat: () => ({ multiplayer: true, spectator: true, comeFromLan: false }),
    allowed, sound: vi.fn(), title: () => 'Frostfire',
    caption: id => ({ 60512: 'RESUME', 60513: 'ABORT' } as Record<number, string>)[id] ?? null,
  });
  const screen = replayStartScreen(menu, settings);
  return { screen, menu, settings, hud, abort };
}
