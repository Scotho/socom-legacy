import type { Settings } from '@s2u/card';
import { pageSettings } from './pageStore';

/** Browser adaptation. The launcher and in-match editor share one versioned preference, independent of game saves. */
export const HUD_PREFERENCES_KEY = 's2u.viewer.hudLayout.v1';
export const HUD_GROUPS = [
  'ammo', 'compass', 'health', 'timer', 'score', 'voice', 'stance', 'prompt', 'progress', 'timerBar',
  'zoom', 'scopeRange', 'pickup', 'feed', 'composer', 'stats', 'help',
] as const;
export type HudGroup = (typeof HUD_GROUPS)[number];

/** Coordinates are fractions of the available travel. An absent pair leaves the original anchor in charge. */
export interface HudPreferences {
  version: 1;
  enabled: boolean;
  percent: number;
  /** Omitted on existing layouts and whenever the default is on. Independent of custom scale. */
  smoothing?: boolean;
  groups: Partial<Record<HudGroup, { s: number; x?: number; y?: number }>>;
}

/** The HUD layout study's global slider, 50–200% in five-point steps. */
export const HUD_SCALE_PERCENTS = Array.from({ length: 31 }, (_, i) => 50 + i * 5);
export const globalPercent = (prefs: HudPreferences): number => prefs.enabled ? prefs.percent : 100;
export const hudSmoothing = (prefs: HudPreferences): boolean => prefs.smoothing !== false;
export const defaultHudPreferences = (): HudPreferences => ({ version: 1, enabled: false, percent: 100, groups: {} });

/** Keep every scale, including a disabled custom percentage. Remove identity overrides completely. */
export function resetHudPositions(prefs: HudPreferences, group?: HudGroup): HudPreferences {
  const groups = { ...prefs.groups };
  for (const id of group ? [group] : HUD_GROUPS) {
    const p = groups[id];
    if (p && p.s !== 1) groups[id] = { s: p.s };
    else delete groups[id];
  }
  return { ...prefs, groups };
}

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const fraction = (v: unknown): v is number => typeof v === 'number' && v >= 0 && v <= 1;

/** Only known settings survive. A malformed setting must never replace a player's layout on import. */
function validated(v: unknown): HudPreferences | null {
  if (!record(v) || v.version !== 1 || typeof v.enabled !== 'boolean' || !record(v.groups)
    || (v.smoothing !== undefined && typeof v.smoothing !== 'boolean')
    || typeof v.percent !== 'number' || !HUD_SCALE_PERCENTS.includes(v.percent)) return null;
  const groups: HudPreferences['groups'] = {};
  for (const id of HUD_GROUPS) {
    const p = v.groups[id];
    if (p === undefined) continue;
    if (!record(p) || typeof p.s !== 'number' || !Number.isFinite(p.s) || p.s < 0.5 || p.s > 2) return null;
    if (p.x === undefined && p.y === undefined) {
      if (p.s !== 1) groups[id] = { s: p.s };
    } else if (fraction(p.x) && fraction(p.y)) groups[id] = { s: p.s, x: p.x, y: p.y };
    else return null;
  }
  return { version: 1, enabled: v.enabled, percent: v.percent, groups, ...(v.smoothing === false ? { smoothing: false } : {}) };
}

export function parseHudPreferences(raw: string): HudPreferences | null {
  try { return validated(JSON.parse(raw)); } catch { return null; }
}

type Store = Pick<Settings, 'get' | 'set'>;
const visit = new WeakMap<Store, string>();
const listeners = new Set<(prefs: HudPreferences) => void>();

export function readHudPreferences(settings: Store = pageSettings): HudPreferences {
  const raw = visit.get(settings) ?? settings.get(HUD_PREFERENCES_KEY);
  return (raw && parseHudPreferences(raw)) || defaultHudPreferences();
}

/** A failed write still applies for this visit. False tells the editor it cannot promise a saved layout. */
export function writeHudPreferences(prefs: HudPreferences, settings: Store = pageSettings): boolean {
  const valid = validated(prefs);
  if (!valid) return false;
  const raw = JSON.stringify(valid);
  const kept = settings.set(HUD_PREFERENCES_KEY, raw).ok;
  if (kept) visit.delete(settings);
  else visit.set(settings, raw);
  if (settings === pageSettings) for (const fn of listeners) fn(valid);
  return kept;
}

/** Font owners can mount without a layout editor. A scale or position edit never rebuilds their materials. */
export function observeHudSmoothing(apply: (enabled: boolean) => void): () => void {
  let current = hudSmoothing(readHudPreferences());
  apply(current);
  return observeHudPreferences(prefs => {
    const next = hudSmoothing(prefs);
    if (current === next) return;
    current = next;
    apply(current);
  });
}

/** Writes in this tab, another tab, or Import settings (announceWritten). The match releases its subscription on exit. */
export function observeHudPreferences(fn: (prefs: HudPreferences) => void): () => void {
  listeners.add(fn);
  const win = globalThis.window;
  const changed = (e: StorageEvent): void => {
    if (e.key !== null && e.key !== HUD_PREFERENCES_KEY) return;
    visit.delete(pageSettings);
    fn(readHudPreferences());
  };
  win?.addEventListener('storage', changed);
  return () => { listeners.delete(fn); win?.removeEventListener('storage', changed); };
}
