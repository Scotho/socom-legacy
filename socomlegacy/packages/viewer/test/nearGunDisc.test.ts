import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { FsAssetSource } from '@s2u/archive/node';
import type { RenderedSound } from '@s2u/sound';
import { GameAudio, type AudioOut, type LoopHandle } from '../src/audio';
import { CAM_BACK } from '../src/cameraRig';
import { renderHost, workerRenderer, type RenderWorker } from '../src/offThreadRender';
import { soundFromDisc, type SoundData } from '../src/soundData';

/**
 * HS-084: "a player being shot close by sometimes hears no gun". Each multiplayer gun's own
 * close report as the disc's bank keys it (its instance limit, its tones' priorities: what the 48-voice budget weighs,
 * `../src/voiceBudget`), then the M4A1 SD and the RA-14 (`KBP OTs-14 Groza`) at 2, 5 and 8 m among other guns.
 */
const disc = process.env.SOCOM_DISC;
const present = Boolean(disc && existsSync(join(disc, 'RUN/SOUNDS/BNKSTORE.ZAR')) && existsSync(join(disc, 'RUN/MP2.ZDB')));
const listener = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const seeded = (s: number) => () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
/** A material byte whose step sounds (`audio.test.ts`'s `STONE`); the first runs used 4, which has no step sound. */
const STONE = 7;
const say = (line: string): void => { process.stdout.write(`HS084 ${line}\n`); };

class Out implements AudioOut {
  unlocked = true; state = 'running';
  plays: { sound: RenderedSound; at: number; cut: number | null }[] = [];
  constructor(readonly now: () => number) {}
  unlock(): void { /* open */ } setGain(): void { /* none */ } setReverb(): void { /* none */ } rampReverb(): void { /* none */ }
  play(sound: RenderedSound): { stop(): void } {
    const p = { sound, at: this.now(), cut: null as number | null };
    this.plays.push(p);
    return { stop: () => { p.cut ??= this.now(); } };
  }
  loop(): LoopHandle | null { return null; }
}

