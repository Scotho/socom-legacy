import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { decodeEffectProgram, MOTION, parseAnimSets, type EffectOp, type EffectProgram } from '@s2u/scene';

/**
 * OBJECT-MOTION CENSUS (R364, the owner's "Full rotors and object motion commands", 2026-12-01; reading, pending review):
 * every object-motion command in every map's own scripts (`RUN/<map>.ZDB` : `MZANIM.ZAR`) -- command 21 OBJECT_MOTION
 * (`@s2u/scene` `effectMotion.ts`), 22 OBJECT_MOTION_FROM_TO (`fromTo`), 19 OBJECT_ROTATE_STATE / 18 OBJECT_TRANSLATE_STATE,
 * 26 OBJECT_MOTION_SI_SCRIPT -- with its animation, the animation's activation flags, the node it moves and its flags.
 * Command 21's KIND, by its flags (`MOTION`): a FLIGHT (a launch, 0x8 or 0x10), a SPIN (0x100 angular, no launch), a
 * TUMBLE or ROLL without a launch, or OTHER. Where `S2U_CENSUS_OUT` names a file the whole census is written there as
 * JSON (the read's input); the pins below hold the census's spin size (489 launch-free spins on 33 maps, 497 rows with 0x100)
 * and the rotors.
 */
const DISC = process.env['SOCOM_DISC'] && existsSync(resolve(process.env['SOCOM_DISC'], 'RUN')) ? process.env['SOCOM_DISC'] : null;

type Row = { map: string; anim: string; activation: number; cmd: number; kind: string; node: string; flags: string; detail: Record<string, unknown> };

const nodeName = (p: EffectProgram, n: number): string =>
  n === -7 || n === 0xf9 ? '<root:' + (p.nodes[p.root] ?? '?') + '>' : n === -6 || n === 0xfa ? '<caller>' : n === 0 ? '<none>' : p.nodes[n] ?? `<ref ${n}>`;

export function motionKind(flags: number): string {
  if ((flags & (MOTION.FIXED_LAUNCH | MOTION.RANDOM_LAUNCH)) !== 0) return 'flight';
  if ((flags & MOTION.ANGULAR) !== 0) return 'spin';
  if ((flags & (MOTION.TUMBLE | MOTION.ROLL)) !== 0) return 'tumble';
  return 'other';
}

function rowsOf(map: string, p: EffectProgram): Row[] {
  const out: Row[] = [];
  const hex = (n: number) => '0x' + n.toString(16);
  const push = (cmd: number, kind: string, node: number, flags: number, detail: Record<string, unknown>) =>
    out.push({ map, anim: p.name, activation: p.flags & 0xff, cmd, kind, node: nodeName(p, node), flags: hex(flags), detail });
  for (const s of p.sequences) for (const o of s.ops as EffectOp[]) {
    if (o.op === 'motion') {
      const m = o.motion;
      // R366's condition: whether the program ever turns the moved node off, or fades it (a flight's part comes to rest
      // drawn unless it does).
      const all = p.sequences.flatMap((q) => q.ops as EffectOp[]);
      const turnsOff = all.some((x) => x.op === 'active' && !x.on && x.node === m.node);
      const fades = all.some((x) => x.op === 'opacity' && x.node === m.node);
      push(21, motionKind(m.flags), m.node, m.flags, {
        lifetime: m.lifetime, angular: m.angular, tumble: m.tumble, launch: m.launch, gravityScale: m.gravityScale, frame: m.frame,
        // LATER 1952 M3 / M11: what a frame-0 fixed launch flies (+0x24 / +0x30) and the +0x7a block.
        fixedVelocity: m.fixedVelocity, fixedAccel: m.fixedAccel, direction: m.direction, extra: m.extra,
        turnsOff, fades,
      });
    } else if (o.op === 'fromTo') push(22, 'fromTo', o.node, o.flags, { seconds: o.seconds });
    else if (o.op === 'rotate') push(19, 'rotate', o.node, o.flags, { xyz: o.xyz });
    else if (o.op === 'translate') push(18, 'translate', o.node, o.flags, { xyz: o.xyz });
    else if (o.op === 'siScript') push(26, 'siScript', o.subs[0]?.node ?? 0, 0, { subs: o.subs.length });
  }
  return out;
}

describe.skipIf(!DISC)(`object-motion census over every map's scripts${DISC ? '' : ' (no SOCOM_DISC: skipped)'}`, () => {
  it('counts every object-motion command per map and kind (written to S2U_CENSUS_OUT when set)', () => {
    const maps = readdirSync(resolve(DISC!, 'RUN')).filter((f) => /^[A-Z]+\d+\.ZDB$/i.test(f)).map((f) => f.replace(/\.ZDB$/i, '')).sort();
    const rows: Row[] = [];
    const missing: string[] = [];
    for (const map of maps) {
      const bytes = new Uint8Array(readFileSync(resolve(DISC!, `RUN/${map}.ZDB`)));
      const toc = parseZdb(bytes);
      let zar: Uint8Array;
      try { zar = zdbMember(bytes, toc, 'MZANIM.ZAR'); } catch { missing.push(map); continue; }
      for (const set of parseAnimSets(Zar.parse(zar)).sets) for (const a of set.anims) rows.push(...rowsOf(map, decodeEffectProgram(a)));
    }
    const tally: Record<string, number> = {};
    for (const r of rows) { const k = `${r.cmd} ${r.kind}`; tally[k] = (tally[k] ?? 0) + 1; }
    const byMap: Record<string, Record<string, number>> = {};
    for (const r of rows) { const m = (byMap[r.map] ??= {}); const k = `${r.cmd} ${r.kind}`; m[k] = (m[k] ?? 0) + 1; }
    const summary = { maps: maps.length, missing, rows: rows.length, tally, byMap };
    if (process.env['S2U_CENSUS_OUT']) writeFileSync(process.env['S2U_CENSUS_OUT'], JSON.stringify({ summary, rows }, null, 1));
    console.log('OBJECT-MOTION-CENSUS ' + JSON.stringify(summary));
    expect(maps.length).toBeGreaterThan(0);
    const spins = rows.filter((r) => r.cmd === 21 && r.kind === 'spin');
    expect(spins.length, 'launch-free spins').toBe(489);
    expect(new Set(spins.map((r) => r.map)).size, 'maps with a spin').toBe(33);
    expect(rows.filter((r) => r.cmd === 21 && (parseInt(r.flags, 16) & 0x100) !== 0).length, 'rows with 0x100').toBe(497);
    // The rotors (research 237 s8): MP52 / MP53 / MP82's chopper_blades spin mainrotor and tailrotor at 57.596.
    for (const map of ['MP52', 'MP53', 'MP82']) {
      const spins = rows.filter((r) => r.map === map && r.anim === 'chopper_blades' && r.cmd === 21).map((r) => `${r.kind} ${r.node}`);
      expect(spins, map).toEqual(['spin mainrotor', 'spin tailrotor']);
    }
  }, 600_000);
});
