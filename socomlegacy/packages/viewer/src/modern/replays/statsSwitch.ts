import type { HudSpectatorView } from '../../hudLayout';
import { pageSettings } from '../../pageStore';
import { icon } from '../icons';
import type { CameraChoiceStore } from './cameraChoice';

/**
 * REPLAY-STATS (asked 2026-12-09: "its got the kill count and deaths stuff on the screen... maybe have option to turn that
 * on or off", and again 2026-12-12: "the ability to hide the stats"; a browser adaptation, product track, OT.R53: SOCOM II
 * plays no recording back, so it has no viewer to choose what is drawn over one). The game page's spectator panel over the
 * replay's world -- the watched player's kills, deaths, headshots and score, and the name bar over them (`../../hudLayout`,
 * the original's `CSpectatorInfo`) -- drawn or not:
 *
 * - **The button** (`button`, `data-stats-toggle`, for the transport's row, `./transport` `TransportOptions.tools`): Stats,
 *   pressed while the panel shows (`aria-pressed`); its title says which. The choice is kept in this browser
 *   (`REPLAY_STATS_KEY` through the page's guarded settings, as the camera's is: `./cameraChoice`); nothing kept, a
 *   storage that throws, or a value that is not `off` reads as shown -- the replay as it was drawn before this button.
 * - **Hidden**: the stage is told (`apply`, `./stage` `ReplayStageHandle.setStats`), the framed page reads it each frame
 *   (`./worldHost` `ReplayWorldHost.stats`, `../../main.ts`) and its spectator view says "no panel" (`replayStatsView`,
 *   `HudSpectatorView.panel`), so the HUD draws neither the stats nor their name bar. The rest of the page's HUD stays:
 *   the followed player's name and health bar at the lower right, the round's timer, the help lines. The viewer's own
 *   overlay (`./hud`: the kill feed, the score, ROUND TIME, the camera's badge) is not this button's. A clip records what
 *   the page draws (`./clipExport`), so a clip taken with the stats hidden has no panel in it.
 * - **Only in the replay viewer**: `panel` is set nowhere else, so a match draws the panel as the original does.
 */
export const REPLAY_STATS_ADAPTATION = 'the replay viewer\'s switch for the game page\'s spectator panel (the watched player\'s kills, deaths, headshots and score) over the replay, kept in this browser' as const;

/** The one key the choice is kept under (listed in `../../pageStore` `PAGE_SETTING_KEYS`). */
export const REPLAY_STATS_KEY = 's2u.replay.stats.v1';

/** The words the button says. The viewer's own, no original. */
export const STATS_WORDS = Object.freeze({
  label: 'Stats',
  shown: 'Stats: shown (kills, deaths, score)',
  hidden: 'Stats: hidden',
});

/** The kept choice: shown unless `off` is kept (nothing kept, a storage that throws, any other value). */
export function readStatsShown(store: CameraChoiceStore = pageSettings): boolean {
  try {
    return store.get(REPLAY_STATS_KEY) !== 'off';
  } catch {
    return true;
  }
}

/** Keeps the choice; a failing write is dropped (the settings report their own), and the choice lasts this watch. */
export function keepStatsShown(shown: boolean, store: CameraChoiceStore = pageSettings): void {
  try {
    store.set(REPLAY_STATS_KEY, shown ? 'on' : 'off');
  } catch {
    // as `keepCameraChoice`
  }
}

/**
 * The page's spectator view (`../../hudLayout` `spectatorHudView`) as a replay draws it: the page's own while the stats
 * show; hidden, no spectator panel at the lower left -- its stats or its name bar (`HudSpectatorView.panel`). Null stays
 * null: the HUD's own rule for no view is untouched. Pure; the page's view is never changed.
 */
export function replayStatsView(view: HudSpectatorView | null, shown: boolean): HudSpectatorView | null {
  if (!view || shown) return view;
  return { ...view, stats: null, panel: false };
}

export interface StatsSwitchOptions {
  /** Tells the stage whether the page draws its spectator panel; called at the mount and at each change. */
  apply(shown: boolean): void;
  /** Where the choice is kept; absent, the page's settings. */
  store?: CameraChoiceStore;
}

export interface StatsSwitch {
  /** The button, for the transport's row. */
  readonly button: HTMLButtonElement;
  /** The choice as it stands. */
  shown(): boolean;
  /** Takes the button away; nothing more is told. */
  dispose(): void;
}

/** The Stats button in `doc` (the module's doc); the caller places it. */
export function mountStatsSwitch(doc: Document, o: StatsSwitchOptions): StatsSwitch {
  const store = o.store ?? pageSettings;
  let shown = readStatsShown(store);
  let disposed = false;

  const button = doc.createElement('button');
  button.className = 'cx-replay-btn cx-replay-tool';
  button.type = 'button';
  button.dataset['statsToggle'] = '';
  button.setAttribute('aria-label', STATS_WORDS.label);
  button.append(icon('stats', { className: 'cx-replay__icon' }, doc));
  button.addEventListener('mousedown', (e) => { e.preventDefault(); });   // as the transport's: a mouse press takes no focus

  const draw = (): void => {
    button.setAttribute('aria-pressed', String(shown));
    button.title = shown ? STATS_WORDS.shown : STATS_WORDS.hidden;
    o.apply(shown);
  };
  button.addEventListener('click', () => {
    if (disposed) return;
    shown = !shown;
    keepStatsShown(shown, store);
    draw();
  });

  draw();
  return {
    button,
    shown: () => shown,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      button.remove();
    },
  };
}
