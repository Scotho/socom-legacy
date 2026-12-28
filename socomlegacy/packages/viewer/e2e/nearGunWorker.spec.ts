import { expect, test } from '@playwright/test';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unlockAudioWithoutLock } from './audioUnlock';
import type {} from '../src/hook';

/**
 * HS-084 (product track, a measurement -- no game behaviour changes): one big fight's shots and footsteps through the
 * real page's sound output, with the one-shots mixed by the page's worker (`../src/offThreadRender`, as players have it)
 * and with that worker refused (each mixed at its call, as before 2026-11-28). The shots are asked of the page's own
 * `GameAudio` at the times and places of the disc test's fight (`../test/nearGunDisc.test.ts`), so no player is on the
 * map: what is counted is the sound path after the server's message, not the message's way to it. A play is "lost" when
 * no source starts for it, "cut" when its source is stopped before its own end. Prints `HS084 browser` lines. Each
 * way then records ten seconds of the page's own output (`hs084-<way>.webm`, a test output holding the
 * game's sounds: never committed), the same fight each time -- eight M4A1s, the RA-14 5 m ahead, a step three times a second.
 * About two minutes, and it asserts little: it runs only on request, `S2U_NEAR_GUN=1`.
 */
const MAPS = fileURLToPath(new URL('../../../public/maps', import.meta.url));
/** A material byte whose step sounds (`../test/audio.test.ts`). */
const STONE = 7;
test.skip(!process.env['S2U_NEAR_GUN'], 'a measurement, run on request: S2U_NEAR_GUN=1');
test.skip(!existsSync(join(MAPS, 'RUN', 'MP2.ZDB')), 'maps absent: extract them with npm run extract-maps');

interface Count { asked: number; lost: number; cut: number; heard: number[] }
type Result = Record<'gun' | 'others' | 'steps', Count> & { worker: boolean; dropped: Record<string, number>; frames: number };

