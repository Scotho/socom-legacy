import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FsAssetSource } from '@s2u/archive/node';
import { parseZdb, zdbMember } from '@s2u/archive';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { loadMap } from '../src/loadMap';
import { aiCellIndex, aiCellY, namedPoint, parseAiMaps, PROBE_LIFT } from '@s2u/scene';
import { groundGrid, Walker, type WalkInput } from '../src/walk';
import { loadSimClips, loadSimMap, SIM_CLIPS, Traversal, groundPolygons, simMapFromBytes } from '../src/sim';
import { bombStartOf, ESCORTEE_IDLE_CLIPS, simSkeletonsFromBytes } from '../src/simMap';
import { stanceVolumes } from '../src/net/hitVolumes';
import { PART } from '../src/net/damage';
import { loadKitSource } from '../src/loadout';
import { simMapOfLoaded, type LoadedForMatch } from '../src/net/loopback';
import { ALL_RELOAD_CLIPS, reloadSeconds } from '../src/reloadClip';
import { forkSimMap } from '../../match/src/server';

/**
 * The server's map (web sprint 3, M2): `loadSimMap` reads the same hull `loadMap` packs for the page's walk, and the
 * mover on it takes the same steps, bit for bit, from the same inputs -- the precondition for prediction to agree
 * with the server with no correction at all.
 */

const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));
const MP2 = fixture('RUN/MP2.ZDB'), PACK = fixture('RUN/MOTION_P.ZAR');

/** Ten seconds of scripted play: runs, strafes, a turn a tick, stance changes and jumps at fixed ticks. */
function script(w: Walker): number[] {
  const trace: number[] = [];
  for (let t = 0; t < 600; t++) {
    const input: WalkInput = {
      forward: t < 200 ? 1 : t < 300 ? -0.5 : t < 450 ? 0.7 : 0,
      right: t >= 200 && t < 350 ? 0.8 : t > 500 ? -1 : 0,
      boost: false,
    };
    w.state.yaw += t < 300 ? 0.4 : -0.3;
    if (t === 120 || t === 400) w.jump();
    if (t === 250) w.changeStance('crouch');
    if (t === 330) w.changeStance('stand');
    if (t === 480) w.changeStance('prone');
    if (t === 560) w.changeStance('stand');
    w.tick(input);
    trace.push(w.state.x, w.state.y, w.state.z, w.state.vx, w.state.vy, w.state.vz);
  }
  return trace;
}

describe('the sim\'s clips (MJ-1): the eight reload clips ride with the mover\'s', () => {
  it('SIM_CLIPS names every reload clip, so loadSimClips carries them to the room', () => {
    for (const name of ALL_RELOAD_CLIPS) expect(SIM_CLIPS, name).toContain(name);
  });
});

