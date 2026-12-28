// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { CmdBytes, decodeEffectOp, decodeParticleSource, decodeWindCommand, parseAnimSets, ZCMD } from '../src/index';

/**
 * PARTICLE-WIND (LATER 2517; research 89 s25.1, s25.3) on the dev disc (`SOCOM_DISC`; skipped without it -- a skip,
 * never a pass): every map's `CZANIM.ZAR` and `MZANIM.ZAR` read through the archive and animation readers.
 *
 * - Every `PARTICLE_SOURCE` (27)'s decoded `wind` against an independent read of its bytes: the f32 at +0x94 under flag A
 *   0x80000, else 1.0 -- the source's default (`FUN_00328e90` D:L226262, its +0x40 set to 1.0; the matched source's
 *   `zparticle.h:403`).
 * - Frostfire (MP2): the M67's sources at the scope's weights, and how many of its 316 commands weigh anything.
 * - The default's reach: the flag-clear commands with a friction (the only ones whose 1.0 is ever read) -- every one a
 *   fire's smoke -- and the port's one simplification (a later command replaces a source's weight only when it carries a
 *   rate, `ParticleGeometry.emit`) never met on the disc (the review's findings 2 and 3).
 * - The `WIND` command (set 0 command 75): on two maps only, M51's and MP64's `MZANIM` `bugs_flying`, one each.
 */

const disc = process.env['SOCOM_DISC'];
const RUN = disc ? resolve(disc, 'RUN') : '';
const HAVE = RUN !== '' && existsSync(RUN);
const SKIP = HAVE ? '' : ' (SOCOM_DISC absent: skipped)';

interface Cmd { map: string; member: string; anim: string; name: string; set: number; cmd: number; bytes: Uint8Array; names: readonly string[] }

/** Every set-0 / set-2 command of every map's two animation archives (a map whose archive does not read is listed apart). */
function commands(): { all: Cmd[]; unread: string[] } {
  const all: Cmd[] = [], unread: string[] = [];
  for (const file of readdirSync(RUN).filter((f) => /\.zdb$/i.test(f)).sort()) {
    const bytes = new Uint8Array(readFileSync(resolve(RUN, file)));
    let toc;
    try { toc = parseZdb(bytes); } catch { unread.push(file); continue; }
    for (const member of ['CZANIM.ZAR', 'MZANIM.ZAR']) {
      let sets;
      try { sets = parseAnimSets(Zar.parse(zdbMember(bytes, toc, member))); } catch { unread.push(`${file} ${member}`); continue; }
      for (const set of sets.sets) for (const a of set.anims) for (const s of a.sequences) for (const c of s.commands) {
        all.push({ map: file.replace(/\.zdb$/i, ''), member, anim: a.name, name: c.set === 0 && c.cmd === ZCMD.PARTICLE_SOURCE ? a.names[c.bytes[0x0c]!] ?? '' : '', set: c.set, cmd: c.cmd, bytes: c.bytes, names: a.names });
      }
    }
  }
  return { all, unread };
}

const CMDS: { all: Cmd[]; unread: string[] } = HAVE ? commands() : { all: [], unread: [] };
const sources = CMDS.all.filter((c) => c.set === 0 && c.cmd === ZCMD.PARTICLE_SOURCE);
/** The weight read straight off the bytes, apart from the decoder. */
const raw = (b: Uint8Array): number => {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return (v.getUint32(4, true) & 0x80000) !== 0 ? v.getFloat32(0x94, true) : 1;
};

/**
 * A command's decoded weight. The decoder writes `wind` on every source (`ParticleSource.wind` is optional only for a
 * source built by hand): one it leaves undefined is a finding, failed here by name, never cast away.
 */
const weight = (s: Cmd): number => {
  const w = decodeParticleSource(new CmdBytes(s.bytes), s.names).wind;
  expect(w, `${s.map} ${s.anim} ${s.name}: the decoder wrote no wind`).toBeTypeOf('number');
  if (w === undefined) throw new Error(`${s.map} ${s.anim} ${s.name}: the decoder wrote no wind`);
  return w;
};

/** Flag A 0x80000 (the weight given) and the decoded friction (0 with flag A 0x40000 clear). */
const flaggedOf = (s: Cmd): boolean => (new DataView(s.bytes.buffer, s.bytes.byteOffset).getUint32(4, true) & 0x80000) !== 0;
const friction = (s: Cmd): number => decodeParticleSource(new CmdBytes(s.bytes), s.names).friction;

