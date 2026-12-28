/** Browser-only synthetic proof surface: real clock, canvas, game-output tap and native video encoder. No disc or account. */
import { WebAudioOut } from '../../src/audio';
import { ReplayClock } from '../../src/replay/clock';
import { captureFrames } from '../../src/modern/replays/captureFrames';
import { canvasReplayCapture, exportReplayClips, type ReplayCaptureAsk } from '../../src/modern/replays/clipExport';
import { mountReplayClips } from '../../src/modern/replays/clips';
import type { ClipRange } from '../../src/modern/replays/clipHighlights';
import { mountTransport, type TransportClient } from '../../src/modern/replays/transport';
import type { ReplayRecord } from '../../../match/src/replay/format';
import type { LoadedSegment } from '../../src/replay/load';
import type { ReplaySeek } from '../../src/replay/replayClient';

const host = document.createElement('main'); host.style.cssText = 'max-width:1000px;margin:auto;color:#eee;font:14px system-ui'; document.body.append(host);
document.documentElement.dataset['console'] = '';
document.body.style.cssText = 'margin:0;background:#101820';
const title = document.createElement('h1'); title.textContent = 'Replay clips browser proof'; host.append(title);
const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 360; canvas.style.cssText = 'width:100%;display:block'; host.append(canvas);
const paint = canvas.getContext('2d')!;
const clock = new ReplayClock({ start: 0, end: 900, tickHz: 30, snaps: Array.from({ length: 901 }, (_, i) => i), now: () => performance.now() });
const records = [
  { kind: 'players', tick: 0, players: [{ id: 1, name: 'Alpha', team: 'seal', role: 'player', char: 0 }, { id: 2, name: 'Bravo', team: 'terrorist', role: 'player', char: 0 }] },
  { kind: 'event', tick: 0, event: { type: 'roundStart', round: 1 } },
  { kind: 'event', tick: 60, event: { type: 'kill', killer: 1, victim: 2, weapon: 'M4A1' } },
  { kind: 'event', tick: 300, event: { type: 'roundStart', round: 2 } },
  { kind: 'event', tick: 360, event: { type: 'kill', killer: 1, victim: 2, weapon: 'M60' } },
] as unknown as ReplayRecord[];
const seekers = new Set<(seek: ReplaySeek) => void>();
const seek = (tick: number): number => { const from = clock.tick(), to = clock.seek(tick); for (const l of seekers) l({ from, to, folded: true }); return to; };
const client: TransportClient = {
  state: 'open', ready: Promise.resolve(), segment: { header: { tickHz: 30 }, records } as LoadedSegment,
  toggle: () => clock.toggle(), step: n => clock.step(n), slower: () => clock.slower(), faster: () => clock.faster(), speed: n => clock.speed(n),
  seek, seekStart: () => seek(0), seekEnd: () => seek(900), playing: () => clock.playing, rate: () => clock.rate,
  serverTick: () => clock.tick(), span: () => ({ start: 0, end: 900 }), partial: () => false, ended: () => clock.atEnd(), held: () => false,
  on: () => () => {}, onSeek: l => { seekers.add(l); return () => { seekers.delete(l); }; }, advance: () => {}, roster: () => [], close: () => { clock.pause(); },
};
// The output as the page makes it (`GameAudio.unlockOn`, src/audio.ts): prepared at start, unlocked on every gesture. The
// context is not taken here: behind the audio gate (src/audioGate.ts, desktop Chromium) it is made only once the
// device has answered the gate's silent element, after a gesture -- `out.context()` at module load is null there.
const out = new WebAudioOut(); out.prepare();
for (const type of ['pointerdown', 'pointerup', 'keydown', 'touchend']) document.addEventListener(type, () => out.unlock(), { capture: true, passive: true });
/** The running context, asked for at the export's gesture and waited for (bounded); a named error, never a null read. */
async function gameContext(): Promise<AudioContext> {
  const until = performance.now() + 10000;
  for (;;) {
    out.unlock();
    const ctx = out.ready ? out.context() : null;
    if (ctx?.state === 'running') return ctx;
    if (performance.now() > until) throw new Error(`Game audio did not start for the clip proof (context: ${out.state}${out.resumeError ? `, ${out.resumeError}` : ''}).`);
    await new Promise<void>(r => setTimeout(r, 50));
  }
}
/** REPLAY-CLIPS size: the pixels the picture drew each time it was asked to grow (`ReplayCaptureAsk.grow`). */
const grown: number[][] = [];
/**
 * The viewer's part of a size asked, as a page given a larger window answers it: the synthetic picture drawn at the size
 * it is laid out at times the factor, until the release.
 */
function grow(factor: number): () => void {
  const was = { width: canvas.width, height: canvas.height }, shown = { width: canvas.clientWidth, height: canvas.clientHeight };
  canvas.width = Math.round(shown.width * factor); canvas.height = Math.round(shown.height * factor);
  grown.push([canvas.width, canvas.height]);
  return () => { canvas.width = was.width; canvas.height = was.height; };
}
// A synthetic game sound through the actual WebAudioOut master, not a microphone.
async function capture(ask?: ReplayCaptureAsk) {
  await gameContext();
  const samples = new Float32Array(48000 * 2);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.sin(2 * Math.PI * 440 * i / 48000) * .15;
  const voice = out.loop({ left: samples, right: samples, sendLeft: null, sendRight: null, sampleRate: 48000,
    voices: 1, samples: [0], peak: .15 });
  voice?.setGains(1, 1, 0);
  try {
    const source = await canvasReplayCapture(canvas, () => out.capture(), frames, ask ? { ...ask, grow } : undefined);
    return { ...source, dispose: () => { source.dispose(); voice?.stop(); } };
  } catch (e) { voice?.stop(); throw e; }
}
const frames = captureFrames();
// The clip line as the viewer mounts it: made first, its button among the bar's tools and its line under the band, then the
// band handed back; a recording holds every part of the bar but the line (its Stop).
const clips = mountReplayClips(document, { client, capture, persona: 'Alpha', map: 'Synthetic Replay',
  onBusy: busy => { for (const part of transport.el.children) if (part !== clips.el) (part as HTMLElement).inert = busy; },
});
const transport = mountTransport(host, client, { tools: [clips.toggle], line: clips.el }); host.append(transport.el);
clips.attach(transport.el.querySelector<HTMLElement>('[data-seek]')!);
function draw(): void {
  const tick = clock.tick(); paint.fillStyle = tick < 120 ? '#c62828' : tick < 300 ? '#00ff00' : '#1565c0'; paint.fillRect(0, 0, canvas.width, canvas.height);
  const k = canvas.width / 640;                               // the picture drawn to its own size, as a page draws to a larger window
  paint.fillStyle = '#fff'; paint.fillRect(((tick * 3) % 580) * k, 100 * k, 50 * k, 50 * k); paint.font = `${24 * k}px monospace`; paint.fillText(`Tick ${Math.floor(tick)}`, 20 * k, 50 * k);
  frames.drawn(); transport.render(); clips.render(); requestAnimationFrame(draw);
}
requestAnimationFrame(draw);
Object.assign(window, { clipHarness: { client, clips, capture, resize: (width: number, height: number) => { canvas.width = width; canvas.height = height; }, grown, picture: () => [canvas.width, canvas.height],
  export: (ranges: ClipRange[], signal: AbortSignal, height?: number) => exportReplayClips({ client, capture, ranges, signal, document, ...(height ? { height } : {}) }) } });