describe.skipIf(!PACK)(`the reload clips from the disc${PACK ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it('loadSimClips carries the eight with motion.rdr: the rifle\'s stand 1.6, crouch 1.9, prone 1.7, moving 1.2', async () => {
    const clips = await loadSimClips(new FsAssetSource(FIXTURES));
    for (const name of ALL_RELOAD_CLIPS) expect(clips.clips.some((c) => c.name === name), name).toBe(true);
    expect(clips.table).not.toBeNull();
    expect(reloadSeconds(clips.clips, clips.table, 'stand', false)).toBe(1.6);
    expect(reloadSeconds(clips.clips, clips.table, 'crouch', false)).toBe(1.9);
    expect(reloadSeconds(clips.clips, clips.table, 'prone', false)).toBe(1.7);
    expect(reloadSeconds(clips.clips, clips.table, 'stand', true)).toBe(1.2);
    for (const stance of ['stand', 'crouch', 'prone'] as const) {
      expect(reloadSeconds(clips.clips, clips.table, stance, false, 'pistol')).toBeGreaterThan(0);
    }
  });
});

describe.skipIf(!MP2 || !PACK)(`the server's Frostfire${MP2 && PACK ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it('is the page\'s hull: the same polygons, fields, nodes and grid', async () => {
    const source = new FsAssetSource(FIXTURES);
    const [page, sim] = await Promise.all([loadMap(source, 'RUN/MP2.ZDB'), loadSimMap(source, 'RUN/MP2.ZDB')]);
    expect(sim.name).toBe('FROSTFIRE');
    // Research 24 section 1.1's 3,318 and r0004's three under the map's root: the room applies the table as the page does
    // (#683, R4B-09, research 383; OT.R97), so the server's count moves with walk.test.ts's and the rest stays identical.
    expect(groundPolygons(sim.ground).length).toBe(3318 + 3);
    expect(sim.ground.grid).toEqual(page.ground!.grid);
    expect(sim.ground.owners).toEqual(page.ground!.owners);
    expect(Buffer.from(sim.ground.points.buffer).equals(Buffer.from(page.ground!.points.buffer))).toBe(true);
    expect(Buffer.from(sim.ground.fields.buffer).equals(Buffer.from(page.ground!.fields.buffer))).toBe(true);
    expect(sim.slots.length).toBeGreaterThan(0);
    expect(new Set(sim.slots.map((s) => s.side))).toEqual(new Set([0, 1]));
    expect(sim.respawns.length).toBeGreaterThan(sim.slots.length);   // Frostfire: hundreds of twins (research 75 §5.5)
  });

  it('carries the world root\'s DefaultMaterial (METAL_THICK), the room\'s cast reading byte 0 as the page\'s does', async () => {
    const sim = await loadSimMap(new FsAssetSource(FIXTURES), 'RUN/MP2.ZDB');
    expect(sim.defaultMaterial).toBe('METAL_THICK');
  });

  it('walks ten scripted seconds on it bit for bit as the page\'s mover does, with the clips\' root motion and the moves', async () => {
    const source = new FsAssetSource(FIXTURES);
    const [page, sim, clips] = await Promise.all([loadMap(source, 'RUN/MP2.ZDB'), loadSimMap(source, 'RUN/MP2.ZDB'), loadSimClips(source)]);
    // One traversal name has no clip in the pack (the page asks for it too, and its moves fall back the same way).
    expect(clips.clips.length).toBeGreaterThanOrEqual(SIM_CLIPS.length - 1);
    const make = (grid: ReturnType<typeof groundGrid>, polys: ReturnType<typeof groundPolygons>): Walker => {
      const w = new Walker(grid);
      w.actionRoots = clips.roots;
      const moves = new Traversal(grid, polys);
      moves.setClips(clips.clips, clips.table);
      w.driver = moves;
      expect(w.place(796, 115.4, 614)).toBe(true);
      return w;
    };
    const a = script(make(groundGrid(page.ground!), groundPolygons(page.ground!)));
    const b = script(make(sim.grid, groundPolygons(sim.ground)));
    expect(b).toEqual(a);
    // It went somewhere: the script is not a stand-still.
    expect(Math.hypot(a[a.length - 6]! - 796, a[a.length - 4]! - 614)).toBeGreaterThan(50);
  });
});

