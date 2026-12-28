// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { parseAnimSets } from '@s2u/scene';
import { callbackPlays, commandVolume, missionSoundBlocks, soundHash, soundParams, soundScriptFromArchive, zanimSounds, type ZAnimPayload, type ZAnimPlay, type ZAnimSoundInfo } from '@s2u/sound';

/**
 * HS-207 (reading, pending review; research 81 section 16): a zAnim that plays a sound name again, on the disc's own maps.
 * The SOUND tick (`FUN_002659c0` D:L112317-112510) plays at each command, so `callbackPlays` keeps the repeats it dropped
 * before. Every line this file prints starts "HS207 ": each zAnim whose plays differ from the older rule (one play a name),
 * before and after; the `ONESHOT` of each sound a zAnim repeats; each command without flag 0x80 that is its name's first.
 * Asserted is only what the notes hold: the satchel's three plays (research 332), the two bases' five and the gates' one
 * (research 81 section 16). Dev-disc test: reads `SOCOM_DISC` (else `SOCOM_PC_ROOT`'s game/disc) and skips without it -- a
 * skip is said, never counted.
 */

const PC_ROOT = process.env.SOCOM_PC_ROOT;
const DISC = [process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : '', PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '']
  .find((d) => d && existsSync(join(d, 'RUN', 'MP51.ZDB')) && existsSync(join(d, 'RUN', 'SOUNDRDR.ZAR'))) ?? '';
const SKIP = DISC ? '' : ' -- SKIPPED: SOCOM_DISC / SOCOM_PC_ROOT with RUN/MP51.ZDB and RUN/SOUNDRDR.ZAR absent (no fixtures)';

const SATCHEL = 'satchel', BASES = ['destroy_seal_base', 'destroy_terrorist_base'], GATES = ['gate_openclose1', 'gate_openclose2'];
const bytes = (file: string): Uint8Array => new Uint8Array(readFileSync(join(DISC, 'RUN', file)));

interface Command { anim: string; sound: string; volume: number; at: number; flags: number; retunes: boolean }
/** Every sound command down a zAnim's starts, unfiltered, in `callbackPlays`' order. */
function commands(infos: ReadonlyMap<string, ZAnimSoundInfo>, name: string, base = 0, seen = new Set<string>(), depth = 0): Command[] {
  const info = infos.get(name);
  if (!info || seen.has(name) || depth > 8) return [];
  seen.add(name);
  return [
    ...info.sounds.map((s) => ({ anim: name, sound: s.sound, volume: commandVolume(s), at: base + (s.at ?? 0), flags: s.flags, retunes: s.retunes === true })),
    ...info.calls.flatMap((c, i) => commands(infos, c, base + (info.callsAt?.[i] ?? 0), seen, depth + 1)),
  ];
}
const firsts = (all: readonly Command[]): Command[] => all.filter((c, i) => all.findIndex((d) => d.sound === c.sound) === i);
const shown = (sound: string, at: number, volume: number): string => `${JSON.stringify(sound)}@${at.toFixed(3)}s v${Number(volume.toFixed(4))}`;

interface MapRead { map: string; plays: Map<string, ZAnimPlay[]>; all: Map<string, Command[]> }
let read: { maps: MapRead[]; failed: string[] } | null = null;
/** Every `RUN/*.ZDB` that holds zAnims, read once. */
function maps(): { maps: MapRead[]; failed: string[] } {
  if (read) return read;
  const out: MapRead[] = [], failed: string[] = [], script = soundScriptFromArchive(bytes('SOUNDRDR.ZAR'));
  for (const file of readdirSync(join(DISC, 'RUN')).filter((f) => /\.ZDB$/i.test(f)).sort()) {
    const map = file.replace(/\.ZDB$/i, ''), zdb = bytes(file);
    try {
      const toc = parseZdb(zdb);
      const zars = ['CZANIM.ZAR', 'MZANIM.ZAR'].map((m) => Zar.parse(zdbMember(zdb, toc, m)));
      const payload: ZAnimPayload = (set, anim, offset, length) => {
        for (const z of zars) {
          const key = z.find(`Anim_Sets/${set}/Animation_List/${anim}/Seq_Data`);
          if (key && offset + length <= key.size) return z.data(key).subarray(offset, offset + length);
        }
        return null;
      };
      const archives = zars.map((z) => parseAnimSets(z)), infos = zanimSounds(archives, payload);
      out.push({ map, plays: callbackPlays(archives, payload, held(script, map)), all: new Map([...infos.keys()].map((n) => [n, commands(infos, n)])) });
    } catch (e) { failed.push(`${map}: ${e instanceof Error ? e.message : String(e)}`); }
  }
  return read = { maps: out, failed };
}
const mp = (): MapRead[] => maps().maps.filter((m) => /^MP\d/i.test(m.map));

/** Lines said on several maps, once each with their maps. */
class Lines {
  private readonly by = new Map<string, string[]>();
  add(line: string, map: string): void { this.by.set(line, [...(this.by.get(line) ?? []), map]); }
  print(title: string): void {
    const lines = [...this.by].sort(([a], [b]) => (a < b ? -1 : 1)).map(([l, m]) => `HS207 ${title}: ${l} [${m.length}: ${m.join(' ')}]`);
    console.log(lines.length ? lines.join('\n') : `HS207 ${title}: none`);
  }
}

