import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FsAssetSource } from '@s2u/archive/node';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { decodeEffectProgram, MOTION, parseAnimSets } from '@s2u/scene';
import { loadMap } from '../src/loadMap';
import { under } from '../src/mapMeta';

/**
 * R370 (seat-maps; a census, reading): how each node a launch-free command-21 spin names (`OBJECT_MOTION_SPIN_READING`) is
 * DRAWN on every map -- as its own placed part (a prop or library placement whose path is at or under the node: the spin
 * turns it, `WorldView.moveNode`) or inside the map's merged world geometry (no part of its own: the drawing stays still,
 * `WORLD_GEOMETRY_SPIN_PLACEHOLDER`). `camera_effects` and the cranes' `swingplate` are not spun by the world. Written to
 * `S2U_CENSUS_OUT` when set; the pins hold the Pave Hawk's rotors as parts on MP52 / MP53 / MP82.
 */
const DISC = process.env['SOCOM_DISC'] && existsSync(resolve(process.env['SOCOM_DISC'], 'RUN')) ? process.env['SOCOM_DISC'] : null;

function spun(stem: string): Set<string> {
  const bytes = new Uint8Array(readFileSync(resolve(DISC!, `RUN/${stem}.ZDB`)));
  const out = new Set<string>();
  let zar: Uint8Array;
  try { zar = zdbMember(bytes, parseZdb(bytes), 'MZANIM.ZAR'); } catch { return out; }
  for (const a of parseAnimSets(Zar.parse(zar)).sets.flatMap((x) => x.anims)) {
    const p = decodeEffectProgram(a);
    for (const q of p.sequences) for (const o of q.ops) {
      if (o.op !== 'motion' || (o.motion.flags & MOTION.ANGULAR) === 0) continue;
      if ((o.motion.flags & (MOTION.FIXED_LAUNCH | MOTION.RANDOM_LAUNCH | MOTION.CALLER_VELOCITY)) !== 0) continue;
      const n = p.nodes[o.motion.node === -7 ? p.root : o.motion.node];
      if (n && n !== 'NA' && n.toLowerCase() !== 'camera_effects' && n.toLowerCase() !== 'swingplate') out.add(n.toLowerCase());
    }
  }
  return out;
}
/** The programs holding a forever spin (0x100 without 0x1, no launch). */
function forever(stem: string): Set<string> {
  const bytes = new Uint8Array(readFileSync(resolve(DISC!, `RUN/${stem}.ZDB`)));
  const out = new Set<string>();
  let zar: Uint8Array;
  try { zar = zdbMember(bytes, parseZdb(bytes), 'MZANIM.ZAR'); } catch { return out; }
  for (const a of parseAnimSets(Zar.parse(zar)).sets.flatMap((x) => x.anims)) {
    const p = decodeEffectProgram(a);
    if (p.sequences.some((q) => q.ops.some((o) => o.op === 'motion' && (o.motion.flags & MOTION.ANGULAR) !== 0 && (o.motion.flags & 1) === 0
      && (o.motion.flags & (MOTION.FIXED_LAUNCH | MOTION.RANDOM_LAUNCH | MOTION.CALLER_VELOCITY)) === 0))) out.add(p.name.toLowerCase());
  }
  return out;
}
const leaf = (path: string): string => path.split('/').pop()!.split('=').pop()!.toLowerCase();

describe.skipIf(!DISC)(`R370: each spun node drawn as its own part or inside the world geometry${DISC ? '' : ' (no SOCOM_DISC: skipped)'}`, () => {
  it('every map: spun node paths classed part / world (written to S2U_CENSUS_OUT)', async () => {
    const maps = readdirSync(resolve(DISC!, 'RUN')).filter((f) => /^[A-Z]+\d+\.ZDB$/i.test(f)).map((f) => f.replace(/\.ZDB$/i, '')).sort();
    const rows: { map: string; path: string; drawnAs: 'part' | 'world' }[] = [];
    const actionHolds: string[] = [];
    for (const map of maps) {
      const names = spun(map);
      if (names.size === 0) continue;
      const loaded = await loadMap(new FsAssetSource(DISC!), `RUN/${map}.ZDB`);
      const partPaths = loaded.props.flatMap((p) => (p.paths ?? []).filter((x): x is string => !!x));
      const nodes = [...new Set((loaded.meta?.instances ?? []).map((i) => i.path).filter((p) => names.has(leaf(p))))];
      for (const path of nodes) rows.push({ map, path, drawnAs: partPaths.some((x) => under(x, path)) ? 'part' : 'world' });
      // F6 (step 1's review): the framing itself, on the joined meta the page reads.
      const frames = loaded.meta?.motion?.frames;
      if (map === 'MP52') expect(frames?.has('worldmodel/chopper1/pavehawk=pavehawk/rot/mainrotor'), 'MP52 mainrotor framed').toBe(true);
      if (map === 'MP81') expect([...(frames?.keys() ?? [])].some((p) => leaf(p) === 'swingplate'), 'MP81 swingplate never framed').toBe(false);
      // F10: an action's own program that holds a forever spin (0x100 without 0x1) refuses a second use while it runs.
      const holds = forever(map);
      for (const a of loaded.meta?.actions ?? []) for (const name of a.anims) if (holds.has(name.toLowerCase())) actionHolds.push(`${map}:${name}`);
    }
    const world = rows.filter((r) => r.drawnAs === 'world');
    const summary = { actionHolds, rows: rows.length, parts: rows.length - world.length, world: world.length, worldByMap: Object.fromEntries([...new Set(world.map((r) => r.map))].map((m) => [m, world.filter((r) => r.map === m).map((r) => r.path)])) };
    if (process.env['S2U_CENSUS_OUT']) writeFileSync(process.env['S2U_CENSUS_OUT'], JSON.stringify({ summary, rows }, null, 1));
    console.log('SPIN-DRAWN-AS ' + JSON.stringify(summary));
    for (const map of ['MP52', 'MP53', 'MP82']) {
      const rotors = rows.filter((r) => r.map === map && /\/(main|tail)rotor$/.test(r.path));
      expect(rotors.length, map).toBeGreaterThan(0);
      expect(rotors.every((r) => r.drawnAs === 'part'), `${map}: ${JSON.stringify(rotors)}`).toBe(true);
    }
  }, 1_200_000);
});