describe.skipIf(!MP2)(`Frostfire's respawn records stand on their floor (PL-2)${MP2 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  /**
   * Both records are cells of the Tunnels sub-map (y 63.19 to 100), and their cell words put them on its floor, 63.19
   * (`aiCellY`, research 179 section 9.14; PF-11). Until PF-11 the slot's y was an estimate -- the side's measured 100,
   * held in that range -- which stood them on the ground over the tunnel; from the cell they stand in it.
   */
  it('(935.7, 863.6) and (395.7, 1103.6): the record + 1 + PROBE_LIFT stands on the tunnel floor its cell names, not on the object 12 over 100', async () => {
    const sim = await loadSimMap(new FsAssetSource(FIXTURES), 'RUN/MP2.ZDB');
    for (const [x, z] of [[935.7, 863.6], [395.7, 1103.6]] as const) {
      const rec = sim.respawns.find((r) => Math.abs(r.position[0] - x) < 0.2 && Math.abs(r.position[2] - z) < 0.2)?.position;
      expect(rec, `respawn at ${x}, ${z}`).toBeDefined();
      expect(rec![1], `respawn at ${x}, ${z}`).toBeCloseTo(63.19, 1);
      const w = new Walker(sim.grid);
      expect(w.place(rec![0], rec![1] + 1 + PROBE_LIFT, rec![2])).toBe(true);
      expect(w.state.y, `respawn at ${x}, ${z}`).toBeCloseTo(63.19, 1);
    }
  });
});

/**
 * MAP-10a (web sprint 27; research 177, 215): the map's manual turrets ride on the room's map as `gameType` does -- the
 * server's parse through its kit source (`READERC.ZAR/ai_turrets.rdr`, `ZWEAPON.ZAR`'s ammunition), the page's
 * `loadMap` through the same kit source's bytes (no second fetch), the offline room's map through `simMapOfLoaded`.
 */
const MP72 = fixture('RUN/MP72.ZDB'), READERC = fixture('RUN/READERC.ZAR'), ZWEAPON = fixture('RUN/ZWEAPON.ZAR');
describe.skipIf(!MP2 || !MP72 || !READERC || !ZWEAPON)(`the map's turrets (MAP-10a)${MP2 && MP72 && READERC && ZWEAPON ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it("MP72's SimMap carries its two turret placements; a map with none carries undefined", async () => {
    const source = new FsAssetSource(FIXTURES);
    const kits = await loadKitSource(source);
    expect(kits).not.toBeNull();
    const sim = simMapFromBytes(MP72!, 'RUN/MP72.ZDB', kits);
    expect(sim.turrets?.map((t) => [t.name, t.weapon, t.ammoInit]).sort()).toEqual([['mp72_turret01', 'PKM TURRET', 750], ['mp72_turret02', 'LMG TURRET', 225]]);
    expect(simMapFromBytes(MP2!, 'RUN/MP2.ZDB', kits).turrets).toBeUndefined();      // Frostfire's tank1s are no turrets
    expect(simMapFromBytes(MP72!, 'RUN/MP72.ZDB').turrets).toBeUndefined();          // no kit source: none read
    const page = await loadMap(source, 'RUN/MP72.ZDB');
    expect(page.turrets).toEqual(sim.turrets);
    const offline: LoadedForMatch = { path: 'RUN/MP72.ZDB', name: sim.name, ground: sim.ground, slots: sim.slots, ...(page.turrets ? { turrets: page.turrets } : {}) };
    expect(simMapOfLoaded(offline).turrets).toBe(page.turrets);
    expect(simMapOfLoaded({ path: offline.path, name: offline.name, ground: sim.ground, slots: sim.slots }).turrets).toBeUndefined();
  }, 120_000);
});

/**
 * XR-08 (research 213 s5; 173 s2): DEMOLITION's StartBomb as `bombStartOf` grounds it -- the AI maps' named point
 * `StartBomb` (`FUN_002c1a80` D:L163839 -> `FUN_0052db70`), its cell's centre and the cell word's quantised height
 * (`FUN_0052d480` -> `aiCellY`, `FUN_00516940` D:L385086), without the optional `FUN_00516920` correction
 * (`BOMB_GROUND_READING`, XR-05's). The server's parse (`SimMap.bombStart`) and the page's `loadMap` agree.
 */