/** Each `sounds.rdr` SETS block that holds the name, with its `ONESHOT`. */
function oneShots(script: ReturnType<typeof soundScriptFromArchive>, sound: string): { block: string; oneShot: boolean }[] {
  return [...script].flatMap(([block, set]) => { const e = set.get(soundHash(sound)); return e ? [{ block, oneShot: e.oneShot }] : []; });
}
/** Not `ONESHOT` in the blocks of `sounds.rdr` the map uses, as the page asks it (`../src/soundData`). */
const held = (script: ReturnType<typeof soundScriptFromArchive>, map: string) => (sound: string): boolean => soundParams(script, missionSoundBlocks(map), sound)?.oneShot === false;
/** The names an animation's plays hold more than once. */
const repeated = (plays: readonly ZAnimPlay[]): string[] => [...new Set(plays.map((p) => p.sound).filter((s, i, a) => a.indexOf(s) !== i))];

describe.skipIf(!DISC)(`HS-207: a zAnim's repeated sound on the disc${SKIP}`, () => {
  it('prints every zAnim whose plays differ from one a name, the ONESHOT of each repeated sound, and each first command without 0x80', () => {
    const { maps: all, failed } = maps();
    console.log(`HS207 maps read: ${all.length} (${mp().length} MP)${failed.map((f) => `\nHS207 not read: ${f}`).join('')}`);
    const changed = new Lines(), retunes = new Lines(), sounds = new Lines();
    const script = soundScriptFromArchive(bytes('SOUNDRDR.ZAR'));
    for (const m of all) {
      const names = new Set<string>();
      for (const [name, cmds] of m.all) {
        const before = firsts(cmds).map((c) => shown(c.sound, c.at, c.volume)), after = (m.plays.get(name) ?? []).map((p) => shown(p.sound, p.delay ?? 0, p.volume));
        if (before.join() !== after.join()) changed.add(`${name} ${before.length} -> ${after.length} (${cmds.length} commands): before ${before.join(', ')}; after ${after.join(', ')}`, m.map);
        for (const s of repeated(m.plays.get(name) ?? [])) names.add(s);
        for (const c of firsts(cmds)) if (c.retunes) retunes.add(`${name}: ${shown(c.sound, c.at, c.volume)} flags 0x${c.flags.toString(16)} in ${c.anim}`, m.map);
      }
      for (const s of names) {
        const held = oneShots(script, s);
        sounds.add(`${JSON.stringify(s)} ${held.length ? held.map((h) => `${h.block}=${h.oneShot ? 'ONESHOT' : 'NOT ONESHOT'}`).join(' ') : 'in no SETS block'}`, m.map);
      }
    }
    changed.print('changed');
    sounds.print('repeated sound');
    retunes.print('first without 0x80');
    expect(mp().length, 'the MP maps read').toBeGreaterThan(0);
  }, 600_000);

  it("the satchel's three .MK138_SAT_CHRG at 0, 0.05 and 0.1 s, at volumes 1, 0.5 and 1 (research 332), on every MP map", () => {
    const volumes = new Lines();
    for (const m of mp()) {
      const plays = m.plays.get(SATCHEL) ?? [];
      volumes.add(plays.map((p) => shown(p.sound, p.delay ?? 0, p.volume)).join(', '), m.map);
      expect(plays.map((p) => [p.sound.trim(), Number((p.delay ?? 0).toFixed(4)), p.volume]), m.map).toEqual([['.MK138_SAT_CHRG', 0, 1], ['.MK138_SAT_CHRG', 0.05, 0.5], ['.MK138_SAT_CHRG', 0.1, 1]]);
    }
    volumes.print('satchel');
    expect(mp().length).toBeGreaterThan(0);
  }, 600_000);

  it("the two bases' five plays, on each MP map that has them", () => {
    for (const name of BASES) {
      const on = mp().filter((m) => m.all.has(name));
      expect(on.length, `${name}: on no MP map`).toBeGreaterThan(0);
      for (const m of on) expect(m.plays.get(name)?.length ?? 0, `${m.map} ${name}`).toBe(5);
    }
  }, 600_000);

  it("the gates' .SWITCH_SMALL, in both arms of one IF, is one play", () => {
    for (const name of GATES) {
      const on = mp().filter((m) => m.all.has(name));
      expect(on.length, `${name}: on no MP map`).toBeGreaterThan(0);
      for (const m of on) expect((m.plays.get(name) ?? []).filter((p) => p.sound.trim() === '.SWITCH_SMALL').length, `${m.map} ${name}`).toBe(1);
    }
  }, 600_000);

  it('no MP map starts a sound that is not ONESHOT again in one animation at a later moment: the original stops the first there, which the page does not model (CALLBACK_HELD_REPEAT_READING)', () => {
    const script = soundScriptFromArchive(bytes('SOUNDRDR.ZAR')), wrong = new Set<string>();
    let repeats = 0;
    for (const m of mp()) for (const [name, cmds] of m.all) {
      const starts = cmds.filter((c) => !c.retunes);
      repeats += starts.length - new Set(starts.map((c) => c.sound)).size;
      starts.forEach((c, i) => {
        if (held(script, m.map)(c.sound) && starts.slice(i + 1).some((d) => d.sound === c.sound && d.anim === c.anim && d.at !== c.at)) wrong.add(`${m.map} ${name} ${c.anim} ${c.sound}`);
      });
    }
    expect(repeats, 'no repeated sound found').toBeGreaterThan(0);
    expect([...wrong]).toEqual([]);
  }, 600_000);
});