for (const way of ['worker', 'call'] as const) test(`a big fight, one-shots mixed by the ${way}`, async ({ page }, info) => {
  await page.addInitScript((refuse) => {
    const w = window as unknown as { __sources: { at: number; seconds: number; stop: number | null }[]; __renderWorkers: number };
    w.__sources = []; w.__renderWorkers = 0;
    const Real = window.Worker;
    window.Worker = class extends Real {
      constructor(url: string | URL, options?: WorkerOptions) {
        if (String(url).includes('soundRenderWorker')) { if (refuse) throw new Error('refused by the measurement'); w.__renderWorkers++; }
        super(url, options);
      }
    };
    const proto = AudioBufferSourceNode.prototype, start = proto.start, stop = proto.stop;
    const known = new WeakMap<AudioBufferSourceNode, { at: number; seconds: number; stop: number | null }>();
    proto.start = function (this: AudioBufferSourceNode, ...a: [number?, number?, number?]) {
      const rec = { at: this.context.currentTime, seconds: a[2] ?? this.buffer?.duration ?? 0, stop: null as number | null };
      if (!this.loop) { known.set(this, rec); w.__sources.push(rec); (window as unknown as { __played?: BaseAudioContext }).__played = this.context; }
      return start.apply(this, a as [number]);
    };
    // The recording: whatever is joined to the context's speakers is joined to a recorder too.
    const join = AudioNode.prototype.connect as (this: AudioNode, ...a: unknown[]) => unknown;
    (AudioNode.prototype as unknown as { connect: unknown }).connect = function (this: AudioNode, ...a: unknown[]) {
      const to = a[0];
      if (to instanceof AudioDestinationNode && this.context instanceof AudioContext) {
        const h = window as unknown as { __taps?: MediaStreamAudioDestinationNode[] }, taps = h.__taps ??= [], context = this.context;
        let tap = taps.find((x) => x.context === context);
        if (!tap) taps.push(tap = context.createMediaStreamDestination());
        join.call(this, tap);
      }
      return join.apply(this, a);
    };
    proto.stop = function (this: AudioBufferSourceNode, ...a: [number?]) {
      const rec = known.get(this);
      if (rec) rec.stop ??= Math.max(this.context.currentTime, a[0] ?? 0);
      return stop.apply(this, a as [number]);
    };
  }, way === 'call');
  await page.goto('/testroom?map=MP2&mode=play&fly&devmode');
  await page.waitForFunction(() => document.getElementById('loading')?.hidden === true && (window.__viewer?.audio?.()?.banks.length ?? 0) > 0, undefined, { timeout: 150_000 });
  await unlockAudioWithoutLock(page);
  await page.waitForTimeout(1500);
  // The page's module as this spec imports it is the page's own instance, its ear placed by a drawn frame.
  await page.waitForFunction(async () => {
    const { gameAudio } = await import(/* @vite-ignore */ '/src/audio.ts' as string) as typeof import('../src/audio');
    return gameAudio.stats().banks.length > 0 && (gameAudio as unknown as { listener: unknown }).listener !== null;
  }, undefined, { timeout: 30_000 });
  for (const [n, units] of [[4, 60], [8, 60], [8, 150]] as const) for (const [name, place] of [['KBP OTs-14 Groza', 50], ['KBP OTs-14 Groza', 200], ['M4A1 SD', 50]] as const) {
    const r = await page.evaluate(async ({ n, units, name, place, STONE }): Promise<Result> => {
      type Src = { at: number; seconds: number; stop: number | null };
      const w = window as unknown as { __sources: Src[]; __renderWorkers: number };
      const { gameAudio } = await import(/* @vite-ignore */ '/src/audio.ts' as string) as typeof import('../src/audio');
      const listener = (gameAudio as unknown as { listener: ArrayLike<number> }).listener;
      const m = Array.from(listener), at = (right: number, back: number): [number, number, number] =>
        [m[12]! + m[0]! * right + m[8]! * back, m[13]! + m[1]! * right + m[9]! * back, m[14]! + m[2]! * right + m[10]! * back];
      const count = (): Count => ({ asked: 0, lost: 0, cut: 0, heard: [] });
      const out = { gun: count(), others: count(), steps: count() };
      const before = { ...gameAudio.stats().dropped } as Record<string, number>;
      // Each play claims the source started inside its own call, or inside the worker's answer to that call, so the map's
      // own ambience never counts.
      const plays: { kind: 'gun' | 'others' | 'steps'; src: Src | null }[] = [];
      let current: (typeof plays)[number] | null = null;
      const claim = (entry: (typeof plays)[number], run: () => void): void => {
        const had = w.__sources.length;
        run();
        if (w.__sources.length > had) entry.src = w.__sources[had]!;
      };
      type Render = (request: unknown, done: (sound: unknown) => void) => boolean;
      const off = (gameAudio as unknown as { offThread: { render: Render } | null }).offThread, render = off?.render.bind(off);
      if (off && render) off.render = (request, done) => {
        const entry = current;
        return render(request, entry ? (sound) => { claim(entry, () => done(sound)); } : done);
      };
      const ask = (kind: 'gun' | 'others' | 'steps', play: () => void): void => {
        const entry = { kind, src: null };
        plays.push(entry); current = entry;
        try { claim(entry, play); } finally { current = null; }
      };
      let frames = 0;
      const t0 = performance.now(), next = { others: 0, gun: 0, step: 0 };
      await new Promise<void>((done) => {
        const tick = (): void => {
          const t = (performance.now() - t0) / 1000;
          frames++;
          while (next.others / (10 * n) < Math.min(t, 3)) { const a = ((next.others % n) * 2 * Math.PI) / n; next.others++; ask('others', () => gameAudio.onFire('M4A1', at(units * Math.sin(a), units * Math.cos(a)))); }
          while (0.5 + next.gun / 10 < Math.min(t, 2.5)) { next.gun++; ask('gun', () => gameAudio.onFire(name, at(0, -place))); }
          while (next.step / 3 < Math.min(t, 3)) { next.step++; ask('steps', () => gameAudio.onFootstep(STONE, at(0, -10))); }
          if (t < 3.2) requestAnimationFrame(tick); else done();
        };
        tick();
      });
      await new Promise((done) => { setTimeout(done, 3000); });
      if (off && render) off.render = render;
      for (const { kind, src } of plays) {
        const c = out[kind];
        c.asked++;
        if (!src) { c.lost++; c.heard.push(0); continue; }
        const life = src.stop === null ? src.seconds : Math.min(src.seconds, src.stop - src.at);
        if (life < src.seconds - 0.03) c.cut++;
        c.heard.push(life);
      }
      const after = gameAudio.stats().dropped as unknown as Record<string, number>;
      return { ...out, worker: w.__renderWorkers > 0, frames, dropped: Object.fromEntries(Object.keys(after).map((k) => [k, after[k]! - (before[k] ?? 0)])) };
    }, { n, units, name, place, STONE });
    const line = (c: Count): string => { const h = [...c.heard].sort((a, b) => a - b); return `asked ${c.asked} lost ${c.lost} cut ${c.cut} middle ${(h[h.length >> 1] ?? 0).toFixed(2)} s`; };
    console.log(`HS084 browser way=${way} rifles=${n} at ${units}, ${name} at ${place}: gun ${line(r.gun)} | rifles ${line(r.others)} | steps ${line(r.steps)} | frames ${r.frames} dropped ${JSON.stringify(r.dropped)}`);
    expect(r.worker, 'the page mixes the way this case names').toBe(way === 'worker');
    expect(r.gun.asked).toBe(20);
  }
  const recorded = await page.evaluate(async (STONE): Promise<string | null> => {
    // The context the fights above sounded on (the page may hold another, the voice chat's).
    const h = window as unknown as { __taps?: MediaStreamAudioDestinationNode[]; __played?: BaseAudioContext }, tap = h.__taps?.find((x) => x.context === h.__played);
    if (!tap) return null;
    const { gameAudio } = await import(/* @vite-ignore */ '/src/audio.ts' as string) as typeof import('../src/audio');
    const m = Array.from((gameAudio as unknown as { listener: ArrayLike<number> }).listener);
    const at = (right: number, back: number): [number, number, number] =>
      [m[12]! + m[0]! * right + m[8]! * back, m[13]! + m[1]! * right + m[9]! * back, m[14]! + m[2]! * right + m[10]! * back];
    const parts: Blob[] = [], recorder = new MediaRecorder(tap.stream, { audioBitsPerSecond: 192_000 });
    recorder.ondataavailable = (e) => { parts.push(e.data); };
    const ended = new Promise((done) => { recorder.onstop = done; });
    recorder.start();
    const t0 = performance.now(), next = { others: 0, gun: 0, step: 0 };
    await new Promise<void>((done) => {
      const tick = (): void => {
        const t = (performance.now() - t0) / 1000;
        // The RA-14 alone for the first second and a half, then in the fight, in bursts of six with a pause between.
        while (1.5 + next.others / 80 < Math.min(t, 9)) { const a = ((next.others % 8) * 2 * Math.PI) / 8; next.others++; gameAudio.onFire('M4A1', at(60 * Math.sin(a), 60 * Math.cos(a))); }
        while (0.2 + next.gun / 10 < Math.min(t, 9)) { if (next.gun % 12 < 6) gameAudio.onFire('KBP OTs-14 Groza', at(0, -50)); next.gun++; }
        while (next.step / 3 < Math.min(t, 9)) { next.step++; gameAudio.onFootstep(STONE, at(0, -10)); }
        if (t < 10) requestAnimationFrame(tick); else done();
      };
      tick();
    });
    recorder.stop();
    await ended;
    const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
    let text = '';
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(text);
  }, STONE);
  expect(recorded, 'the page joined its output to the speakers, and so to the recorder').not.toBeNull();
  const file = info.outputPath(`hs084-${way}.webm`);
  writeFileSync(file, Buffer.from(recorded!, 'base64'));
  console.log(`HS084 browser recording way=${way}: ${file}, ${Math.round(recorded!.length * 0.75)} bytes`);
});
