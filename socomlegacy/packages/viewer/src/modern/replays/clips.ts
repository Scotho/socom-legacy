/**
 * REPLAY-CLIPS: the clip line -- a stretch of the replay marked, recorded and kept as a video file. A browser adaptation,
 * product track (OT.R53): SOCOM II records no match, plays none back and saves no video, and nothing of the game is read
 * or changed here.
 *
 * The line is the viewer's first clip tools again (asked 2026-12-08, "clip and save easier in replays"; and the playtest's
 * word on the landed panel, 2026-12-13: "you hit it and it starts recording", "can we just do what we original had"), on
 * the landed recorder (`./clipExport`: the picture with the game's sound, a kill montage, the export's locks).
 *
 * - **Clip mode** (`toggle`, the transport row's Clip button): on, the line is drawn under the band (`el`, the
 *   transport's `line`); off, the selection remains on the band. The same handles can be shown for trimming without
 *   opening the export controls. Clip mode cannot be left while a clip is being taken or waits to be kept.
 * - **The marks**: the time fields edit the existing selection. The buttons beside them set marks at the playhead. A start put at
 *   or after the end drops the end, an end put at or before the start drops the start, so the two always read start
 *   before end. The line says where they are, in the transport's own clock (`clockText`), and what to do next. Clear
 *   drops both; with both set, the band's two handles trim them. Nothing is marked by itself, and nothing records
 *   until Record clip is pressed with a stretch marked.
 * - **Record clip**: the recorder plays the stretch at 1x from its start and records it (in real time: a 20-second clip
 *   takes 20 seconds); the line counts the clip's time ("Recording · 0:07 of 0:20") and the band fills the stretch as
 *   far. The same button is Stop while it records: what was recorded so far is the clip. The viewer's other controls
 *   are held meanwhile (the recorder's rule: a seek or a changed speed would spoil the file).
 * - **The size** (asked 2026-12-13: "a dropdown for resolution"): the height the clip is recorded at -- As shown (the
 *   picture's own pixels, which follow the window) or 720p, 1080p, 1440p, where the picture is drawn that tall while it
 *   records (`./clipExport` `ReplayCaptureAsk`). Kept in this browser (`REPLAY_CLIP_SIZE_KEY`).
 * - **The finished clip waits to be kept** (asked 2026-12-09: "an option to delete the clip if they didnt do it good
 *   enough"; a page cannot take a file back out of the downloads, so nothing is downloaded until asked): the line shows
 *   it as a looping, silent preview with Download and Delete. Download hands it to the browser as a download
 *   (`clipFileName`); Delete throws it away and keeps the marks, so the stretch can be recorded again.
 * - **Direct link**: the viewer supplies a bounded link to the recording. Showing it never starts the recorder.
 * - **Pick an event** (available without a complete selection): the recording's kills by player and round. A kill's name
 *   jumps to it; Mark clip puts the marks around it (`./clipHighlights` `killClip`); ticked kills record as one clip, in
 *   order, overlaps joined.
 * - **The focus** (#1067 code review): a control that holds the focus and is then taken away -- Stop at a recording's
 *   end, Download or Delete with the clip -- hands it on inside the line, so the viewer's keys are still heard.
 *
 * Where the browser cannot record (`available`) the line says so and Record clip is not offered; the kills still jump.
 * Nothing is uploaded: the bytes go from the recorder to the preview and the download.
 */
import { formatReplayTime } from '../../replay/linkTime';
import { pageSettings } from '../../pageStore';
import { icon, type IconName } from '../icons';
import type { CameraChoiceStore } from './cameraChoice';
import { clipHighlights, killClip, mergeClipRanges, validateClipRange, type ClipRange, type KillHighlight } from './clipHighlights';
import { linkedPlayer, watchedRosterTick } from './opening';
import { CLIP_HEIGHTS_ADAPTATION, CLIP_MAX_SECONDS_ADAPTATION, ClipPictureStopped, clipMime, exportReplayClips, type ClipHeight, type ReplayCaptureFactory } from './clipExport';
import { clockText, cutClockText, type TransportClient } from './transport';
import { mountClipTimeline, type ClipTimeline } from './clipTimeline';
import './clips.css';

export const REPLAY_CLIPS_ADAPTATION = 'a stretch of a replay, between two marks on the seek bar, recorded as it plays -- the world\'s picture and the game\'s sound -- and kept as a video file once it has been looked at' as const;

/** How long a result's line stands (saved, deleted, or why not). No original. */
export const CLIP_NOTE_MS_ADAPTATION = 8000;
/** The one key the clip's size is kept under (listed in `../../pageStore` `PAGE_SETTING_KEYS`). */
export const REPLAY_CLIP_SIZE_KEY = 's2u.replay.clipSize.v1';
/** The size a clip is recorded at where none is kept. No original. */
export const CLIP_SIZE_DEFAULT_ADAPTATION: ClipHeight = 1080;

const isHeight = (n: number): n is ClipHeight => (CLIP_HEIGHTS_ADAPTATION as readonly number[]).includes(n);
/** The kept size: nothing kept, a storage that throws or a value that is no size reads as the default. */
export function readClipSize(store: CameraChoiceStore = pageSettings): ClipHeight {
  try {
    const kept = store.get(REPLAY_CLIP_SIZE_KEY);
    return CLIP_HEIGHTS_ADAPTATION.find(height => String(height) === kept) ?? CLIP_SIZE_DEFAULT_ADAPTATION;
  } catch {
    return CLIP_SIZE_DEFAULT_ADAPTATION;
  }
}
/** Keeps the size; a failing write is dropped, and the choice lasts this watch. */
export function keepClipSize(height: ClipHeight, store: CameraChoiceStore = pageSettings): void {
  try { store.set(REPLAY_CLIP_SIZE_KEY, String(height)); } catch { /* as `keepCameraChoice` */ }
}

