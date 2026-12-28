import { onGraphicsEvent } from './graphicsLost';
import { setLinkWatcher } from './linkLog';
import { pageIndexedDb, pageSettingsFor } from './pageStore';
import { pageVersion } from './console/pageVersion';
import { viewerRevision } from './revision';
import { pageSoftwareProbeIfKnown } from './softwareRenderer';
import { installXboxMemorySink, XboxMemoryTrace, XBOX_TRACE_STORAGE_CHARS_ADAPTATION } from './xboxMemoryTrace';
import { furthestRuns, programRunLines, storedRuns, XboxProgramTrace, XBOX_PROGRAMS_CURRENT_KEY, XBOX_PROGRAMS_HISTORY_KEY, type ProgramRun } from './xboxProgramTrace';
import { openXboxRunStore } from './xboxRunStore';

/** Browser adaptation: local, opt-in reports. No new network endpoint, GPU probe or automatic transmission. */
export const XBOX_TRACE_CURRENT_KEY = 's2u.xboxDiagnostics.current.v1';
export const XBOX_TRACE_FAILURE_KEY = 's2u.xboxDiagnostics.failure.v1';
export const XBOX_TRACE_SAMPLE_MS_ADAPTATION = 5000;
export interface XboxDiagnosticSession { exportText(): string; dispose(): void }
const installed = new WeakMap<Window, XboxDiagnosticSession>();

