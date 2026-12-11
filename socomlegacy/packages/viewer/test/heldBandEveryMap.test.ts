import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { WEAPON_MEMBERS, flattenScene, parseLodObject, visualBand, weaponLibrary, type LodBand, type SceneNode } from '@s2u/scene';

/**
 * seat-door's PWF on 2e464a52cd / R634 (2): the capture (JACKHAMMER-BAND-r0004) settled the STEP for one weapon on one map,
 * so the withdrawn fade reading needs every held band checked: on EVERY served map, every weapon node whose visuals carry
 * a band, resolved against THAT map's `LOD_Object` -- does any band a weapon uses RAMP (nearFade or farFade a range, not
 * one number)? None may (else the named gap returns for that node). It prints, for the note (VISUALSEL F1 / F4): the
 * weapon nodes with two bands across every model (not only the seven of weaponLodBand.test), and the nodes whose
 * banded visuals have NO far copy (only a band that ends at 60 u). A disc test on the served tree; skipped, and said,
 * without it.
 */
const here = dirname(fileURLToPath(import.meta.url));
const RUN = resolve(here, '../../../public/maps/RUN');
const maps = existsSync(RUN) ? readdirSync(RUN).filter((f) => /\.ZDB$/i.test(f)).sort() : [];
const ramps = (b: LodBand) => b.nearFade[0] !== b.nearFade[1] || b.farFade[0] !== b.farFade[1];

describe.skipIf(maps.length === 0)(`held bands on every map${maps.length ? '' : ' (no served tree: skipped)'}`, () => {
  it('no band a weapon node uses ramps, on any map; prints the two-band and near-only nodes', () => {
    const ramped: string[] = [], unread: string[] = [], twoBand = new Set<string>(), nearOnly = new Set<string>();
    let checked = 0;
    for (const file of maps) {
      const bytes = new Uint8Array(readFileSync(resolve(RUN, file)));
      const toc = parseZdb(bytes);
      const stem = file.replace(/\.ZDB$/i, '');
      let table: LodBand[] = [];
      try { const zed = Zar.parse(zdbMember(bytes, toc, `${stem}.ZED`)); const key = zed.find('LOD_Object'); table = key ? parseLodObject(zed.data(key)) : []; } catch (e) { unread.push(`${stem}: LOD_Object unreadable (${String(e)})`); }
      let lib;
      try { lib = weaponLibrary(Zar.parse(zdbMember(bytes, toc, WEAPON_MEMBERS.geo)), Zar.parse(zdbMember(bytes, toc, WEAPON_MEMBERS.mdl))); } catch { continue; }
      // Every visual-bearing NODE of every weapon, as decodeWeapon walks it (flattenScene, the model's own instances) --
      // not only the library's top-level models: a scope is a child node (box-wlb3 at 1e917b5195 saw 3 two-band nodes,
      // the top-level ones, where weaponLodBand.test's held weapons show 10).
      const nodes: { name: string; n: SceneNode }[] = [];
      for (const m of lib.models) {
        let own; try { own = flattenScene(lib.models, m.name).filter((f) => f.modelName === m.name); } catch { continue; }
        const seen = new Set<SceneNode>();
        for (const f of own) if (!seen.has(f.node)) { seen.add(f.node); nodes.push({ name: `${m.name}/${f.node.name}`, n: f.node }); }
      }
      for (const { name, n } of nodes) {
        const bands = [...new Set((n.visualBands ?? []).filter((b) => b > 0))];
        if (bands.length === 0) continue;
        checked++;
        // seat-door 22:03Z (4): a band the map's table cannot give is a failure, never a silent pass.
        for (const b of bands) if (visualBand(table, b) === null) unread.push(`${stem}/${name} band ${b} not in the map's table (${table.length} bands)`);
        const resolved = bands.map((b) => visualBand(table, b)).filter((b): b is LodBand => b !== null);
        for (const r of resolved) if (ramps(r)) ramped.push(`${stem}/${name} ${JSON.stringify(r)}`);
        if (bands.length >= 2) twoBand.add(name);
        if (resolved.length > 0 && resolved.every((r) => r.farFade[1] <= 60)) nearOnly.add(name);
      }
    }
    console.log('HELD BANDS', JSON.stringify({ maps: maps.length, nodesChecked: checked, twoBand: [...twoBand].sort(), nearOnly: [...nearOnly].sort(), ramped, unread }));
    expect(checked).toBeGreaterThan(0);
    expect(unread).toEqual([]);
    expect(ramped).toEqual([]);
  }, 600000);
});
