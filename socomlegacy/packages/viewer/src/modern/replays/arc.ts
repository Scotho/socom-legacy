/** Arc is a presentation of the existing controls. No second clock, recorder or seek input. Browser adaptation. */
import { icon, type IconName } from '../icons';
import { roundSpans, type RoundSpan } from '../../replay/rounds';
import { KILL_CLIP_LEAD_SECONDS_ADAPTATION, KILL_CLIP_TAIL_SECONDS_ADAPTATION } from './clipHighlights';
import type { ReplayClips } from './clips';
import { cutClockText, spanAt, type TransportClient } from './transport';
import { MU_REPLAY_JUMP_SECONDS_ADAPTATION } from './transportStrings';
import './arc.css';

export interface Arc {
  render(): void; picking(): boolean; dismissPicker(): boolean; dismissTools(): void; trimAt(tick: number): boolean;
  /**
   * The viewer's layout, told when it changes (`./view` `applyLayout`). LATER 2968 (the owner, 2026-12-17, of the phone's
   * camera drop-up: "nah it can be hidden"): the phone's leaves the Stats switch out, so neither the pad's walk nor Tab
   * meets it; the kept choice stays in force, and the wide layout has it where BXR.R13 put it. OT.R332: `keepStats`, the
   * phone's has it too, for who had turned the panel off (`./view` `statsKept`) and could not get it back.
   */
  layout(phone: boolean, keepStats?: boolean): void;
  dispose(): void;
}