export function installXboxDiagnostics(win: Window, search = win.location.search): XboxDiagnosticSession | null {
  if (new URLSearchParams(search).get('xboxdiag') !== '1') return null;
  const prior = installed.get(win);
  if (prior) return prior;
  const doc = win.document, settings = pageSettingsFor(win);
  const metadata = { v: 1, release: pageVersion(), build: viewerRevision(), startedAt: new Date().toISOString(),
    edgeVersion: /\bEdg\/([\d.]+)/.exec(win.navigator.userAgent)?.[1]?.slice(0, 32) ?? null,
    measurement: 'JS heap and reply backing buffers only; not total browser memory; capped payload walks are lower bounds' };
  const read = (key: string): string | null => {
    try {
      const text = settings.get(key);
      if (!text || text.length > XBOX_TRACE_STORAGE_CHARS_ADAPTATION + 2048) return null;
      const parsed = JSON.parse(text) as { v?: unknown; trace?: { v?: unknown } } | null;
      return parsed?.v === 1 && parsed.trace?.v === 1 ? text : null;
    } catch { return null; }
  };
  // Preserve the previous page and the last failure separately. Booting again never overwrites the failure slot.
  const previous = read(XBOX_TRACE_CURRENT_KEY), lastFailure = read(XBOX_TRACE_FAILURE_KEY);
  const envelope = (text: string): string => `${JSON.stringify({ ...metadata, adapter: pageSoftwareProbeIfKnown()?.renderer?.slice(0, 128) ?? null }).slice(0, -1)},"trace":${text}}`;
  const write = (key: string, text: string): void => {
    const result = settings.set(key, text);
    // The trace records that local saving is unavailable instead of reporting a
    // successful save when the shared boundary returns a failed write.
    if (!result.ok) throw result.error;
  };
  // FRAMES, the console test: the runs kept from the pages and matches before, newest first, and this page's own.
  const kept = (key: string): string | null => { try { return settings.get(key) ?? null; } catch { return null; } };
  let runs: ProgramRun[] = storedRuns(kept(XBOX_PROGRAMS_CURRENT_KEY), kept(XBOX_PROGRAMS_HISTORY_KEY));
  const keepRuns = (): void => { if (runs.length) try { write(XBOX_PROGRAMS_HISTORY_KEY, JSON.stringify(runs)); } catch { /* storage refused */ } };
  keepRuns();
  let stopped = false;
  const programs = new XboxProgramTrace({ startedAt: () => new Date().toISOString(), save: (text) => {
    // The database first: it is the copy that outlives the browser (`./xboxRunStore`), and it never throws.
    const { startedAt, map } = programs.report();
    if (map !== null) store.save(startedAt, text);
    write(XBOX_PROGRAMS_CURRENT_KEY, text);
  } });
  const store = openXboxRunStore(pageIndexedDb(), (texts) => {
    if (stopped) return;
    runs = furthestRuns(storedRuns(...texts), runs).filter((r) => r.startedAt !== programs.report().startedAt);
    keepRuns();
    showRuns(runs.length > 0 && programs.report().map === null);
  });
  /** A renderer was made since the last match ended or lost its graphics: a first frame now is a new match's. */
  let fresh = false;
  const stage = (name: string, map?: string): void => {
    const now = win.performance.now();
    if (name === 'renderer-ready') fresh = true;
    else if (name === 'match-load' || name === 'graphics-lost' || name === 'match-teardown' || name === 'match-load-cancelled') fresh = false;
    if (name === 'match-load') {
      if (programs.report().map !== null) { runs = storedRuns(JSON.stringify([programs.report(), ...runs])); keepRuns(); }
      programs.match(map ?? null, now);
      showRuns(false);
    } else if (name === 'graphics-lost' || name === 'match-teardown' || name === 'match-load-cancelled') {
      programs.ended(name === 'graphics-lost' ? 'graphics lost' : 'left the match', now);
      // By itself: a controller reaches neither button (PC 4's walk, step 9). The next match closes it.
      if (programs.report().map !== null) showRuns(true);
    } else if (name === 'renderer-ready') showRuns(false);
    else if (name === 'match-first-frame') {
      // A second match on a map the page still holds tells no load (`./matchMount` `load`): its record begins here, so what
      // its renderer did before this frame is not in it. A lost picture still counts frames: those begin nothing.
      const before = programs.report();
      if (before.end !== null && !fresh) return;
      if (before.map !== null && before.end !== null) {
        runs = storedRuns(JSON.stringify([before, ...runs])); keepRuns();
        programs.match(before.map, now);
      }
      showRuns(false);
    } else if (name === 'pagehide') programs.ended('page closed or reloaded', now);
  };
  // The last runs, side by side and large enough to photograph; hidden while a match loads and plays.
  const shown = doc.createElement('div');
  shown.dataset.xboxPrograms = ''; shown.hidden = true;
  // Never taller than the screen, and the button closes it: it opens over the menus by itself.
  shown.style.maxHeight = '70vh'; shown.style.overflowY = 'auto';
  const showToggle = doc.createElement('button'); showToggle.type = 'button';
  const showRuns = (open: boolean): void => {
    const list = programs.report().map !== null ? storedRuns(JSON.stringify([programs.report(), ...runs])) : runs;
    showToggle.hidden = !list.length;
    showToggle.textContent = open ? 'Close the last matches' : 'Show the last matches';
    showToggle.setAttribute('aria-expanded', String(open));
    shown.hidden = !open || !list.length;
    if (shown.hidden) return;
    const say = doc.createElement('p'); say.textContent = 'Please photograph this, then close it and go on.';
    shown.replaceChildren(say, ...list.slice(0, 2).map((r) => {
      const text = doc.createElement('pre'); text.textContent = programRunLines(r).join('\n');
      text.style.display = 'inline-block'; text.style.verticalAlign = 'top'; text.style.margin = '0 24px 0 0'; text.style.whiteSpace = 'pre-wrap'; text.style.maxWidth = '42vw';
      return text;
    }));
  };
  showToggle.addEventListener('click', () => { showRuns(shown.hidden); });
  let raf = 0, longTasks: PerformanceObserver | null = null;
  const tick = (now: number): void => { programs.frame(now); raf = win.requestAnimationFrame(tick); };
  const onVisibility = (): void => { if (doc.hidden) programs.hidden(); };
  const origin = win.performance.now();
  const trace = new XboxMemoryTrace({
    now: () => win.performance.now() - origin,
    stage: (name, fields) => { stage(name, fields.map); },
    heap: () => (win.performance as Performance & { memory?: { usedJSHeapSize?: number; totalJSHeapSize?: number; jsHeapSizeLimit?: number } }).memory,
    save: (text, failed) => {
      const report = envelope(text);
      if (failed) write(XBOX_TRACE_FAILURE_KEY, report);
      write(XBOX_TRACE_CURRENT_KEY, report);
    },
  });
  let interval = 0;
  let offGraphics = (): void => {};
  const startGraphics = (): (() => void) => onGraphicsEvent((kind, info) => {
    if (kind !== 'webglcontextlost' && kind !== 'gpudevicelost' && kind !== 'gpuuncapturederror') return;
    const detail = info.detail ?? '';
    const graphicsCause = /out.?of.?memory/i.test(detail) ? 'out-of-memory' : /validation/i.test(detail) ? 'validation'
      : /internal/i.test(detail) ? 'internal' : 'unknown';
    trace.note(kind === 'gpuuncapturederror' ? 'graphics-error' : 'graphics-lost', {
      ...(info.api === 'WebGL' ? { backend: 'webgl2' as const } : info.api === 'WebGPU' ? { backend: 'webgpu' as const } : {}), graphicsCause,
    }, true);
    win.clearInterval(interval);
  });
  const onError = (): void => { trace.note('page-error', {}, true); win.clearInterval(interval); };
  const onHide = (): void => { trace.note('pagehide'); };

  const panel = doc.createElement('div');
  panel.dataset.xboxDiagnostics = '';
  panel.className = 's2u-notice';
  // Layout only, set one property at a time (chrome_classes: no style block; the colour and type are `s2u-notice`'s). The
  // panel shows on Home and the game page alike, and Home links none of the viewer's sheets, so no class can carry it.
  panel.style.position = 'fixed'; panel.style.bottom = '12px'; panel.style.right = '12px';
  panel.style.zIndex = '2147483646'; panel.style.maxWidth = '90vw';
  const toggle = doc.createElement('button');
  toggle.type = 'button'; toggle.textContent = 'Xbox diagnostic report'; toggle.setAttribute('aria-expanded', 'false');
  const content = doc.createElement('div'); content.hidden = true;
  const status = doc.createElement('p');
  const report = doc.createElement('textarea');
  report.readOnly = true; report.rows = 12; report.cols = 44; report.setAttribute('aria-label', 'Xbox diagnostic report');
  report.style.maxWidth = '80vw';
  const refresh = doc.createElement('button'); refresh.type = 'button'; refresh.textContent = 'Refresh report';
  const copy = doc.createElement('button'); copy.type = 'button'; copy.textContent = 'Copy report';
  const update = (): void => {
    report.value = session.exportText();
    const current = trace.report();
    status.textContent = `${current.failed ? 'Stopped' : 'Recording'} after ${current.lastStage}. ${current.storageAvailable ? 'Saved locally.' : 'Local saving unavailable.'} Heap readings exclude other browser memory.`;
  };
  toggle.addEventListener('click', () => {
    content.hidden = !content.hidden;
    toggle.setAttribute('aria-expanded', String(!content.hidden));
    if (!content.hidden) update();
  });
  refresh.addEventListener('click', update);
  copy.addEventListener('click', () => {
    update(); report.focus(); report.select();
    try { void win.navigator.clipboard?.writeText(report.value).catch(() => {}); } catch { /* Selected text remains usable. */ }
  });
  showRuns(runs.length > 0);
  content.append(status, report, refresh, copy); panel.append(shown, toggle, content, showToggle);
  const session: XboxDiagnosticSession = {
    exportText: () => `{"current":${envelope(JSON.stringify(trace.report()))},"previous":${previous ?? 'null'},"lastFailure":${lastFailure ?? 'null'},"programs":${JSON.stringify([programs.report(), ...runs])}}`,
    dispose: () => {
      if (stopped) return;
      stopped = true;
      win.clearInterval(interval); offGraphics(); installXboxMemorySink(null); setLinkWatcher(null);
      win.cancelAnimationFrame(raf); longTasks?.disconnect(); doc.removeEventListener('visibilitychange', onVisibility);
      win.removeEventListener('error', onError); win.removeEventListener('unhandledrejection', onError); win.removeEventListener('pagehide', onHide);
      store.close(); panel.remove(); installed.delete(win);
    },
  };
  try {
    (doc.body ?? doc.documentElement).appendChild(panel);
    installXboxMemorySink(trace);
    setLinkWatcher({ begin: (kind, name, material) => { programs.begin(kind, name, material, win.performance.now()); }, end: (ms, later) => { programs.end(ms, later); } });
    raf = win.requestAnimationFrame(tick);
    doc.addEventListener('visibilitychange', onVisibility);
    try {
      longTasks = new PerformanceObserver((list) => { for (const e of list.getEntries()) programs.busy(e.startTime, e.duration); });
      longTasks.observe({ entryTypes: ['longtask'] });
    } catch { longTasks = null; }                      // no long tasks told: the page's own work stays in "unseen"
    trace.note('boot');
    interval = win.setInterval(() => trace.note('sample'), XBOX_TRACE_SAMPLE_MS_ADAPTATION);
    offGraphics = startGraphics();
    win.addEventListener('error', onError);
    win.addEventListener('unhandledrejection', onError);
    win.addEventListener('pagehide', onHide);
    installed.set(win, session);
    return session;
  } catch {
    session.dispose();
    return null;
  }
}
