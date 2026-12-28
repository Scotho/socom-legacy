/**
 * REPLAY-CLIPS: browser editing bounds on the existing playhead rail; no game behaviour changes.
 *
 * The clip line's marks (`./clips`): a range with one mark alone (the other not a number) draws that mark's line and
 * nothing to drag (`data-clip-single`); both marks draw the stretch and its two handles. While the stretch records
 * (`render`'s `recorded`, 0 to 1) it is drawn as recording (`data-recording`) and filled that far (`data-clip-done`).
 */
import type { ClipRange } from './clipHighlights';

type Edge = 'start' | 'end';
export interface ClipTimelineOptions {
  span(): ClipRange; range(): ClipRange; hz(): number; disabled(): boolean;
  /** The visible ticks when magnified. Editing limits and accessible times still use the recording's span. */
  window?(): ClipRange | null;
  change(range: ClipRange): void; preview(tick: number): void;
}
export interface ClipTimeline {
  /** `recorded`: how far the stretch has recorded, 0 to 1, while it records; null or absent, it does not. */
  render(open: boolean, recorded?: number | null): void;
  cancelDrag(): void;
  dispose(): void;
}

export function mountClipTimeline(rail: HTMLElement, o: ClipTimelineOptions): ClipTimeline {
  const doc = rail.ownerDocument, win = doc.defaultView;
  const layer = doc.createElement('div'); layer.className = 'cx-clip-range'; layer.dataset['clipRange'] = ''; layer.hidden = true;
  const selection = doc.createElement('div'); selection.className = 'cx-clip-range__selection'; selection.dataset['clipSelection'] = ''; selection.setAttribute('aria-hidden', 'true'); layer.append(selection);
  const done = doc.createElement('div'); done.className = 'cx-clip-range__done'; done.dataset['clipDone'] = ''; done.hidden = true; selection.append(done);
  let open = false, disposed = false, drag: { edge: Edge; pointer: number; x: number; tick: number; ticksPerPixel: number } | null = null, pending: number | null = null, frame = 0;
  const handles = {} as Record<Edge, HTMLButtonElement>, bounds = {} as Record<Edge, HTMLSpanElement>;
  const valid = (): boolean => { const r = o.range(), s = o.span(); return Number.isFinite(r.start) && Number.isFinite(r.end) && r.start >= s.start && r.end <= s.end && r.end > r.start; };
  const enabled = (): boolean => !disposed && open && !o.disabled() && valid();
  const flush = (): void => { frame = 0; const tick = pending; pending = null; if (tick !== null && enabled()) o.preview(tick); };
  const queue = (tick: number): void => {
    pending = tick;
    if (!frame) { if (win?.requestAnimationFrame) frame = win.requestAnimationFrame(flush); else flush(); }
  };
  function stop(): void {
    const previous = drag; drag = null; pending = null;
    if (frame) win?.cancelAnimationFrame(frame); frame = 0;
    doc.removeEventListener('pointermove', move, true); doc.removeEventListener('pointerup', up, true); doc.removeEventListener('pointercancel', cancel, true);
    if (previous) { try { handles[previous.edge].releasePointerCapture?.(previous.pointer); } catch { /* already released */ } }
  }
  function change(edge: Edge, tick: number, immediate: boolean): void {
    if (!enabled()) { stop(); return; }
    const r = { ...o.range() }, s = o.span();
    // A click never rounds an exact marked tick or expands a valid sub-frame selection.
    if (tick === r[edge]) { if (immediate) { pending = null; o.preview(tick); } return; }
    // Adaptation: one-tick separation for visual editing. Preserve a shorter exact mark until
    // its owner expands it; either handle moves independently and never changes the opposite bound.
    const gap = Math.min(1, r.end - r.start);
    const low = edge === 'start' ? s.start : r.start + gap;
    const high = edge === 'start' ? r.end - gap : s.end;
    const at = Math.max(low, Math.min(high, tick));
    o.change({ ...r, [edge]: at }); render(open);
    if (immediate) { pending = null; o.preview(at); } else queue(at);
  }
  // Preserve where inside a handle it was grabbed, especially its inset hit target at either rail edge.
  const tickAt = (x: number): number => drag ? drag.tick + Math.round((x - drag.x) * drag.ticksPerPixel) : 0;
  function move(e: PointerEvent): void {
    if (!drag || e.pointerId !== drag.pointer) return;
    e.preventDefault(); e.stopPropagation(); change(drag.edge, tickAt(e.clientX), false);
  }
  function up(e: PointerEvent): void {
    if (!drag || e.pointerId !== drag.pointer) return;
    e.preventDefault(); e.stopPropagation(); const edge = drag.edge, tick = tickAt(e.clientX); stop(); change(edge, tick, true);
  }
  function cancel(e: PointerEvent): void { if (drag?.pointer === e.pointerId) { e.stopPropagation(); stop(); } }
  const lost = (): void => stop();
  const visibility = (): void => { if (doc.hidden) stop(); };
  for (const edge of ['start', 'end'] as const) {
    const bound = doc.createElement('span'); bound.className = 'cx-clip-range__bound'; bound.dataset['clipBound'] = edge; bound.setAttribute('aria-hidden', 'true'); bounds[edge] = bound;
    const button = doc.createElement('button'); button.type = 'button'; button.className = 'cx-clip-range__handle'; button.dataset['clipHandle'] = edge;
    button.textContent = edge === 'start' ? 'Start' : 'End'; button.setAttribute('role', 'slider'); button.setAttribute('aria-label', `Clip ${edge}`); button.setAttribute('aria-orientation', 'horizontal');
    button.title = `Drag clip ${edge}. Arrow keys: one frame; Shift + arrow: one second; Home / End: limit.`;
    handles[edge] = button; layer.append(bound, button);
    const begin = (e: PointerEvent): void => {
      e.stopPropagation();
      if (!enabled() || e.button !== 0 || e.isPrimary === false || drag) return;
      e.preventDefault(); button.focus({ preventScroll: true });
      const width = rail.getBoundingClientRect().width, span = o.window?.() ?? o.span();
      drag = { edge, pointer: e.pointerId, x: e.clientX, tick: o.range()[edge], ticksPerPixel: width > 0 ? (span.end - span.start) / width : 0 };
      try { button.setPointerCapture?.(e.pointerId); } catch { /* document listeners keep a drag usable without capture */ }
      doc.addEventListener('pointermove', move, true); doc.addEventListener('pointerup', up, true); doc.addEventListener('pointercancel', cancel, true);
      o.preview(o.range()[edge]);
    };
    button.addEventListener('pointerdown', begin); bound.addEventListener('pointerdown', begin);
    button.addEventListener('lostpointercapture', lost);
    // A press on a trim handle must never also begin the underlying playhead's drag or key action.
    for (const target of [button, bound]) for (const type of ['pointermove', 'pointerup', 'pointercancel', 'mousedown', 'click']) target.addEventListener(type, e => { e.stopPropagation(); });
    button.addEventListener('keydown', e => {
      if (e.key === 'Tab' || e.key === 'Escape') return;
      e.stopPropagation();
      const step = e.shiftKey ? o.hz() : 1, r = o.range(), s = o.span();
      const target = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? r[edge] - step
        : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? r[edge] + step
        : e.key === 'PageDown' ? r[edge] - 10 * o.hz() : e.key === 'PageUp' ? r[edge] + 10 * o.hz()
        : e.key === 'Home' ? s.start : e.key === 'End' ? s.end : null;
      if (target !== null || e.key === ' ' || e.key === 'Enter') e.preventDefault();
      if (target !== null && !e.ctrlKey && !e.altKey && !e.metaKey) { stop(); change(edge, target, true); }
    });
    button.addEventListener('keyup', e => { if (e.key !== 'Tab' && e.key !== 'Escape') e.stopPropagation(); });
  }
  rail.append(layer); win?.addEventListener('blur', lost); doc.addEventListener('visibilitychange', visibility);
  function render(show: boolean, recorded: number | null = null): void {
    if (disposed) return;
    open = show; layer.hidden = !show && !valid();
    layer.toggleAttribute('data-recording', show && recorded !== null);
    done.hidden = recorded === null; if (recorded !== null) done.style.width = `${Math.max(0, Math.min(1, recorded)) * 100}%`;
    const active = enabled(); if (!active) stop();
    const r = o.range(), s = o.span(), view = o.window?.() ?? s, width = view.end - view.start, validRange = valid(), gap = validRange ? Math.min(1, r.end - r.start) : 0;
    const fraction = (tick: number): number => Number.isFinite(tick) && width > 0 ? Math.max(0, Math.min(100, (tick - view.start) / width * 100)) : 0;
    layer.toggleAttribute('data-clip-single', !validRange);
    // The midpoint splits the two touch targets even if a one-tick span paints as one pixel.
    if (validRange) layer.style.setProperty('--clip-mid', `${fraction((r.start + r.end) / 2)}%`);
    // the band makes room for the handles only while there is a stretch to trim: no empty rows around it before then
    rail.toggleAttribute('data-clip-editing', show && validRange);
    selection.hidden = !valid(); selection.style.left = `${fraction(r.start)}%`; selection.style.width = `${Math.max(0, fraction(r.end) - fraction(r.start))}%`;
    for (const edge of ['start', 'end'] as const) {
      const button = handles[edge], pct = fraction(r[edge]);
      // The line keeps the exact tick; CSS insets edge dots, and the 44px label target stays inside the rail.
      bounds[edge].style.setProperty('--clip-at', `${pct}%`);
      button.style.setProperty('--clip-at', `${pct}%`);
      button.disabled = !active;
      // one mark alone: its line where it stands, nothing to drag yet
      bounds[edge].hidden = !show || (!validRange && !(Number.isFinite(r[edge]) && r[edge] >= s.start && r[edge] <= s.end));
      button.hidden = !show || !validRange;
      button.setAttribute('aria-valuemin', String(!validRange || edge === 'start' ? s.start : r.start + gap));
      button.setAttribute('aria-valuemax', String(!validRange || edge === 'end' ? s.end : r.end - gap));
      button.setAttribute('aria-valuenow', String(validRange ? r[edge] : Number.isFinite(r[edge]) ? Math.max(s.start, Math.min(s.end, r[edge])) : s.start));
      button.setAttribute('aria-valuetext', validRange ? `${((r[edge] - s.start) / o.hz()).toFixed(2)} seconds into the recording` : 'Enter valid start and end times');
    }
  }
  return { render, cancelDrag: stop, dispose: () => { stop(); disposed = true; win?.removeEventListener('blur', lost); doc.removeEventListener('visibilitychange', visibility); rail.removeAttribute('data-clip-editing'); layer.remove(); } };
}
