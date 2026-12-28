import { bindHooks, FEATURE_DEFAULT_BINDS, featureKeys, keyMatches, storedFeatureBinds, type KeyTrigger } from './padExtras';
import { roundLineTakes } from './roundLineKeys';
import { devKeysHeld } from './devKeyHolds';

/** BXR-2 browser adaptation. A focused seek range is a replay control, not a text field. */
export function pageShortcut(e: KeyboardEvent, replay = false): boolean {
  const t = e.target as HTMLElement | null;
  return !e.defaultPrevented && !e.isComposing && !bindHooks.listening && !t?.isContentEditable
    && !t?.closest?.(replay ? 'input:not([type="range"]), textarea, select, [contenteditable="true"]' : 'input, textarea, select, [contenteditable="true"]');
}

export function startMenuKey(e: KeyboardEvent, binds = storedFeatureBinds()): boolean {
  const key = !e.code && e.key === 'Escape'
    ? { code: 'Escape', ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, metaKey: e.metaKey }
    : e;
  return featureKeys(binds, 'startMenu').some(t => keyMatches(t, key));
}

/** Clearing Show scoreboard restores Tab in replays only. */
export function replayBoardKeys(binds = storedFeatureBinds()): readonly KeyTrigger[] {
  const keys = featureKeys(binds, 'scoreboard');
  return keys.length ? keys : featureKeys(FEATURE_DEFAULT_BINDS, 'scoreboard');
}

/**
 * The match's keyboard START goes only to StartMenu.pad. Keep a short tap until the next frame, even if
 * its keyup came first. Recheck ownership then. The existing menu reads edges and handles button releases.
 */
export class StartMenuKeys {
  private pending = false;
  // A spectator shortcut can act on release before START reaches the next frame.
  private readonly claimed = new Set<string>();
  private target: EventTarget | null = null;
  constructor(
    private readonly enabled: () => boolean,
    private readonly voteTakesEscape: () => boolean = () => false,
    private readonly doc: Document = globalThis.document,
  ) {}

  bind(target: EventTarget): void {
    this.unbind();
    this.target = target;
    target.addEventListener('keydown', this.down as EventListener, true);
    target.addEventListener('keyup', this.up as EventListener, true);
    target.addEventListener('blur', this.reset);
  }

  unbind(): void {
    this.target?.removeEventListener('keydown', this.down as EventListener, true);
    this.target?.removeEventListener('keyup', this.up as EventListener, true);
    this.target?.removeEventListener('blur', this.reset);
    this.target = null;
    this.reset();
  }

  // A frame can take or cancel START while its physical key is still down.
  readonly clear = (): void => { this.pending = false; };
  private readonly reset = (): void => { this.clear(); this.claimed.clear(); };
  private readonly up = (e: KeyboardEvent): void => {
    if (this.claimed.delete(e.code || e.key)) this.consume(e);
  };
  private consume(e: KeyboardEvent): void {
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  /** Let another input owner check a fresh shortcut without queuing a press. */
  takes(e: KeyboardEvent): boolean {
    if (!this.target || e.repeat || !pageShortcut(e) || !this.enabled() || devKeysHeld() || roundLineTakes(e) || !startMenuKey(e)) return false;
    // Window capture can precede even a toast registered mid-match. Let its own listener take
    // Escape first, or the existing vote, camera and Controls handlers on the bubble phase.
    if ((e.code === 'Escape' || e.key === 'Escape') && (this.doc.pointerLockElement
      || this.doc.querySelector('[data-operator-say], #controls:not([hidden])') || this.voteTakesEscape())) return false;
    return true;
  }
  private readonly down = (e: KeyboardEvent): void => {
    const code = e.code || e.key;
    if (e.repeat) {
      if (this.claimed.has(code)) this.consume(e);
      return;
    }
    this.claimed.delete(code);
    if (!this.takes(e)) return;
    this.claimed.add(code);
    this.consume(e);
    this.pending = true;
  };

  take(): boolean {
    const pressed = this.pending;
    this.clear();
    return pressed && !bindHooks.listening && !devKeysHeld() && this.enabled();
  }
}