describe(`the wind weights over every map's animations${SKIP}`, () => {
  it.skipIf(!HAVE)('every PARTICLE_SOURCE decodes the weight its bytes hold: the f32 at +0x94 under flag A 0x80000, 1.0 with the flag clear', () => {
    expect(CMDS.unread.every((u) => /^APACHE/i.test(u))).toBe(true);    // the one archive with no animations
    expect(sources.length).toBeGreaterThan(10000);
    let flagged = 0;
    for (const s of sources) {
      expect(weight(s), `${s.map} ${s.anim} ${s.name}`).toBe(raw(s.bytes));
      if ((new DataView(s.bytes.buffer, s.bytes.byteOffset).getUint32(4, true) & 0x80000) !== 0) flagged++;
    }
    expect(flagged).toBeGreaterThan(9000);
  });

  it.skipIf(!HAVE)('Frostfire (MP2): the M67\'s lingering dust 1.0, its two clouds 0.7 and 0.3, its ground roll and fire puffs 0; 74 of 316 flagged weigh anything; of the 32 flag-clear, one has a friction', () => {
    const mp2 = sources.filter((s) => s.map === 'MP2');
    const w = (anim: string, name: string): number[] => mp2.filter((s) => s.anim === anim && s.name === name).map(weight);
    expect(w('dust_explode_long', 'grenade_dust_linger')).toEqual([1]);
    expect(w('dust_explode_long', 'grenade_dust_lingerL')).toEqual([1]);
    expect(w('bsmoke_explode_large', 'grenade_dust02')).toEqual([Math.fround(0.7)]);
    expect(w('bsmoke_explode_large', 'grenade_dust01')).toEqual([Math.fround(0.3)]);
    expect(w('bsmoke_explode_large', 'firepuff')).toEqual([0]);
    expect(w('dust_ground_roll', 'grenade_dust_ground')).toEqual([0]);
    expect(w('smoke_stream', 'large_smoke1')).toEqual([0.5]);
    expect(w('smoke_stream', 'large_smoke2')).toEqual([0.5]);
    expect(w('smoke_stream', 'small_smoke2')).toEqual([1.5]);
    expect(mp2).toHaveLength(316);
    const flaggedNonZero = mp2.filter((s) => (new DataView(s.bytes.buffer, s.bytes.byteOffset).getUint32(4, true) & 0x80000) !== 0 && raw(s.bytes) !== 0);
    const clear = mp2.filter((s) => (new DataView(s.bytes.buffer, s.bytes.byteOffset).getUint32(4, true) & 0x80000) === 0);
    expect(flaggedNonZero).toHaveLength(74);
    expect(clear).toHaveLength(32);
    // A flag-clear source's 1.0 is read only with a friction: 31 of the 32 have none, so their weight is never read.
    expect(clear.filter((s) => friction(s) !== 0).map((s) => `${s.anim}/${s.name}`)).toEqual(['med_fire_stay/med_smoke1']);
  });

  it.skipIf(!HAVE)('the default 1.0 is read on 37 flag-clear commands over the disc, every one a fire\'s smoke', () => {
    const read = sources.filter((s) => !flaggedOf(s) && friction(s) !== 0);
    const tally = new Map<string, number>();
    for (const s of read) tally.set(`${s.anim}/${s.name}`, (tally.get(`${s.anim}/${s.name}`) ?? 0) + 1);
    expect(read).toHaveLength(37);
    expect([...tally].sort()).toEqual([
      ['med_fire/med_smoke1', 1], ['med_fire_stay/med_smoke1', 34], ['window_fire/window_smoke1', 1], ['window_fire/window_smoke2', 1],
    ]);
    expect(read.filter((s) => s.anim !== 'med_fire_stay').map((s) => s.map)).toEqual(['MP73', 'MP73', 'MP73']);
  });

  it.skipIf(!HAVE)('the port\'s simplification is never met: no later rate-bearing flag-clear command after a flagged weight other than 1, no later flagged command without a rate', () => {
    // One source an animation and name (`ParticleGeometry.emit`'s key), its commands in the program's order. The port
    // takes a later command's whole configuration -- its weight with it -- only when the command carries a rate.
    const bySource = new Map<string, Cmd[]>();
    for (const s of sources) {
      const key = `${s.map}|${s.member}|${s.anim}|${s.name}`;
      bySource.set(key, [...(bySource.get(key) ?? []), s]);
    }
    let clearAfterOdd = 0, flaggedWithoutRate = 0;
    for (const list of bySource.values()) {
      const decoded = list.map((s) => decodeParticleSource(new CmdBytes(s.bytes), s.names));
      const odd = decoded.some((d) => (d.flagsA & 0x80000) !== 0 && d.wind !== 1);
      for (let i = 1; i < decoded.length; i++) {
        const d = decoded[i]!;
        if (odd && (d.flagsA & 0x80000) === 0 && d.interval !== null) clearAfterOdd++;
        if ((d.flagsA & 0x80000) !== 0 && d.interval === null) flaggedWithoutRate++;
      }
    }
    expect(bySource.size).toBeGreaterThan(5000);
    expect({ clearAfterOdd, flaggedWithoutRate }).toEqual({ clearAfterOdd: 0, flaggedWithoutRate: 0 });
  });

  it.skipIf(!HAVE)('WIND (set 0 command 75) is used twice on the disc: M51\'s and MP64\'s MZANIM bugs_flying, 68 bytes each, every setting given', () => {
    const wind = CMDS.all.filter((c) => c.set === 0 && c.cmd === ZCMD.WIND);
    expect(wind.map((c) => `${c.map} ${c.member} ${c.anim} ${c.bytes.length}`)).toEqual(['M51 MZANIM.ZAR bugs_flying 68', 'MP64 MZANIM.ZAR bugs_flying 68']);
    const [m51, mp64] = wind.map((c) => decodeEffectOp(c, c.names));
    for (const op of [m51, mp64]) {
      expect(op!.op).toBe('wind');
      const w = (op as { wind: ReturnType<typeof decodeWindCommand> }).wind;
      expect(w.flags).toBe(0x1ff);
      expect([w.azimuth, w.azimuthTime, w.zenith, w.zenithTime, w.speed, w.speedTime].map((v) => +v.toFixed(6))).toEqual([0.872665, 0.5, 0, 0.5, 5, 0.5]);
      expect([w.azimuthOffset, w.azimuthOffsetRate, w.speedOffset, w.speedOffsetRate]).toEqual([[-90, 90], 10, [-2, 2], 4]);
      expect(w.zenithOffsetRate).toBe(100);
    }
    expect((m51 as { wind: { zenithOffset: number[] } }).wind.zenithOffset).toEqual([0, 0]);
    expect((mp64 as { wind: { zenithOffset: number[] } }).wind.zenithOffset).toEqual([-10, 10]);
  });
});