/**
 * A clip's file name: `socom2-<map>-<start>.<ext>` -- the map's name in lower-case letters and digits, the start as the
 * replay link's readable time (`../../replay/linkTime` `formatReplayTime`: `14m16s`); a kill montage (`startSeconds`
 * null) is `socom2-<map>-kills.<ext>`.
 */
export function clipFileName(map: string, startSeconds: number | null, extension: string): string {
  const slug = map.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'replay';
  return `socom2-${slug}-${startSeconds === null ? 'kills' : formatReplayTime(startSeconds)}.${extension}`;
}

/** The file handed to the browser as a download, in `doc`: an object address on a link, pressed, then let go. */
export function saveClipFile(doc: Document, blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = doc.createElement('a');
  a.href = url;
  a.download = name;
  a.hidden = true;
  doc.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => { URL.revokeObjectURL(url); }, 60_000);
}

/** A clip's length in words: "20 seconds", "1 minute 5 seconds". */
function lengthWords(seconds: number): string {
  const s = Math.max(1, Math.round(seconds));
  const m = Math.floor(s / 60), r = s % 60;
  const part = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
  return m === 0 ? part(r, 'second') : r === 0 ? part(m, 'minute') : `${part(m, 'minute')} ${part(r, 'second')}`;
}

/** The words the controls and the line say. The viewer's own, no original. */
export const CLIP_WORDS = Object.freeze({
  open: 'Clip',
  close: 'Close the clip tools',
  start: 'Start here',
  end: 'End here',
  clear: 'Clear',
  record: 'MP4',
  stop: 'Stop',
  download: 'Download',
  delete: 'Delete',
  preview: 'Your clip',
  kills: 'Pick an event',
  size: 'Clip size',
  sizeOf: (height: number): string => (height > 0 ? `${height}p` : 'As shown'),
  busy: 'A clip is being recorded',
  pending: 'Download or delete the clip first',
  none: 'Play to where the clip should start, then press Start here.',
  needEnd: (at: string): string => `Starts at ${at}. Play on to where it should end, then press End here.`,
  needStart: (at: string): string => `Ends at ${at}. Go back to where it should start, then press Start here.`,
  ready: (from: string, to: string, length: string): string => `${from} to ${to} · ${length}`,
  tooLong: ` · too long: ${CLIP_MAX_SECONDS_ADAPTATION / 60} minutes at most`,
  waiting: 'Starting the clip',
  /** The picture stopped part-way at the size chosen (`./clipExport` `ClipPictureStopped`): the same stretch once more, as shown. */
  again: 'The picture stopped part-way at that size. Recording it again as shown',
  recording: (done: string, total: string): string => `Recording · ${done} of ${total}`,
  saving: 'Finishing the clip',
  review: 'Here is your clip. Download keeps it; Delete throws it away so you can record it again.',
  saved: (name: string): string => `Saved to your downloads: ${name}`,
  deleted: 'Clip deleted. You can export the same range again.',
  failed: 'The clip could not be downloaded. Try Download again.',
  player: 'Player',
  round: 'Round',
  choosePlayer: 'Choose a player to see their kills.',
  noKills: 'No kills by this player in these rounds.',
  mark: 'Mark clip',
  marked: 'Range selected. Drag either end to trim.',
  recordKills: (n: number): string => (n === 1 ? 'Record 1 kill' : `Record ${n} kills as one clip`),
  clearKills: 'Untick all',
});

export type ClipAction = 'start' | 'end' | 'clear' | 'record' | 'download' | 'delete';

export interface ReplayClips {
  /** Clip mode's button, for the transport's row (`./transport` `TransportOptions.tools`). */
  readonly toggle: HTMLButtonElement;
  /** The clip line, for the transport's `line`; not drawn outside clip mode. */
  readonly el: HTMLElement;
  /** A clip is being recorded. */
  readonly busy: boolean;
  /** A finished clip waits in the line, neither downloaded nor deleted yet. */
  readonly pending: boolean;
  /** Clip mode is on. */
  readonly open: boolean;
  /** Clip mode on or off. False: refused, a clip is being taken or waits to be kept or deleted. */
  setOpen(on: boolean): boolean;
  /** BXR-4: the same half-open selection for reviewing, trimming and recording. All units are recording ticks. */
  range(): ClipRange | null;
  selectRange(range: ClipRange | null): void;
  shiftRange(deltaTicks: number): void;
  /** A newly chosen event starts at In. The ordinary loop toggle keeps the playhead. */
  setLoop(on: boolean, from?: 'playhead' | 'start'): void;
  looping(): boolean;
  startTrim(on: boolean): void;
  trimming(): boolean;
  /** The portion of the seek rail under magnification. Null shows the entire recording. */
  window(): ClipRange | null;
  /** The seek rail the marks are drawn on and trimmed at (`./clipTimeline`); the first one given stands. */
  attach(rail: HTMLElement): void;
  cancelDrag(): void;
  /** Draws the state (once a frame). */
  render(): void;
  /** A recording under way, or a clip waiting, is dropped (nothing saved); the controls taken away. */
  dispose(): void;
}
export interface ReplayClipsOptions {
  client: TransportClient;
  /** The stage's picture and sound; absent, the line says a clip cannot be recorded here. */
  capture?: ReplayCaptureFactory;
  /** The viewer's own player name: the kills' first choice of player. */
  persona: string | null;
  /** The map's name, for the file's (`clipFileName`). */
  map: string;
  /** The seek rail, where it is there at the mount (else `attach`). */
  timeline?: HTMLElement;
  follow?(id: number): void;
  /** A public replay URL for this selection and the current camera, independent of video capture. */
  directLink?(range: ClipRange): string | null;
  copyLink?(url: string): Promise<void>;
  onBusy?(busy: boolean): void;
  /** After the client folds back into the selection. A slow frame may span several repeats. */
  onWrap?(passes: number): void;
  /** Where the size is kept; absent, the page's settings. */
  store?: CameraChoiceStore;
  /** Hands the file over at Download; absent, a download in the page (`saveClipFile`). */
  save?(blob: Blob, name: string): void;
  /** The wall clock in milliseconds, for the notes; absent, `Date.now`. */
  now?(): number;
}