describe.skipIf(!MP72)(`MP72's StartBomb (XR-08)${MP72 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it("MP72's StartBomb is cell (95,112) of submap 0 'ground': (1279.762, 47.334, 1446.111) from the cell word 0x83c1fe41 (173 s2; BOMB_GROUND_READING)", async () => {
    const ai = parseAiMaps(zdbMember(MP72!, parseZdb(MP72!), 'AIMAPS.MPS'));
    const found = namedPoint(ai, 'StartBomb')!;
    expect(found.point.loc).toMatchObject({ map: 0, x: 95, z: 112 });
    const sub = ai.maps[found.point.loc.map]!;
    expect(sub.index).toBe(0);
    expect(sub.name).toBe('ground');
    const word = sub.cells[aiCellIndex(sub, 95, 112)]!;
    expect(word >>> 0).toBe(0x83c1fe41);
    expect(aiCellY(sub, word)).toBeCloseTo(47.334, 3);
    const at = bombStartOf(ai)!;
    expect(at[0]).toBeCloseTo(1279.762, 3);
    expect(at[1]).toBeCloseTo(47.334, 3);
    expect(at[2]).toBeCloseTo(1446.111, 3);
    expect(simMapFromBytes(MP72!, 'RUN/MP72.ZDB').bombStart).toEqual(at);       // the room's map
    expect((await loadMap(new FsAssetSource(FIXTURES), 'RUN/MP72.ZDB')).bombStart).toEqual(at);   // the page's (offline room)
  }, 120_000);
});

/**
 * LATER 2024 (1), XR-08 on Requiem (MP83, DEMOLITION): the one Demolition map whose StartBomb lies on a LOWER sub-map --
 * the point is spelled `startbomb` and named by sub-map 1 `Cats` (y -7.920..81.971), under sub-map 0 `base` (38..399.922),
 * which also stores a cell over the same (x, z), higher. `bombStartOf` keeps the named point's own sub-map (simMap.ts's
 * doc; research 173 s2: "a highest-floor lookup can place the bomb on the wrong level"), so a regression to a
 * highest-floor lookup moves the bomb up to `base`'s cell and this goes red.
 *
 * Every number is a reading of `RUN/MP83.ZDB`'s `AIMAPS.MPS` through `parseAiMaps` (the named point's loc, the sub-maps'
 * names and bounds, the cell words) and `aiCellY` / `aiCellCentre` (`FUN_0052d480` D:L396924, `FUN_00516940` D:L385086),
 * cross-checked against research 173 where it states them: the point, sub-map and cell centre at
 * `docs/research/173-demolition-map-audit.md:80`, the sub-maps' vertical bounds at :82, the cell word 0x80000041 and its
 * y -7.920 at :99. `base`'s covering cell -- (119, 148), the word 0x80210c01, y 85.361 -- is not in 173: it is the same
 * reader's output for the bomb's (x, z) on sub-map 0, read once off the disc and pinned here. Without the optional
 * `FUN_00516920` correction (`BOMB_GROUND_READING`), as MP72's above. MP83.ZDB is no test fixture
 * (`test-fixtures/MANIFEST.json`), so this is a dev-disc test: `SOCOM_DISC`, else `<SOCOM_PC_ROOT>/game/disc`; skipped,
 * said in its title, without it.
 */
const MP83_DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? join(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => !!d && existsSync(join(d, 'RUN/MP83.ZDB')));
describe.skipIf(!MP83_DISC)(`MP83's StartBomb on its lower sub-map 'Cats' (XR-08; dev disc${MP83_DISC ? '' : ': SOCOM_DISC / SOCOM_PC_ROOT absent -- skipped'})`, () => {
  it("MP83's startbomb is cell (57,30) of sub-map 1 'Cats': (1219.762, -7.920, 1606.111) from the cell word 0x80000041, not 'base''s cell over it at y 85.361 (173 s2)", async () => {
    const bytes = new Uint8Array(readFileSync(join(MP83_DISC!, 'RUN/MP83.ZDB')));
    const ai = parseAiMaps(zdbMember(bytes, parseZdb(bytes), 'AIMAPS.MPS'));
    expect(ai.maps.map((m) => [m.index, m.name])).toEqual([[0, 'base'], [1, 'Cats'], [2, 'tunnels']]);
    const found = namedPoint(ai, 'StartBomb')!;
    expect(found.point.name).toBe('startbomb');                                  // the spelling: namedPoint is case-blind
    expect(found.point.loc).toMatchObject({ map: 1, x: 57, z: 30 });
    const sub = ai.maps[found.point.loc.map]!;
    expect(sub.index).toBe(1);
    expect(sub.name).toBe('Cats');
    expect(sub.min[1]).toBeCloseTo(-7.920, 3);
    expect(sub.max[1]).toBeCloseTo(81.971, 3);
    const word = sub.cells[aiCellIndex(sub, 57, 30)]!;
    expect(word >>> 0).toBe(0x80000041);
    expect(aiCellY(sub, word)).toBeCloseTo(-7.920, 3);
    const at = bombStartOf(ai)!;
    expect(at[0]).toBeCloseTo(1219.762, 3);
    expect(at[1]).toBeCloseTo(-7.920, 3);
    expect(at[2]).toBeCloseTo(1606.111, 3);
    // The regression guard: sub-map 0 'base' (y 38..399.922) stores a cell over the same (x, z), higher -- a highest-floor
    // lookup would return it. `tunnels` (sub-map 2) stores none there.
    const cellOf = (m: (typeof ai.maps)[number]): [number, number] =>
      [Math.floor((at[0] - m.min[0]) / m.cellSize[0]), Math.floor((at[2] - m.min[2]) / m.cellSize[1])];
    const base = ai.maps[0]!;
    expect(base.name).toBe('base');
    expect(base.min[1]).toBe(38);
    expect(base.max[1]).toBeCloseTo(399.922, 3);
    expect(cellOf(base)).toEqual([119, 148]);
    const upWord = base.cells[aiCellIndex(base, 119, 148)]!;
    expect(upWord >>> 0).toBe(0x80210c01);
    const upY = aiCellY(base, upWord);
    expect(upY).toBeCloseTo(85.361, 3);
    expect(upY).toBeGreaterThan(at[1]);
    expect(at[1]).not.toBeCloseTo(upY, 0);                                      // bombStartOf does not return base's floor
    const tunnels = ai.maps[2]!;
    expect(aiCellIndex(tunnels, ...cellOf(tunnels))).toBe(-1);
    // The room's map and the page's agree.
    expect(simMapFromBytes(bytes, 'RUN/MP83.ZDB').bombStart).toEqual(at);
    expect((await loadMap(new FsAssetSource(MP83_DISC!), 'RUN/MP83.ZDB')).bombStart).toEqual(at);
  }, 300_000);
});

