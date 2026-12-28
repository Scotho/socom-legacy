import { padKey, type ControllerInput } from './controllerInput';
import { PAD_BUTTON, PAD_PRESS, type PadLike } from './gamepad';
import type { HudState } from './hudState';
import {
  PROFANITY_FILTER_KEY, PROFANITY_FILTER_VALUES, onProfanityFilterChange, profanityFilterOf, readProfanityFilter,
  type ProfanityFilterValue,
} from './profanityFilter';
import { CHAT_IN_CHOICES, chatFromOthers, onStreamerStated, streamerRowsInForce, type FromOthers } from './streamerMode';

/** Browser adaptation. Require a fresh press after connection or takeover, then use the study's repeat intervals. */
class Trigger {
  private held = true;
  private next = Infinity;
  cancelRepeat(): void { this.next = Infinity; }
  /** A new controller: as at connection, its button counts as held until it is seen up. */
  rearm(): void { this.held = true; this.next = Infinity; }

  step(button: PadLike['buttons'][number] | undefined, now: number, active: boolean): boolean {
    const down = !!button && (button.pressed || button.value >= PAD_PRESS);
    const fire = active && down && (!this.held || now >= this.next);
    if (!active || !down) this.next = Infinity;
    else if (fire) this.next = now + (this.held ? 105 : 380);
    this.held = down;
    return fire;
  }
}

/** The match's existing opener owns scroll input, including a team or remapped opener. No new key listener. */
export function bindHudHistory(
  canvas: HTMLCanvasElement, hud: Pick<HudState, 'history' | 'clearMessageHistory'>, input: ControllerInput,
  policy: { external(): boolean; connected(): boolean }, signal?: AbortSignal,
): void {
  if (signal?.aborted) return;
  const history = hud.history;
  let connected = policy.connected(), external = policy.external(), chat = chatFromOthers(), censor = readProfanityFilter();
  const check = (settings = true, stated: { filter?: ProfanityFilterValue; chat?: FromOthers } = {}): void => {
    // Never poll browser storage on the frame clock. Re-read on posts, opener changes and settings notifications.
    const online = policy.connected(), allowed = policy.external(), choice = stated.chat ?? chatFromOthers();
    const filter = stated.filter ?? (settings ? readProfanityFilter() : censor);
    // A dropped connection ends the recall and the composer; the live window's posts fade on their own clocks.
    if (connected && !online) hud.clearMessageHistory(true, false);
    else if ((external && !allowed) || CHAT_IN_CHOICES.indexOf(choice) > CHAT_IN_CHOICES.indexOf(chat)
      || PROFANITY_FILTER_VALUES.indexOf(filter) > PROFANITY_FILTER_VALUES.indexOf(censor)) {
      // Already delivered rows in the ordinary live window keep their original clocks (SVC-19).
      hud.clearMessageHistory();
    }
    connected = online; external = allowed; chat = choice; censor = filter;
  };
  history.checkPrivacy = check;
  // Streamer mode tells the choice each change states (`onStreamerStated`): another tab's by its event's own value.
  const stopStreamer = onStreamerStated((s) => check(true, { chat: streamerRowsInForce(s).chatIn }));
  const stopFilter = onProfanityFilterChange(check);
  const win = canvas.ownerDocument?.defaultView;
  // C108-2: another tab's change is judged by the event's own value (a cleared storage, the default), never a re-read:
  // a tightening then a restore before this tab handles either would otherwise read the restored value at both. A
  // synthetic key-only event (no storage area: the settings import's `announceWritten`) carries no value: storage is read.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== PROFANITY_FILTER_KEY && e.key !== null) return;
    check(true, e.storageArea ? { filter: profanityFilterOf(e.newValue) } : {});
  };
  win?.addEventListener('storage', onStorage);

  // Capture before the camera and inventory listeners, and only on this canvas. A trackpad's deltas accumulate.
  let travel = 0, wheelSession = 0;
  const wheel = (e: WheelEvent): void => {
    if (!history.open || e.ctrlKey || !e.deltaY) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (wheelSession !== history.session || Math.sign(travel) !== Math.sign(e.deltaY)) travel = 0;
    wheelSession = history.session;
    travel += e.deltaY * (e.deltaMode === 1 ? 30 : e.deltaMode === 2 ? 500 : 1);
    if (Math.abs(travel) >= 45) {
      history.scroll(-Math.sign(travel) * Math.min(8, Math.max(1, Math.round(Math.abs(travel) / 100))));
      travel = 0;
    }
  };
  canvas.addEventListener('wheel', wheel, { capture: true, passive: false, signal });

  const left = new Trigger(), right = new Trigger();
  let padSession = 0, padId = '';
  input.historyTriggers = (pad, moved) => {
    // A replacement controller needs a fresh press, even one swapped in where these triggers were not given the swap's
    // frame (`moved`): while the editor held the pad, the window was unfocused, or an overlay's sample was neutral.
    const id = padKey(pad);
    if (id !== padId) { left.rearm(); right.rearm(); padId = id; }
    if (padSession !== history.session) {
      left.cancelRepeat(); right.cancelRepeat();
      padSession = history.session;
    }
    const active = history.open && !moved;
    const now = active ? (input.pressClock?.() ?? performance.now()) : 0;
    const older = left.step(pad.buttons[PAD_BUTTON.L2], now, active);
    const newer = right.step(pad.buttons[PAD_BUTTON.R2], now, active);
    if (older !== newer) history.scroll(older ? 1 : -1);
    return history.open;
  };
  signal?.addEventListener('abort', () => {
    win?.removeEventListener('storage', onStorage);
    stopStreamer(); stopFilter();
    history.checkPrivacy = undefined;
    input.historyTriggers = undefined;
    hud.clearMessageHistory(true);
  }, { once: true });
}