let clipSerial = 0;

export function mountReplayClips(doc: Document, o: ReplayClipsOptions): ReplayClips {
  const c = o.client, store = o.store ?? pageSettings;
  const now = o.now ?? ((): number => Date.now());
  const save = o.save ?? ((blob: Blob, name: string): void => { saveClipFile(doc, blob, name); });
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const ico = (name: IconName): SVGSVGElement => icon(name, { className: 'cx-replay__icon' }, doc);
  /** As the transport's buttons: a mouse press takes no focus, so Space stays play / pause. */
  const noMouseFocus = (b: HTMLButtonElement): HTMLButtonElement => {
    b.addEventListener('mousedown', (e) => {
      // Let an edited field commit its change before the following click uses the marks.
      if (!doc.activeElement?.matches('[data-clip-time], [data-clip-url]')) e.preventDefault();
    });
    return b;
  };

  const serial = ++clipSerial;
  const line = el('div', 'cx-replay-clip');
  line.dataset['clip'] = '';
  line.id = `cx-replay-clip-${serial}`;
  line.setAttribute('role', 'group');
  line.setAttribute('aria-label', CLIP_WORDS.open);
  line.hidden = true;

  const toggle = noMouseFocus(el('button', 'cx-replay-btn cx-replay-tool'));
  toggle.type = 'button';
  toggle.dataset['clipToggle'] = '';
  toggle.setAttribute('aria-controls', line.id);
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-label', CLIP_WORDS.open);
  toggle.title = CLIP_WORDS.open;
  toggle.append(ico('clapperboard'));
  toggle.addEventListener('click', () => { setOpen(!opened); });

  const button = (mark: IconName | null, words: string, cls: string, press: () => void): { b: HTMLButtonElement; word: HTMLElement } => {
    const b = noMouseFocus(el('button', `cx-replay-clip__btn ${cls}`));
    b.type = 'button';
    const word = el('span', 'cx-replay-clip__word', words);
    if (mark) b.append(ico(mark));
    b.append(word);
    b.addEventListener('click', () => { if (!disposed && opened) { press(); draw(); } });
    return { b, word };
  };
  const action = (a: ClipAction, mark: IconName, words: string, cls: string): { b: HTMLButtonElement; word: HTMLElement } => {
    const made = button(mark, words, cls, () => { act(a); });
    made.b.dataset['clipAction'] = a;
    return made;
  };
  const startBtn = action('start', 'clip-in', CLIP_WORDS.start, 'cx-replay-clip__mark').b;
  const endBtn = action('end', 'clip-out', CLIP_WORDS.end, 'cx-replay-clip__mark').b;
  const clearBtn = action('clear', 'reset', CLIP_WORDS.clear, 'cx-replay-clip__mark').b;
  clearBtn.title = 'Clear range';
  clearBtn.setAttribute('aria-label', clearBtn.title);
  const { b: recordBtn, word: recordWord } = action('record', 'video', CLIP_WORDS.record, 'cx-replay-clip__save');
  const deleteBtn = action('delete', 'trash', CLIP_WORDS.delete, 'cx-replay-clip__drop').b;
  const downloadBtn = action('download', 'download', CLIP_WORDS.download, 'cx-replay-clip__save').b;
  const status = el('p', 'cx-replay-clip__status');
  status.dataset['clipStatus'] = '';
  status.setAttribute('role', 'status');

  // The rail, the event picker and these fields share tick bounds. Format only at the edge.
  const timeControl = (edge: 'start' | 'end', mark: HTMLButtonElement) => {
    const box = el('div', 'cx-replay-clip__edge');
    mark.title = mark.textContent!;
    mark.setAttribute('aria-label', mark.title);
    const input = el('input', 'cx-replay-clip__time');
    input.type = 'text';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.dataset['clipTime'] = edge;
    input.placeholder = edge === 'start' ? 'Start' : 'End';
    input.setAttribute('aria-label', `Clip ${edge} time`);
    input.title = 'Seconds or minutes:seconds, for example 1:23.45';
    input.addEventListener('change', () => commitTime(edge, input));
    const editTimeKey = (e: KeyboardEvent): void => {
      if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
      e.preventDefault();
      if (e.key === 'Enter') commitTime(edge, input);
      else input.value = input.defaultValue;
      focusOn(mark);
    };
    input.addEventListener('keydown', editTimeKey);
    if (edge === 'start') box.append(mark, input);
    else box.append(input, mark);
    return { box, input };
  };
  const first = timeControl('start', startBtn), last = timeControl('end', endBtn);
  const linkBtn = button('link', '', 'cx-replay-clip__link', () => { void showLink(); }).b;
  linkBtn.dataset['clipLink'] = '';
  linkBtn.setAttribute('aria-label', 'Direct link');
  linkBtn.title = 'Show and copy a link to this range and player';
  const linkBox = el('div', 'cx-replay-clip__address');
  linkBox.hidden = true;
  const url = el('input', 'cx-replay-clip__url');
  url.type = 'text';
  url.readOnly = true;
  url.dataset['clipUrl'] = '';
  url.setAttribute('aria-label', 'Direct replay link');
  url.addEventListener('focus', () => url.select());
  const visit = el('a', 'cx-replay-clip__btn', 'Open');
  visit.dataset['clipOpen'] = '';
  visit.target = '_blank';
  visit.rel = 'noopener noreferrer';
  visit.setAttribute('aria-label', 'Open clip in a new tab');
  linkBox.append(url, visit);
  let request = 0;

  // the kills: one button on the line, their finder under it
  const drawer = el('div', 'cx-replay-clip__kills');
  drawer.dataset['clipKillsPanel'] = '';
  drawer.id = `cx-replay-clip-kills-${serial}`;
  drawer.hidden = true;
  const killsBtn = button('target', CLIP_WORDS.kills, 'cx-replay-clip__more', () => { drawerOpen = !drawerOpen; }).b;
  killsBtn.dataset['clipKillsToggle'] = '';
  killsBtn.setAttribute('aria-controls', drawer.id);
  killsBtn.setAttribute('aria-expanded', 'false');
  const field = (words: string, input: HTMLElement): HTMLLabelElement => { const l = el('label', 'cx-replay-clip__field'); l.append(el('span', 'cx-replay-clip__label', words), input); return l; };
  const player = el('select', 'cx-replay-clip__select'), round = el('select', 'cx-replay-clip__select');
  player.dataset['clipPlayer'] = '';
  round.dataset['clipRound'] = '';
  const list = el('div', 'cx-replay-clip__list');
  list.dataset['clipKills'] = '';
  list.setAttribute('role', 'list');
  const { b: recordKills, word: recordKillsWord } = button('record', CLIP_WORDS.recordKills(0), 'cx-replay-clip__save', () => { void run(highlights.filter((k) => selected.has(k.id)).map((k) => killClip(k, hz())), false); });
  recordKills.dataset['exportKills'] = '';
  const clearKills = button('reset', CLIP_WORDS.clearKills, 'cx-replay-clip__mark', () => { selected.clear(); drawKills(); }).b;
  clearKills.dataset['clearKills'] = '';
  const filters = el('div', 'cx-replay-clip__filters');
  filters.append(field(CLIP_WORDS.player, player), field(CLIP_WORDS.round, round), clearKills, recordKills);
  drawer.append(filters, list);

  // the size: the height the clip is recorded at
  let size = readClipSize(store);
  const sizeSel = el('select', 'cx-replay-clip__select');
  sizeSel.dataset['clipSize'] = '';
  sizeSel.setAttribute('aria-label', CLIP_WORDS.size);
  sizeSel.title = CLIP_WORDS.size;
  for (const h of CLIP_HEIGHTS_ADAPTATION) { const opt = el('option', '', CLIP_WORDS.sizeOf(h)); opt.value = String(h); sizeSel.append(opt); }
  sizeSel.value = String(size);
  sizeSel.addEventListener('change', () => { const n = Number(sizeSel.value); if (isHeight(n)) { size = n; keepClipSize(n, store); } });

  const row = el('div', 'cx-replay-clip__row');
  row.append(first.box, last.box, clearBtn, status, killsBtn, sizeSel, recordBtn, linkBtn, deleteBtn, downloadBtn);
  line.append(row, drawer, linkBox);

  let opened = false, drawerOpen = false, disposed = false;
  /** The marks: exact ticks of the recording, each null until put. */
  let from: number | null = null, to: number | null = null;
  let trimming = false, zoom: ClipRange | null = null;
  /** The recording under way: its lock, how much it takes (ticks), how far it has come, whether it is the marked stretch. */
  let controller: AbortController | null = null;
  let taking: { total: number; done: number; started: boolean; marked: boolean } | null = null;
  let finishing = false;
  /** The stretch is being recorded a second time, as shown: the first's picture stopped part-way at the size chosen. */
  let again = false;
  /** The finished clip, waiting for Download or Delete: its bytes, its file's name, its preview and the preview's address. */
  let kept: { blob: Blob; name: string; video: HTMLVideoElement; url: string | null } | null = null;
  let note: { words: string; until: number } | null = null;
  let timeline: ClipTimeline | null = null;
  let highlights = clipHighlights(c.segment?.records ?? [], c.span());
  const selected = new Set<number>();
  let records = c.segment?.records, recording: string | null = null;

  const hz = (): number => { const n = c.segment?.header.tickHz ?? 30; return n > 0 ? n : 30; };
  const on = (): boolean => c.state === 'open';
  const held = (): boolean => c.held?.() === true;
  const say = (words: string): void => { note = { words, until: now() + CLIP_NOTE_MS_ADAPTATION }; };
  // Encoding support depends on the recorder and requested height, never the playhead.
  let capability: { recorder: typeof MediaRecorder; size: number; mime: string | null } | undefined;
  const codec = (): string | null => {
    const MR = doc.defaultView?.MediaRecorder;
    if (!MR || typeof MR.isTypeSupported !== 'function') return null;
    if (capability?.recorder !== MR || capability.size !== size) capability = { recorder: MR, size, mime: clipMime(MR, size) };
    return capability.mime;
  };
  /** Why no clip can be recorded here, or null. */
  const available = (mime = codec()): string | null => {
    if (!o.capture) return 'A clip cannot be recorded in this replay view.';
    if (!mime) return 'This browser cannot record a clip. Try a current desktop browser.';
    return null;
  };
  /** The playhead as a mark: a whole tick inside the recording. */
  const here = (): number => { const s = c.span(); return Math.max(s.start, Math.min(s.end, Math.round(c.serverTick()))); };
  /** The marked stretch, where both marks stand and make one the recording holds; else null. */
  const stretch = (): ClipRange | null => (from !== null && to !== null && validateClipRange({ start: from, end: to }, c.span()) === null ? { start: from, end: to } : null);
  const tooLong = (): boolean => from !== null && to !== null && (to - from) / hz() > CLIP_MAX_SECONDS_ADAPTATION;

  function showTime(input: HTMLInputElement, tick: number | null): void {
    const value = tick === null ? '' : cutClockText(tick - c.span().start, hz());
    // Playback draws continuously. Leave an edit in progress alone until the actual bound changes.
    if (input.defaultValue !== value) {
      input.defaultValue = value;
      input.value = value;
      input.toggleAttribute('data-hours', value.indexOf(':') !== value.lastIndexOf(':'));
    }
  }
  function commitTime(edge: 'start' | 'end', input: HTMLInputElement): void {
    const value = input.value.trim();
    input.value = input.defaultValue;
    if (disposed || controller || kept || !opened || !on() || held() || value === input.defaultValue) return;
    const span = c.span();
    const parts = value.split(':');
    const valid = /^\d+(?::[0-5]\d){0,2}(?:\.\d{1,3})?$/.test(value);
    const seconds = valid ? parts.reduce((total, part) => total * 60 + Number(part), 0) : NaN;
    const tick = span.start + Math.round(seconds * hz());
    const inside = edge === 'start' ? tick >= span.start && tick < (to ?? span.end) : tick > (from ?? span.start) && tick <= span.end;
    if (value && !inside) {
      say(valid ? 'Keep Start before End within the recording.' : 'Enter seconds or m:ss.ff.');
    } else {
      if (edge === 'start') from = value ? tick : null;
      else to = value ? tick : null;
      marksChanged();
    }
    draw();
  }
  function hideLink(): void {
    if (linkBox.hidden) return;
    ++request;
    if (linkBox.contains(doc.activeElement)) focusOn(linkBtn, startBtn, toggle);
    linkBox.hidden = true;
    url.value = '';
    visit.removeAttribute('href');
    note = null;
  }
  async function showLink(): Promise<void> {
    const range = stretch();
    if (!range || !on() || held() || controller || kept) return;
    const href = o.directLink?.(range);
    if (!href) { say('No direct link for this recording.'); return; }
    const id = ++request;
    url.value = href;
    visit.href = href;
    linkBox.hidden = false;
    note = null;
    let copied = false;
    if (o.copyLink) {
      try { await o.copyLink(href); copied = true; } catch { /* selectable URL remains available */ }
    }
    if (disposed || request !== id) return;
    say(copied ? 'Link copied.' : 'Select the link to copy it.');
    draw();
  }

  // Browser adaptation: show one selection's worth of context on each side, with at least a second on either
  // side of a very short selection. Keep the scale stable during a trim until a handle leaves the visible span.
  function frameMarks(keepScale = false): void {
    const range = trimming ? stretch() : null;
    if (!range) { zoom = null; return; }
    const span = c.span();
    if (keepScale && (!zoom || (range.start >= zoom.start && range.end <= zoom.end))) return;
    const pad = Math.max(Math.ceil(hz()), range.end - range.start);
    const width = range.end - range.start + pad * 2;
    const start = Math.max(span.start, Math.min(range.start - pad, span.end - width));
    zoom = width < span.end - span.start ? { start, end: start + width } : null;
  }
  const looping = (): boolean => c.replayLoop != null;
  function applyLoop(want: boolean, fromPoint: 'playhead' | 'start' = 'playhead'): void {
    const range = want ? stretch() : null;
    const loop = range && { ...range, onWrap: (passes: number) => { if (!disposed && !controller) o.onWrap?.(passes); } };
    if (loop && fromPoint === 'start') {
      // An ordinary seek folds through In and consumes the first event before Play.
      if (c.beginPlayback) { c.beginPlayback(loop); return; }
      c.seek(loop.start);
    }
    c.setReplayLoop?.(loop);
  }
  function marksChanged(keepScale = false): void {
    hideLink();
    note = null;
    frameMarks(keepScale);
    // A link pre-fills these same marks. Any real edit, including clearing either mark, ends its one-shot stop.
    const linked = c.playbackRange;
    if (linked?.once && (linked.start !== from || linked.end !== to)) applyLoop(false);
    if (looping()) applyLoop(true);
  }
  function selectRange(range: ClipRange | null): void {
    if (disposed || controller || kept) return;
    if (!range) {
      from = null; to = null;
    } else {
      if (!on()) return;
      const span = c.span();
      const start = Math.max(span.start, Math.round(range.start));
      const end = Math.min(span.end, Math.round(range.end));
      if (validateClipRange({ start, end }, span)) return;
      from = start; to = end;
    }
    marksChanged();
    draw();
  }
  function shiftRange(deltaTicks: number): void {
    const range = stretch(), span = c.span();
    if (!range || !Number.isFinite(deltaTicks)) return;
    const delta = Math.max(span.start - range.start, Math.min(Math.round(deltaTicks), span.end - range.end));
    if (delta) selectRange({ start: range.start + delta, end: range.end + delta });
  }
  function startTrim(want: boolean): void {
    if (disposed || controller || kept || trimming === want) return;
    trimming = want;
    frameMarks();
    draw();
  }

  /** The finished clip shown in the line, looping and silent, until Download or Delete. */
  function keep(blob: Blob, name: string): void {
    let url: string | null = null;
    try { url = URL.createObjectURL(blob); } catch { url = null; }
    const video = el('video', 'cx-replay-clip__preview');
    video.dataset['clipPreview'] = '';
    video.setAttribute('aria-label', CLIP_WORDS.preview);
    video.muted = true;
    video.loop = true;
    video.autoplay = true;
    video.controls = true;
    video.setAttribute('playsinline', '');
    if (url) video.src = url;
    kept = { blob, name, video, url };
    note = null;
    row.prepend(video);
  }
  /** The waiting clip let go: its preview taken out of the page (which pauses it) and its address freed. */
  function drop(): void {
    const k = kept;
    if (!k) return;
    kept = null;
    k.video.remove();
    if (k.url) { try { URL.revokeObjectURL(k.url); } catch { /* already gone */ } }
  }

  /** The focus handed on inside the line: the first of `wanted` that can take it. */
  function focusOn(...wanted: (HTMLElement | null)[]): void {
    const usable = (e: HTMLElement | null): e is HTMLElement => e !== null && e.isConnected && e !== doc.body
      && (e as HTMLButtonElement).disabled !== true && e.closest('[hidden], [inert]') === null;
    wanted.find(usable)?.focus({ preventScroll: true });
  }

  function act(a: ClipAction): void {
    if (a === 'record') {
      if (controller) { finishing = true; return; }                // Stop: what was recorded so far is the clip
      const marked = stretch();
      if (marked && !tooLong()) void run([marked], true);
    } else if (a === 'download') {
      const k = kept;
      if (!k) return;
      const was = doc.activeElement;
      try { save(k.blob, k.name); } catch { say(CLIP_WORDS.failed); return; }
      drop();
      say(CLIP_WORDS.saved(k.name));
      draw();
      if (was === downloadBtn) focusOn(recordBtn, toggle);
    } else if (a === 'delete') {
      if (!kept) return;
      const was = doc.activeElement;
      drop();
      say(CLIP_WORDS.deleted);
      draw();
      if (was === deleteBtn) focusOn(recordBtn, toggle);
    } else if (controller || kept) {
      // the marks stand while a clip is taken or waits
    } else if (a === 'clear') {
      selectRange(null);
    } else if (on()) {
      const tick = here();
      if (a === 'start') { from = tick; if (to !== null && to <= tick) to = null; }
      else { to = tick; if (from !== null && from >= tick) from = null; }
      marksChanged();
    }
  }

  function setOpen(want: boolean): boolean {
    if (disposed || want === opened) return !disposed;
    if (!want && (controller || kept)) return false;
    opened = want;
    if (!want) { hideLink(); note = null; drawerOpen = false; }
    trimming = want;
    frameMarks();
    draw();
    return true;
  }

  async function run(ranges: readonly ClipRange[], marked: boolean): Promise<void> {
    if (controller || kept || disposed || !ranges.length) return;
    const refused = available() ?? ranges.map((r) => validateClipRange(r, c.span())).find((e) => e !== null) ?? null;
    if (refused) { say(refused); return; }
    hideLink();
    controller = new AbortController();
    const signal = controller.signal, before = doc.activeElement as HTMLElement | null;
    const merged = mergeClipRanges(ranges), span = c.span();
    taking = { total: merged.reduce((n, r) => n + r.end - r.start, 0), done: 0, started: false, marked };
    finishing = false;
    note = null;
    const playback = c.playbackRange ?? c.replayLoop;
    const startPending = c.startPending;
    const rosterTick = watchedRosterTick(c, c.serverTick());
    const segment = c.segment;
    let resumeLink: (() => void) | undefined;
    try {
      // Suspend before the recorder's first seek, through its fallback pass and its restore, even on failure.
      if (playback?.once) resumeLink = o.capture?.suspendLink?.();
      if (playback) applyLoop(false);
      // #1067 review: the start inside the try, so a throw here still reaches the finally and releases the lock
      o.onBusy?.(true);
      draw();
      recordBtn.focus({ preventScroll: true });                     // Stop, within reach of the keys while the rest is held
      const take = (height: number): ReturnType<typeof exportReplayClips> => exportReplayClips({
        client: c, capture: o.capture!, rosterTick, ranges, signal, document: doc, finish: () => finishing, ...(height > 0 ? { height } : {}),
        onProgress: (f) => { if (taking) { taking.started = true; taking.done = f; } },
      });
      // A recording whose picture stopped part-way (`ClipPictureStopped`) is never kept. At a size chosen, the stretch is
      // recorded once more as the picture is drawn -- the landed way, with nothing asked of the page -- and said so.
      const result = await take(size).catch((e: unknown) => {
        // Stop applies to the whole request, including an automatic retry at the original size.
        if (!(e instanceof ClipPictureStopped) || !(size > 0) || finishing || disposed || signal.aborted) throw e;
        again = true;
        if (taking) { taking.started = false; taking.done = 0; }
        draw();
        return take(0);
      });
      if (disposed || signal.aborted) return;
      keep(result.blob, clipFileName(o.map, marked ? (merged[0]!.start - span.start) / hz() : null, result.extension));
    } catch (e) {
      if (!disposed && !signal.aborted) say(e instanceof Error ? e.message : 'The clip could not be recorded. Try again.');
    } finally {
      controller = null;
      taking = null;
      finishing = false;
      again = false;
      if (!disposed && playback && segment === c.segment) {
        const at = c.serverTick(), unchanged = playback.start === from && playback.end === to;
        // A paused start still owes its first event. A linked stop still owes Out on Resume.
        if (unchanged && startPending && at === playback.start && c.restorePlayback) c.restorePlayback(at, playback, true);
        else if (!playback.once) applyLoop(true);
        else if (unchanged && at === playback.end) c.restorePlayback?.(at, playback);
        else if (unchanged && at >= playback.start && at < playback.end) c.setReplayLoop?.(playback);
      }
      resumeLink?.();
      o.onBusy?.(false);
      if (!disposed) {
        const lost = doc.activeElement === recordBtn || doc.activeElement === doc.body || doc.activeElement === null;
        draw();
        // the recording's button goes with a clip to look at: the focus is handed on, not dropped on the page
        if (lost) focusOn(kept ? downloadBtn : null, before, recordBtn, toggle);
        if (kept) line.scrollIntoView?.({ block: 'nearest' });
      }
    }
  }

  const opt = (value: string, text: string): HTMLOptionElement => { const e = el('option', '', text); e.value = value; return e; };
  function fillFilters(): void {
    const old = player.value || o.persona || '';
    const names = [...new Set((c.segment?.records ?? []).flatMap((r) => (r.kind === 'players' ? r.players.map((p) => p.name) : [])))].sort((a, b) => a.localeCompare(b));
    player.replaceChildren(opt('', 'Choose player'), ...names.map((n) => opt(n, n === o.persona ? `${n} (you)` : n)));
    player.value = names.includes(old) ? old : '';
    round.replaceChildren(opt('', 'All rounds'), ...[...new Set(highlights.map((k) => k.round))].map((n) => opt(n === null ? 'unassigned' : String(n), n === null ? 'Unnumbered' : `Round ${n}`)));
  }
  function seekEvent(k: KillHighlight, at: number): void {
    c.seek(at);
    const seat = c.roster().find(p => p.id === k.killerId);
    if (seat?.role === 'player' && seat.name === k.killer &&
        linkedPlayer(c.segment?.records ?? [], k.tick, c.serverTick(), seat.id) !== null) o.follow?.(seat.id);
  }
  function drawKills(): void {
    list.replaceChildren();
    const visible = highlights.filter((k) => k.killer === player.value && (!round.value || (k.round === null ? 'unassigned' : String(k.round)) === round.value));
    if (!visible.length) list.append(el('p', 'cx-replay-clip__empty', player.value ? CLIP_WORDS.noKills : CLIP_WORDS.choosePlayer));
    for (const k of visible) {
      const item = el('div', 'cx-replay-clip__kill');
      item.setAttribute('role', 'listitem');
      item.dataset['clipKill'] = String(k.id);
      const check = el('input', '');
      check.type = 'checkbox';
      check.checked = selected.has(k.id);
      const title = `${k.round === null ? 'Unnumbered' : `Round ${k.round}`} · ${clockText(k.roundTick, hz())} · ${k.victim ?? 'Unknown player'}${k.weapon ? ` · ${k.weapon}` : ''}`;
      check.setAttribute('aria-label', `Include kill: ${title}`);
      check.addEventListener('change', () => { if (check.checked) selected.add(k.id); else selected.delete(k.id); draw(); });
      const jump = noMouseFocus(el('button', 'cx-replay-clip__jump', title));
      jump.type = 'button';
      jump.dataset['jumpKill'] = String(k.id);
      jump.addEventListener('click', () => { if (!controller && !kept) seekEvent(k, Math.max(k.start, k.tick - hz())); });
      const use = noMouseFocus(el('button', 'cx-replay-clip__btn cx-replay-clip__mark', CLIP_WORDS.mark));
      use.type = 'button';
      use.dataset['useKillClip'] = String(k.id);
      use.addEventListener('click', () => {
        if (controller || kept) return;
        const around = killClip(k, hz());
        selectRange(around);
        seekEvent(k, around.start);
        say(CLIP_WORDS.marked);
        draw();
      });
      const include = el('label', 'cx-replay-clip__tick');
      include.append(check);
      item.append(include, jump, use);
      list.append(item);
    }
  }

  /** A frame: another recording's marks dropped, the kills rebuilt where the records changed, then the drawing. */
  function render(): void {
    if (disposed) return;
    const span = c.span(), header = c.segment?.header;
    if (on() && header && span.end > span.start) {
      const identity = JSON.stringify([header.map, header.variant, header.mapRevision, header.rules, header.startedAt, header.session, header.tickHz]);
      // Another recording's marks are not this one's; a mark this recording does not hold is dropped.
      const oldFrom = from, oldTo = to;
      if (recording !== null && recording !== identity) { from = null; to = null; }
      if (from !== null && (from < span.start || from >= span.end)) from = null;
      if (to !== null && (to <= span.start || to > span.end)) to = null;
      if (oldFrom !== from || oldTo !== to) marksChanged();
      else if (zoom && (zoom.start < span.start || zoom.end > span.end)) frameMarks();
      // A WorldClient begins with 0..0, and may temporarily lose its client while the same world rebuilds.
      recording = identity;
    }
    if (records !== c.segment?.records) {
      records = c.segment?.records;
      highlights = clipHighlights(records ?? [], c.span());
      selected.clear();
      fillFilters();
      drawKills();
    }
    draw();
  }

  /** The controls and the line, as the state stands now. */
  function draw(): void {
    if (disposed) return;
    if (note && now() >= note.until) note = null;
    const open = on(), busy = controller !== null, reviewing = kept !== null, mime = codec(), cannot = available(mime);
    if (line.hidden === opened) line.hidden = !opened;
    toggle.disabled = !open && !opened;
    if (toggle.getAttribute('aria-expanded') !== String(opened)) {
      toggle.setAttribute('aria-expanded', String(opened));
      toggle.setAttribute('aria-label', opened ? CLIP_WORDS.close : CLIP_WORDS.open);
    }
    const tip = busy ? CLIP_WORDS.busy : reviewing ? CLIP_WORDS.pending : opened ? CLIP_WORDS.close : CLIP_WORDS.open;
    if (toggle.title !== tip) toggle.title = tip;
    toggle.toggleAttribute('data-recording', busy);
    line.toggleAttribute('data-recording', busy);
    line.toggleAttribute('data-review', reviewing);
    const set = (e: HTMLElement, hide: boolean): void => { if (e.hidden !== hide) e.hidden = hide; };
    const range = stretch();
    if (range && (drawerOpen || doc.activeElement === killsBtn)) {
      if (drawer.contains(doc.activeElement) || doc.activeElement === killsBtn) focusOn(startBtn, toggle);
      drawerOpen = false;
    }
    for (const b of [first.box, last.box, startBtn, endBtn, clearBtn, sizeSel]) set(b, busy || reviewing);
    set(killsBtn, busy || reviewing || !!range);
    set(linkBtn, busy || reviewing || !o.directLink);
    linkBtn.disabled = !open || held() || !range;
    if (!linkBox.hidden && (!open || !range || o.directLink?.(range) !== url.value)) hideLink();
    set(recordBtn, reviewing);
    for (const b of [deleteBtn, downloadBtn]) set(b, !reviewing);
    set(drawer, !drawerOpen || busy || reviewing);
    if (killsBtn.getAttribute('aria-expanded') !== String(drawerOpen)) killsBtn.setAttribute('aria-expanded', String(drawerOpen));
    startBtn.disabled = first.input.disabled = !open || held();
    endBtn.disabled = last.input.disabled = !open || held();
    clearBtn.disabled = from === null && to === null;
    sizeSel.disabled = cannot !== null;
    recordBtn.disabled = busy ? finishing : !open || held() || cannot !== null || !range || tooLong();
    recordBtn.toggleAttribute('data-clip-stop', busy);
    const word = busy ? CLIP_WORDS.stop : cannot ? 'Export' : mime?.startsWith('video/mp4') ? CLIP_WORDS.record : 'WebM';
    const label = busy || cannot ? word : `Export ${word}`;
    if (recordBtn.getAttribute('aria-label') !== label) {
      recordBtn.setAttribute('aria-label', label);
      recordBtn.title = label;
      recordWord.textContent = word;
      recordBtn.replaceChildren(ico(busy ? 'stop' : 'video'), recordWord);
    }
    const ticked = selected.size;
    set(recordKills, ticked === 0);
    set(clearKills, ticked === 0);
    recordKills.disabled = !open || held() || cannot !== null;
    const many = CLIP_WORDS.recordKills(ticked);
    if (recordKillsWord.textContent !== many) recordKillsWord.textContent = many;
    timeline?.render(trimming, busy && taking?.marked ? taking.done : null);
    if (!opened) return;
    if (open) {
      showTime(first.input, from);
      showTime(last.input, to);
    }
    const span = c.span(), rate = hz();
    const at = (tick: number): string => clockText(tick - span.start, rate);
    const durationOnly = !busy && !note && !reviewing && open && cannot === null && !!o.directLink && !!range && !tooLong();
    status.toggleAttribute('data-duration', durationOnly);
    const words = busy ? (finishing ? CLIP_WORDS.saving : taking?.started ? CLIP_WORDS.recording(clockText(taking.done * taking.total, rate), clockText(taking.total, rate)) + (again ? ` · ${CLIP_WORDS.sizeOf(0).toLowerCase()}` : '') : again ? CLIP_WORDS.again : CLIP_WORDS.waiting)
      : note ? note.words
      : reviewing ? CLIP_WORDS.review
      : !open ? ''
      : cannot !== null ? cannot
      : o.directLink && !range ? 'Enter times or pick an event.'
      : o.directLink && range ? `${((range.end - range.start) / rate).toFixed(2)}s${tooLong() ? CLIP_WORDS.tooLong : ''}`
      : from !== null && to !== null ? CLIP_WORDS.ready(at(from), at(to), lengthWords((to - from) / rate)) + (tooLong() ? CLIP_WORDS.tooLong : '')
      : from !== null ? CLIP_WORDS.needEnd(at(from))
      : to !== null ? CLIP_WORDS.needStart(at(to))
      : CLIP_WORDS.none;
    if (status.textContent !== words) status.textContent = words;
  }

  function attach(rail: HTMLElement): void {
    if (timeline || disposed) return;
    timeline = mountClipTimeline(rail, {
      span: () => c.span(), window: () => zoom, hz,
      // the timeline's reading of the marks: one alone is its line, both are the stretch and its handles
      range: () => ({ start: from ?? NaN, end: to ?? NaN }),
      disabled: () => controller !== null || kept !== null || !on() || held(),
      change: (r) => { from = r.start; to = r.end; marksChanged(true); },
      preview: (tick) => {
        if (c.playing()) c.toggle();
        // Out is exclusive. Preview the last included tick while looping so a trim isn't an outside seek.
        c.seek(looping() && to === tick ? tick - 1 : tick);
      },
    });
    draw();
  }

  player.addEventListener('change', () => { selected.clear(); drawKills(); draw(); });
  round.addEventListener('change', () => { drawKills(); draw(); });
  fillFilters();
  drawKills();
  if (o.timeline) attach(o.timeline);
  draw();
  return {
    toggle, el: line, render, setOpen, attach,
    cancelDrag: () => timeline?.cancelDrag(),
    range: stretch, selectRange, shiftRange, looping, startTrim,
    setLoop(want, fromPoint) { if (!disposed && !controller && !kept) applyLoop(want, fromPoint); },
    trimming: () => trimming,
    window: () => zoom && { ...zoom },
    get busy() { return controller !== null; },
    get pending() { return kept !== null; },
    get open() { return opened; },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      applyLoop(false);
      controller?.abort();
      timeline?.dispose();
      drop();
      line.remove();
      toggle.remove();
    },
  };
}