/**
 * HX-0b (web sprint 31; research 237 s1): the room's map keeps the parsed AI maps -- the zones and named points EXTRACTION
 * needs, which `simMapFromBytes` read for `bombStartOf` alone until now -- and the map's escortee starts off
 * `READERM.ZAR/vehicles.rdr` (`@s2u/scene` `parseEscortees`, `placeEscortees`). A room's fork shares both: read only.
 */
const MP6 = fixture('RUN/MP6.ZDB');
describe.skipIf(!MP6 || !MP2)(`the AI maps and the escortees on the room's map (HX-0b)${MP6 && MP2 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it("simMapFromBytes keeps the parsed AI maps (ai) and MP6's three escortee starts; MP2 keeps its AI maps and has no escortees; forkSimMap shares both", () => {
    const mp6 = simMapFromBytes(MP6!, 'RUN/MP6.ZDB');
    expect(mp6.ai?.maps.length).toBe(9);
    expect(mp6.ai?.maps[0]!.zones.map((z) => [z.name, z.kind])).toEqual([['Safety', 1]]);
    expect(mp6.ai?.maps[0]!.points.some((p) => p.name === 'hostageStart')).toBe(true);
    expect(mp6.escortees?.map((e) => e.name)).toEqual(['Hostage', 'Hostage2', 'Hostage3']);
    expect(mp6.escortees?.[0]!.at[0]).toBeCloseTo(1750.26, 2);
    expect(mp6.escortees?.[0]!.at[1]).toBeCloseTo(50.99, 2);
    expect(mp6.escortees?.[0]!.at[2]).toBeCloseTo(1179.72, 2);
    expect(mp6.notes.filter((n) => /escortee|vehicles/.test(n))).toEqual([]);

    const mp2 = simMapFromBytes(MP2!, 'RUN/MP2.ZDB');
    expect(mp2.ai?.maps.map((m) => m.name)).toEqual(['BaseMap', 'Ramps', 'Tunnels']);
    expect(mp2.escortees).toBeUndefined();

    const fork = forkSimMap(mp6);
    expect(fork.ai).toBe(mp6.ai);
    expect(fork.escortees).toBe(mp6.escortees);
    expect(fork.ground).not.toBe(mp6.ground);
  }, 120_000);

});

/**
 * HX-2 (web sprint 31; research 238 §1): the room's hostages are hit on their own skeletons -- `chartype.rdr`'s `escortees`
 * (`mp_fem1-3`: `thai_biologist01/02`, `thai_wife`), each at the No_weapon set's idles (`civ_stand`, `civ_crouch`; the set
 * has no Prone entry, 189 #13), as each side's types are at the Seal set's.
 */
describe.skipIf(!MP6 || !READERC || !PACK)(`the hostages' skeletons (HX-2)${MP6 && READERC && PACK ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it('simSkeletonsFromBytes builds the three escortee skeletons with civ_stand and civ_crouch idles and no prone (TypeSkeletons.escortees)', () => {
    const notes: string[] = [];
    const k = simSkeletonsFromBytes(MP6!, READERC!, PACK!, (l) => notes.push(l));
    expect(k.escortees.map((s) => [s?.character, s?.model])).toEqual([['mp_fem1', 'thai_biologist01'], ['mp_fem2', 'thai_biologist02'], ['mp_fem3', 'thai_wife']]);
    for (const s of k.escortees) {
      expect(s!.skeleton.parts.map((p) => p.name)).toEqual(k.seal[0]!.skeleton.parts.map((p) => p.name));
      expect([s!.idles.stand?.name, s!.idles.crouch?.name, s!.idles.prone]).toEqual(['civ_stand', 'civ_crouch', null]);
    }
    expect(ESCORTEE_IDLE_CLIPS).toEqual({ stand: 'civ_stand', crouch: 'civ_crouch', prone: null });
    expect(k.seal[0]!.idles.stand?.name).toBe('seal_stand');                 // the sides keep the Seal set's
    expect(notes).toEqual([]);
    // the hit volumes differ from SEAL 1's: the thai_wife's head stands elsewhere at her idle
    const wife = stanceVolumes(k.escortees[2]!), seal = stanceVolumes(k.seal[0]!);
    // BONE-BOXES (research 398 s1): the neck's box, its middle in the body frame (was its capsule's end)
    const head = (v: typeof wife): number[] => {
      const c = v.stand.find((x) => x.part === PART.HEAD)!, m = [0, 1, 2].map((k) => (c.box[k]! + c.box[3 + k]!) / 2);
      return [0, 1, 2].map((r) => m[0]! * c.w[r]! + m[1]! * c.w[4 + r]! + m[2]! * c.w[8 + r]! + c.w[12 + r]!);
    };
    expect(Math.hypot(...head(wife).map((x, i) => x - head(seal)[i]!) as [number, number, number])).toBeGreaterThan(0.1);
    // a map with no escortee entry has none
    if (MP2) expect(simSkeletonsFromBytes(MP2, READERC!, PACK!).escortees).toEqual([]);
  });
});