describe.skipIf(!present)('HS-084: the reports of near guns on MP2', () => {
  let held: SoundData | null = null;
  const data = async (): Promise<SoundData> => (held ??= await soundFromDisc(new FsAssetSource(disc!), 'RUN/MP2.ZDB', 'MP2'));
  const page = (d: SoundData, seed: number): { audio: GameAudio; out: Out; at(t: number): void } => {
    let t = 100;
    const out = new Out(() => t), audio = new GameAudio(out, seeded(seed), { now: () => t });
    audio.setData(d); audio.setListener(listener);
    return { audio, out, at: (x) => { t = 100 + x; audio.setListener(listener); } };
  };

  it('alone: every gun with a close sound reports at 2, 5 and 8 m', async () => {
    const d = await data(), { audio, out, at } = page(d, 1);
    let x = 0;
    const silent: string[] = [];
    for (const w of d.weapons.filter((g) => g.fireClose)) {
      const levels: string[] = [];
      for (const units of [20, 50, 80]) {
        at(x += 20);
        const n = out.plays.length;
        if (audio.onFire(w.name, [0, 0, -units]) !== w.fireClose || out.plays.length !== n + 1) { silent.push(`${w.name} at ${units}`); levels.push('NONE'); } else levels.push(out.plays.at(-1)!.sound.peak.toFixed(4));
      }
      const f = (audio as unknown as { find(n: string): { loaded: { bank: { sounds: { flags: number; instanceLimit: number; volGroup: number }[] } }; index: number } }).find(w.fireClose!);
      const s = f.loaded.bank.sounds[f.index]!;
      const tones = (out.plays.at(-1)!.sound.tones ?? []).map((q) => `${q.priority}/${q.flags}/${q.end.toFixed(2)}s`).join(' ');
      say(`alone ${w.name} ${w.fireClose} flags=${s.flags} limit=${s.instanceLimit} group=${s.volGroup} peak@2,5,8m=${levels.join(',')} tones(priority/flags/end)=${tones}`);
    }
    expect(silent).toEqual([]);
  }, 60_000);

  for (const [n, units] of [[2, 60], [4, 60], [8, 60], [4, 150], [8, 150]] as const) it(`among ${n} M4A1s full auto at ${units / 10} m: what is heard of each round`, async () => {
    const d = await data();
    for (const name of ['M4A1 SD', 'KBP OTs-14 Groza', 'M4A1']) {
      const { audio, out, at } = page(d, 7);
      let asked = 0, played = 0, cut = 0;
      const mine: Out['plays'] = [];
      for (let f = 0; f < 72; f++) {
        at(f / 60);
        for (let i = 0; i < n; i++) if ((f + i) % 6 === 0) { const a = (i * 2 * Math.PI) / n; audio.onFire('M4A1', [units * Math.sin(a), 0, units * Math.cos(a)]); }
        if (f >= 30 && f % 6 === 3) { asked++; if (audio.onFire(name, [0, 0, -[20, 50, 80][asked % 3]!])) { played++; mine.push(out.plays.at(-1)!); } }
      }
      for (const p of mine) if (p.cut !== null && p.cut - p.at < 0.1) cut++;
      say(`among ${n} at ${units}: ${name} played ${played}/${asked}, stopped within 0.1 s ${cut}, dropped ${JSON.stringify(audio.stats().dropped)}`);
    }
    expect(true).toBe(true);
  }, 60_000);

  /**
   * The moment of the hit and of the death, in the page's order (`../src/netPage`): the event's own voice first (`onHurt`,
   * `onDeath`), then in the next frame the queued shot (`drainShots`), its flight past the feet and the blood's sound.
   */
  for (const moment of ['hit', 'death'] as const) it(`the shot that brings a ${moment}: whether its report plays, and is stopped`, async () => {
    const d = await data();
    for (const others of [0, 4]) for (const name of ['M4A1 SD', 'KBP OTs-14 Groza']) for (const units of [20, 50, 80]) {
      const { audio, out, at } = page(d, 3);
      let mine: Out['plays'][number] | null = null, played = false, voice: string | null = null;
      for (let f = 0; f < 72; f++) {
        at(f / 60);
        for (let i = 0; i < others; i++) if ((f + i) % 6 === 0) { const a = (i * 2 * Math.PI) / others; audio.onFire('M4A1', [60 * Math.sin(a), 0, 60 * Math.cos(a)]); }
        if (f === 39) voice = moment === 'hit' ? audio.onHurt('seal', 0, [0, 0, 0]) : audio.onDeath(0, 'seal', 0, [0, 0, 0]);
        if (f !== 40) continue;
        played = audio.onFire(name, [0, 0, -units]) !== null;
        mine = played ? out.plays.at(-1)! : null;
        audio.onRoundPast([0, 0, -units], [0, 0, 5], [0, 0, 0]);
        audio.onAnimCallback('bullet_hit_person', [0, 0, 0]);
        audio.onFootstep(STONE, [0, 0, 0]);
      }
      say(`${moment} others=${others} ${name} at ${units}: voice ${voice ?? 'none'}, report ${played ? 'played' : 'NONE'}, stopped after ${mine?.cut == null ? 'never' : `${(mine.cut - mine.at).toFixed(2)} s`}, lasts ${mine ? (mine.sound.left.length / mine.sound.sampleRate).toFixed(2) : '-'} s`);
    }
    expect(true).toBe(true);
  }, 60_000);

  it('from the third-person camera, `CAM_BACK` behind the player: a shooter ahead of him and behind him, by the distance to the player', async () => {
    const d = await data();
    for (const name of ['M4A1 SD', 'KBP OTs-14 Groza']) for (const side of ['ahead', 'behind'] as const) {
      const row: string[] = [];
      for (const metres of [2, 5, 6, 7, 8, 9, 10, 11, 12]) {
        const { audio } = page(d, 5);
        // The listener is the camera at the origin, looking down -z: the player stands CAM_BACK ahead of it.
        const z = side === 'ahead' ? -(CAM_BACK + metres * 10) : -CAM_BACK + metres * 10;
        row.push(`${metres}m=${audio.onFire(name, [0, 0, z]) ?? 'silent'}/${audio.stats().recent.at(-1)?.vol ?? 0}`);
      }
      say(`camera ${name} shooter ${side}: ${row.join(' ')}`);
    }
    expect(CAM_BACK).toBe(28);
  }, 60_000);

  /**
   * The live page's way (SOUND-WORKER, since 2026-11-28): the same fight with every one-shot mixed by the worker's host
   * (`../src/offThreadRender`, joined here without a thread or a delay) against the mix at the call. A round is refused
   * when nothing reaches the output; its life is the time until the budget stops it, at most its own length.
   */
  for (const [n, units] of [[2, 60], [4, 60], [8, 60], [8, 150]] as const) it(`the worker's way, among ${n} M4A1s full auto at ${units / 10} m: a round is refused or cut no more than at the call`, async () => {
    const d = await data();
    const worse: string[] = [];
    for (const [name, places] of [['M4A1 SD', [20, 50, 80]], ['KBP OTs-14 Groza', [20, 50, 80]], ['KBP OTs-14 Groza', [120, 200, 300]]] as const) {
      const result = { call: { refused: 0, life: 0, steps: 0 }, worker: { refused: 0, life: 0, steps: 0 } };
      for (const way of ['call', 'worker'] as const) {
        const { audio, out, at } = page(d, 7);
        const seconds = new Map<Out['plays'][number], number>();
        const direct = out.play.bind(out);
        out.play = (sound) => { const h = direct(sound); seconds.set(out.plays.at(-1)!, sound.left.length / sound.sampleRate); return h; };
        let flush = (): void => { /* the mix at the call has none */ };
        if (way === 'worker') {
          const queue: (() => void)[] = [];
          const worker: RenderWorker = { onmessage: null, onerror: null, terminate: () => { /* none */ }, postMessage: (m) => { queue.push(() => host(m)); } };
          const host = renderHost((reply) => { queue.push(() => worker.onmessage?.({ data: reply })); }, seeded(11));
          audio.setOffThreadRenderer(workerRenderer(worker, () => 0));
          flush = () => { while (queue.length) queue.shift()!(); };
          flush();
        }
        const mine: Out['plays'] = [];
        let asked = 0, steps = 0, stepsHeard = 0;
        for (let f = 0; f < 150; f++) {
          at(f / 60);
          for (let i = 0; i < n; i++) if ((f + i) % 6 === 0) { const a = (i * 2 * Math.PI) / n; audio.onFire('M4A1', [units * Math.sin(a), 0, units * Math.cos(a)]); }
          flush();
          if (f % 20 === 7) { const had = out.plays.length; steps++; audio.onFootstep(STONE, [0, 0, 0]); flush(); if (out.plays.length > had) stepsHeard++; }
          if (f >= 30 && f < 90 && f % 6 === 3) {
            const had = out.plays.length;
            asked++; audio.onFire(name, [0, 0, -places[asked % 3]!]); flush();
            if (out.plays.length > had) mine.push(out.plays.at(-1)!); else result[way].refused++;
          }
        }
        const lives = mine.map((p) => Math.min(seconds.get(p)!, (p.cut ?? Infinity) - p.at)).sort((a, b) => a - b);
        result[way].life = lives[lives.length >> 1] ?? 0;
        expect(stepsHeard + audio.stats().dropped.voices, 'the steps are asked with a surface that sounds').toBeGreaterThan(0);
        result[way].steps = stepsHeard;
        say(`way=${way} among ${n} at ${units}: ${name} at ${places.join('/')}: refused ${result[way].refused}/${asked}, life shortest ${(lives[0] ?? 0).toFixed(2)} middle ${result[way].life.toFixed(2)} longest ${(lives.at(-1) ?? 0).toFixed(2)} s, own steps heard ${stepsHeard}/${steps}, dropped voices ${audio.stats().dropped.voices}`);
      }
      if (result.worker.refused > result.call.refused || result.worker.life < result.call.life * 0.8 || result.worker.steps < result.call.steps - 1) worse.push(`${name} at ${places.join('/')}: ${JSON.stringify(result)}`);
    }
    expect(worse).toEqual([]);
  }, 60_000);
});