export function mountArc(wrap: HTMLElement, bar: HTMLElement, client: TransportClient, clips: ReplayClips): Arc {
  const doc = bar.ownerDocument;
  const time = bar.querySelector<HTMLElement>('[data-time]')!;
  const speed = bar.querySelector<HTMLElement>('.cx-replay-speed')!;
  const tools = doc.createElement('div');
  tools.className = 'cx-arc-tools';
  let disposed = false;
  const blocked = () => disposed || clips.busy || clips.pending || client.state !== 'open' || !!client.held?.();
  const button = (label: string, glyph: IconName | null, act: (e: MouseEvent) => void) => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'cx-replay-btn';
    b.title = label;
    b.setAttribute('aria-label', label);
    if (glyph) b.append(icon(glyph, { className: 'cx-replay__icon' }, doc));
    b.addEventListener('mousedown', e => e.preventDefault());
    b.addEventListener('click', e => { if (!blocked()) { act(e); render(); } });
    return b;
  };
  const left = doc.createElement('span'), right = doc.createElement('span');
  left.dataset['arcIn'] = '';
  right.dataset['arcOut'] = '';
  const duration = doc.createElement('span');
  duration.className = 'cx-arc-duration';
  const shift = (sign: number) => {
    const b = button(sign < 0 ? 'Move range back one second' : 'Move range forward one second', sign < 0 ? 'chevron-left' : 'chevron-right',
      () => clips.shiftRange(sign * (client.segment?.header.tickHz ?? 1)));
    b.dataset['arcMove'] = String(sign);
    return b;
  };
  const move = doc.createElement('div');
  move.className = 'cx-arc-move';
  move.setAttribute('role', 'group');
  move.setAttribute('aria-label', 'Selected range');
  const inTime = doc.createElement('strong'), outTime = doc.createElement('strong');
  left.append('In ', inTime);
  right.append('Out ', outTime);
  move.append(left, shift(-1), duration, shift(1), right);
  const ensureRange = (at: number) => {
    if (clips.range()) return;
    const hz = client.segment?.header.tickHz ?? 1, span = client.span();
    clips.selectRange({
      start: Math.max(span.start, at - hz * KILL_CLIP_LEAD_SECONDS_ADAPTATION),
      end: Math.min(span.end, at + hz * KILL_CLIP_TAIL_SECONDS_ADAPTATION),
    });
  };
  function toggleTrim(tick: number): void {
    closePicker();
    if (clips.trimming()) {
      if (clips.open) clips.setOpen(false);
      clips.startTrim(false);
    } else {
      ensureRange(tick);
      clips.startTrim(true);
    }
  }
  const edit = button('Edit range', 'scissors', () => toggleTrim(client.serverTick()));
  edit.dataset['arcEdit'] = '';
  const loop = button('Loop selection', 'repeat', e => {
    if (!e.ctrlKey && !e.metaKey && (e.shiftKey || e.altKey)) toggleTrim(client.serverTick());
    else { ensureRange(client.serverTick()); clips.setLoop(!clips.looping()); }
  });
  loop.dataset['arcLoop'] = '';
  speed.after(loop);
  // The camera and round buttons keep their original listeners, shortcuts and refusal handling.
  // Only their placement changes. The same elements move back if this presentation is detached.
  const jumps = new Map<HTMLButtonElement, SVGSVGElement>();
  for (const dir of ['back', 'forward']) {
    const b = bar.querySelector<HTMLButtonElement>(`[data-action="jump-${dir}"]`);
    const svg = b?.querySelector('svg');
    if (!b || !svg) continue;
    jumps.set(b, svg);
    b.dataset['jumpSeconds'] = String(MU_REPLAY_JUMP_SECONDS_ADAPTATION);
    svg.replaceWith(icon(dir === 'back' ? 'skip-back' : 'skip-ahead', {}, doc));
  }
  const moved = new Map<HTMLElement, Comment>();
  function place(el: HTMLElement, where: HTMLElement): void {
    const marker = doc.createComment('Arc control');
    el.replaceWith(marker);
    moved.set(el, marker);
    where.append(el);
  }
  let picker: { box: HTMLElement; owner: HTMLButtonElement } | null = null;
  function closePicker(): boolean {
    if (!picker) return false;
    const { box, owner } = picker;
    picker = null;
    if (box.contains(doc.activeElement)) owner.focus({ preventScroll: true });
    box.hidden = true;
    owner.setAttribute('aria-expanded', 'false');
    return true;
  }
  /** What an open picker gives the focus: the choice in force, else its first; never one it does not show. */
  const chosen = (box: HTMLElement): HTMLButtonElement | null =>
    box.querySelector<HTMLButtonElement>('[aria-pressed="true"]:not([hidden]), [aria-current="true"]') ?? box.querySelector<HTMLButtonElement>('button:not([hidden])');
  function choose(box: HTMLElement, owner: HTMLButtonElement): void {
    if (picker?.box === box) { closePicker(); return; }
    if (clips.open && !clips.setOpen(false)) return;
    closePicker();
    picker = { box, owner };
    box.hidden = false;
    owner.setAttribute('aria-expanded', 'true');
    chosen(box)?.focus({ preventScroll: true });
  }
  // Frame steps and the two recording ends belong to playback. Keep one set of listeners.
  for (const action of ['start', 'back', 'forward', 'end']) {
    const b = bar.querySelector<HTMLButtonElement>('[data-action="' + action + '"]');
    if (b) place(b, speed);
  }
  const share = wrap.querySelector<HTMLElement>('[data-share-box]');
  if (share) place(share, tools);
  const status = share?.querySelector<HTMLElement>('[data-share-status]');
  const clearShare = () => {
    if (!status?.firstChild) return;
    if (status.contains(doc.activeElement)) share?.querySelector<HTMLButtonElement>('[data-share]')?.focus({ preventScroll: true });
    status.replaceChildren();
  };
  const rate = speed.querySelector<HTMLElement>('[data-speed]')!;
  const speedText = doc.createElement('span');
  const adjust = button('Playback speed', null, () => choose(speed, adjust));
  adjust.dataset['arcSpeed'] = '';
  adjust.setAttribute('aria-expanded', 'false');
  adjust.append(speedText, icon('chevron-right', {}, doc));
  speed.before(adjust);
  speed.hidden = true;
  const strip = wrap.querySelector<HTMLElement>('.cx-replay__cameras');
  const camera = button('Choose camera', null, () => { if (strip) choose(strip, camera); });
  camera.dataset['arcCamera'] = '';
  camera.setAttribute('aria-expanded', 'false');
  camera.hidden = !strip;
  const cameraPicked = (e: Event) => {
    if ((e.target as Element).closest('[data-camera]')) { closePicker(); render(); }
  };
  const stats = bar.querySelector<HTMLButtonElement>('[data-stats-toggle]');
  const statsLabel = doc.createElement('span');
  if (strip) {
    // The saved spectator panel switch is independent of the match's SPECTATOR HUD setting. Not on a phone, bar who had it off (`layout`).
    if (stats) {
      statsLabel.textContent = stats.getAttribute('aria-label');
      stats.append(statsLabel);
      place(stats, strip);
    }
    place(strip, bar);
    strip.hidden = true;
    if (strip.id) camera.setAttribute('aria-controls', strip.id);
    strip.addEventListener('click', cameraPicked);
  }
  let cameraId = '';
  function syncCamera(): void {
    const active = strip?.querySelector<HTMLButtonElement>('[data-camera][aria-pressed="true"]') ??
      strip?.querySelector<HTMLButtonElement>('[data-camera]');
    if (!active || active.dataset['camera'] === cameraId) return;
    cameraId = active.dataset['camera']!;
    const label = active.querySelector('.cx-label')?.textContent ?? active.getAttribute('aria-label') ?? cameraId;
    camera.title = 'Camera · ' + label;
    camera.setAttribute('aria-label', camera.title);
    const word = doc.createElement('span');
    word.textContent = cameraId === 'pov' ? 'POV' : label;
    const glyph = icon('video', {}, doc);
    camera.replaceChildren(glyph, word, icon('chevron-right', {}, doc));
  }
  const rounds = doc.createElement('div');
  rounds.className = 'cx-arc-rounds';
  const choices = doc.createElement('div');
  choices.className = 'cx-arc-choices';
  choices.hidden = true;
  choices.setAttribute('role', 'group');
  choices.setAttribute('aria-label', 'Choose round');
  const round = button('Choose round', null, () => choose(choices, round));
  round.dataset['arcRound'] = '';
  round.setAttribute('aria-expanded', 'false');
  const prev = bar.querySelector<HTMLButtonElement>('[data-action="round-back"]')!;
  const next = bar.querySelector<HTMLButtonElement>('[data-action="round-forward"]')!;
  place(prev, rounds);
  rounds.append(round);
  place(next, rounds);
  const backIcon = prev.firstElementChild!, nextIcon = next.firstElementChild!;
  prev.replaceChildren(icon('chevron-left', {}, doc));
  next.replaceChildren(icon('chevron-right', {}, doc));
  let source: typeof client.segment = null, spans: RoundSpan[] = [], current: RoundSpan | null = null;
  function syncRounds(): void {
    if (source !== client.segment) {
      source = client.segment;
      spans = source ? roundSpans(source.records, client.span()) : [];
      const numbered = spans.filter(s => s.round !== null);
      rounds.hidden = !numbered.length;
      current = null;
      choices.replaceChildren(...numbered.map(s => {
        const b = button('Go to round ' + s.round, null, () => { closePicker(); client.seek(s.start); });
        b.dataset['arcGo'] = String(s.round);
        b.textContent = 'R' + s.round;
        return b;
      }));
    }
    const at = spanAt(spans, client.serverTick());
    if (current === at && round.hasChildNodes()) return;
    current = at;
    round.replaceChildren(at?.round == null ? icon('event-list', {}, doc) : 'R' + at.round);
    round.setAttribute('aria-label', at?.round == null ? 'Choose round' : 'Choose round, currently round ' + at.round);
    for (const b of choices.querySelectorAll<HTMLButtonElement>('[data-arc-go]')) {
      if (b.dataset['arcGo'] === String(at?.round)) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    }
  }
  const outside = (e: Event) => {
    const target = e.target as Node | null;
    if (!share?.contains(target)) clearShare();
    if (picker && !picker.box.contains(target) && !picker.owner.contains(target)) closePicker();
  };
  const walk = (e: FocusEvent) => {
    if (!share?.contains(e.target as Node)) clearShare();
    if (!picker) return;
    if (picker.box.contains(e.target as Node)) {
      // Pad focus suppresses automatic page scrolling. Keep the active row in a short picker visible.
      (e.target as HTMLElement).scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    } else if (e.target !== picker.owner) closePicker();
  };
  doc.addEventListener('pointerdown', outside, true);
  doc.addEventListener('focusin', walk);
  tools.append(camera, rounds, edit, move);
  bar.append(tools, choices);
  wrap.dataset['arc'] = '';
  const update = (el: HTMLElement, value: string) => { if (el.textContent !== value) el.textContent = value; };
  function render(): void {
    if (disposed) return;
    const disabled = blocked(), trimming = clips.trimming(), range = clips.range();
    if (disabled || clips.open) closePicker();
    syncCamera();
    syncRounds();
    if (speedText.textContent !== rate.textContent) {
      speedText.textContent = rate.textContent;
      adjust.setAttribute('aria-label', 'Playback speed · ' + rate.textContent);
    }
    wrap.toggleAttribute('data-arc-trim', trimming);
    wrap.toggleAttribute('data-arc-range', !!range);
    if (edit.getAttribute('aria-pressed') !== String(trimming)) {
      edit.setAttribute('aria-pressed', String(trimming));
      edit.title = trimming ? 'Finish trimming' : 'Edit range';
      edit.setAttribute('aria-label', edit.title);
      edit.replaceChildren(icon(trimming ? 'check' : 'scissors', { className: 'cx-replay__icon' }, doc));
    }
    if (loop.getAttribute('aria-pressed') !== String(clips.looping())) loop.setAttribute('aria-pressed', String(clips.looping()));
    const label = range ? 'Loop selection' : 'Loop around playhead';
    if (loop.getAttribute('aria-label') !== label) {
      loop.setAttribute('aria-label', label);
      loop.title = label + ' · Shift or Alt click to toggle trim';
    }
    for (const b of [edit, loop, round, camera, adjust]) if (b.disabled !== disabled) b.disabled = disabled;
    if (trimming && range) {
      const { start } = client.span(), hz = client.segment?.header.tickHz ?? 1;
      update(inTime, cutClockText(range.start - start, hz));
      update(outTime, cutClockText(range.end - start, hz));
      update(duration, ((range.end - range.start) / hz).toFixed(2) + 's');
    }
    // The original readout still carries recording time when the edit rail is magnified.
    if (time.title !== time.textContent) {
      time.title = time.textContent ?? '';
      time.toggleAttribute('data-long', time.title.length > 14);
    }
  }
  return {
    render,
    picking: () => picker !== null,
    dismissPicker: closePicker,
    dismissTools() { clearShare(); closePicker(); },
    trimAt(tick) {
      if (disposed) return false;
      if (!blocked()) { toggleTrim(tick); render(); }
      return true;
    },
    layout(phone, keepStats = false) {
      const hide = phone && !keepStats;
      if (!stats || !strip || stats.hidden === hide) return;
      const focused = doc.activeElement === stats;
      stats.hidden = hide;
      if (focused && hide) chosen(strip)?.focus({ preventScroll: true });
    },
    dispose() {
      disposed = true;
      if (stats) stats.hidden = false;
      for (const [b, svg] of jumps) {
        delete b.dataset['jumpSeconds'];
        b.querySelector('svg')?.replaceWith(svg);
      }
      closePicker();
      strip?.removeEventListener('click', cameraPicked);
      statsLabel.remove();
      if (strip) strip.hidden = false;
      prev.replaceChildren(backIcon);
      next.replaceChildren(nextIcon);
      for (const [el, marker] of moved) marker.replaceWith(el);
      doc.removeEventListener('pointerdown', outside, true);
      doc.removeEventListener('focusin', walk);
      speed.hidden = false;
      adjust.remove();
      tools.remove();
      choices.remove();
      loop.remove();
      for (const key of ['arc', 'arcTrim', 'arcRange']) delete wrap.dataset[key];
    },
  };
}
