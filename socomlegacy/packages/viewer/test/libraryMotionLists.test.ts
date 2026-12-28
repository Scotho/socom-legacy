import { describe, expect, it } from 'vitest';
import { Mesh } from 'three';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { applyR0004MapPatch, decodeEffectProgram, hullModels, MOTION, parseAnimSets, parseSceneGraph } from '@s2u/scene';
import { FsAssetSource } from '@s2u/archive/node';
import { loadMap } from '../src/loadMap';
import { readMapMeta, type MapMeta } from '../src/mapMeta';
import { buildWorld } from '../src/world';

/**
 * LATER 1903 (LIBRARY-MOTION-LISTS; research 436 s4; reading, pending review): a program's motion commands find their node
 * by name over the live world, which holds the library models' copies -- r0004's `SCROLL_MOTION` begin (`FUN_00261b20`
 * D4:L116121-116123) and `OBJECT_TRANSLATE_STATE` tick (`FUN_00264400` D4:L117724-117725) take their nodes (+6, +7) from
 * `CZAnim::GetNode` (`FUN_002703f0`), the references resolved at the start (`CZAnim::GetNodes`, `FUN_00270120`
 * D4:L124718-124729); `FUN_002703f0` finds a name beneath the root's node through its find (D4:L124815, the node's +0x24
 * method, deep) or over the world (D4:L124833, `CZAnimMain::GetDatabaseNode` `FUN_00269e00` D4:L120897-120942: the world
 * model's own find, deep, D4:L120914); `zdb::CNode::CreateInstance` (`FUN_00335330` D4:L237466-237509) copies the library
 * model and names the copy (its attach under the placement is not re-read here). So the motion
 * lists (`MapMeta.motion`) take the library parts too (the joined walk, past `libraryFrom`), the own entries first and
 * exactly as before.
 */
const DISC = process.env.SOCOM_DISC && existsSync(resolve(process.env.SOCOM_DISC, 'RUN/M71.ZDB')) ? process.env.SOCOM_DISC : null;
const SKIP = DISC ? '' : ' (SOCOM_DISC absent: skipped)';

function metas(stem: string): { own: MapMeta; appended: MapMeta } {
  const bytes = new Uint8Array(readFileSync(resolve(DISC!, `RUN/${stem}.ZDB`)));
  const toc = parseZdb(bytes);
  const models = parseSceneGraph(Zar.parse(zdbMember(bytes, toc, `${stem}_GEO.ZED`)));
  applyR0004MapPatch(models, stem);
  const joined = hullModels(bytes, toc, stem, models);
  return { own: readMapMeta(bytes, toc, stem, models), appended: readMapMeta(bytes, toc, stem, models, undefined, joined) };
}
/**
 * R364 (`./worldState` `OBJECT_MOTION_SPIN_READING`): the nodes a launch-free command-21 spin names, which `readMapMeta`
 * frames since (the turn's rest) -- left out when the own lists are compared with their pre-1903 read.
 */
function spunNames(stem: string): Set<string> {
  const bytes = new Uint8Array(readFileSync(resolve(DISC!, `RUN/${stem}.ZDB`)));
  const out = new Set<string>();
  for (const a of parseAnimSets(Zar.parse(zdbMember(bytes, parseZdb(bytes), 'MZANIM.ZAR'))).sets.flatMap((x) => x.anims)) {
    const p = decodeEffectProgram(a);
    for (const q of p.sequences) for (const o of q.ops) {
      if (o.op !== 'motion' || (o.motion.flags & MOTION.ANGULAR) === 0) continue;
      if ((o.motion.flags & (MOTION.FIXED_LAUNCH | MOTION.RANDOM_LAUNCH | MOTION.CALLER_VELOCITY)) !== 0) continue;
      const n = p.nodes[o.motion.node === -7 ? p.root : o.motion.node];
      // `camera_effects` and the cranes' `swingplate` are never framed by the spin (the review's F7): not left out here.
      if (n && n !== 'NA' && n.toLowerCase() !== 'camera_effects' && n.toLowerCase() !== 'swingplate') out.add(n.toLowerCase());
    }
  }
  return out;
}
/**
 * LATER 1952 batch 5 (`./worldState` `flightBegin`): the nodes a command-21 FLIGHT names (its node and its +9 frame) and
 * the callers of a program whose flight names the caller (-6), which `readMapMeta` frames since -- left out as the spun.
 * Batch 5c: a flying program's rotate (19, flags 0) reference too (`./worldState` DEBRIS_SETUP_ROTATION_READING).
 */
function flownNames(stem: string): Set<string> {
  const bytes = new Uint8Array(readFileSync(resolve(DISC!, `RUN/${stem}.ZDB`)));
  const out = new Set<string>(), byCaller = new Set<string>(), calls: [string, string][] = [];
  for (const a of parseAnimSets(Zar.parse(zdbMember(bytes, parseZdb(bytes), 'MZANIM.ZAR'))).sets.flatMap((x) => x.anims)) {
    const p = decodeEffectProgram(a);
    const name = (node: number): string | null => { const n = p.nodes[node === -7 ? p.root : node > 0 ? node : -1]; return n && n !== 'NA' ? n.toLowerCase() : null; };
    const refs: string[] = [];
    let flies = false;
    for (const q of p.sequences) for (const o of q.ops) {
      if (o.op === 'rotate' && o.flags === 0 && o.ref > 0) { const r = name(o.ref); if (r && r !== 'camera') refs.push(r); }
      if (o.op === 'motion' && (o.motion.flags & (MOTION.FIXED_LAUNCH | MOTION.RANDOM_LAUNCH | MOTION.CALLER_VELOCITY)) !== 0) flies = true;
      if (o.op === 'call' && o.caller !== undefined) { const c = name(o.caller); if (c) calls.push([o.anim.toLowerCase(), c]); }
      if (o.op !== 'motion' || (o.motion.flags & (MOTION.FIXED_LAUNCH | MOTION.RANDOM_LAUNCH | MOTION.CALLER_VELOCITY)) === 0) continue;
      for (const node of [o.motion.node, o.motion.frame]) {
        if (node === -6) { byCaller.add(p.name.toLowerCase()); continue; }
        const n = node !== 0 ? name(node) : null;
        if (n && n !== 'camera_effects') out.add(n);
      }
    }
    if (flies) for (const r of refs) out.add(r);
  }
  for (const [anim, c] of calls) if (byCaller.has(anim)) out.add(c);
  return out;
}
const leaf = (path: string): string => path.split('/').pop()!.split('=').pop()!.toLowerCase();
const isLibrary = (m: MapMeta, path: string): boolean => (m.instanceByPath.get(path) ?? -1) >= (m.libraryFrom ?? Infinity);
const lists = (m: MapMeta, keep: (path: string) => boolean) => ({
  scrolled: (m.motion?.scrolled ?? []).filter(keep),
  translated: (m.motion?.translated ?? []).filter(keep),
  frames: [...(m.motion?.frames ?? new Map()).entries()].filter(([p]) => keep(p)),
});

/** The own graph's lists as read before LATER 1903 (the own walk alone), pinned. */
const OWN_BEFORE: Record<string, { scrolled: string[]; translated: string[]; frames: string[] }> = {
  MP53: { scrolled: [], translated: ['worldmodel/sky', 'worldmodel/thesun'], frames: ['worldmodel/sky', 'worldmodel/chopper1', 'worldmodel/thesun'] },
  MP52: {
    scrolled: [], translated: ['worldmodel/mp52_dustfollow', 'worldmodel/mp52_dustfollow=mp52_dustfollow'],
    frames: ['worldmodel/mp52_dustfollow', 'worldmodel/mp52_dustfollow=mp52_dustfollow', 'worldmodel/chopper1'],
  },
  MP1: { scrolled: [], translated: [], frames: [] },
  MP72: { scrolled: [], translated: ['worldmodel/mp72_sky'], frames: ['worldmodel/mp72_sky'] },
  M72: { scrolled: [], translated: ['worldmodel/sky_m72', 'worldmodel/sky_m72=sky_m72'], frames: ['worldmodel/sky_m72', 'worldmodel/sky_m72=sky_m72', 'worldmodel/tank1'] },
  M71: {
    scrolled: ['worldmodel/water', ...['', '1', '2', '3', '4', '5', '6', '7'].map((n) => `worldmodel/water_wash${n}`)],
    translated: ['worldmodel/skydome', 'worldmodel/moonreflect'],
    frames: ['worldmodel/skydome', 'worldmodel/moonreflect', ...['', '1', '2', '3', '4', '5', '6', '7', '8'].map((n) => `worldmodel/water_node${n}`), 'worldmodel/tank1'],
  },
};

describe('LATER 1903: the motion lists take the library parts (disc)', () => {
  it.skipIf(!DISC)(`the own graph's lists are as before, first, with the same frames${SKIP}`, () => {
    for (const stem of Object.keys(OWN_BEFORE)) {
      const { own, appended } = metas(stem);
      const before = OWN_BEFORE[stem]!;
      const spun = new Set([...spunNames(stem), ...flownNames(stem)]);
      const notSpun = (p: string): boolean => !spun.has(leaf(p)) || before.frames.includes(p);
      expect({ scrolled: own.motion?.scrolled ?? [], translated: own.motion?.translated ?? [], frames: [...(own.motion?.frames.keys() ?? [])].filter(notSpun) }, `${stem}: the own read`).toEqual(before);
      const mine = lists(appended, (p) => !isLibrary(appended, p));
      expect({ scrolled: mine.scrolled, translated: mine.translated, frames: mine.frames.map(([p]) => p).filter(notSpun) }, `${stem}: the own entries`).toEqual(before);
      // First: every own entry before any library one, in the own read's order.
      expect((appended.motion?.scrolled ?? []).slice(0, before.scrolled.length), stem).toEqual(before.scrolled);
      expect((appended.motion?.translated ?? []).slice(0, before.translated.length), stem).toEqual(before.translated);
      expect([...(appended.motion?.frames.keys() ?? [])].filter(notSpun).slice(0, before.frames.length), stem).toEqual(before.frames);
      for (const [p, f] of mine.frames) expect(f, `${stem} ${p}`).toEqual(own.motion!.frames.get(p));
    }
  });

  it.skipIf(!DISC)(`M71's and M72's library treads are scrolled and framed${SKIP}`, () => {
    for (const stem of ['M71', 'M72']) {
      const { appended } = metas(stem);
      const lib = lists(appended, (p) => isLibrary(appended, p));
      for (const tread of ['left_tread', 'right_tread']) {
        const scrolled = lib.scrolled.filter((p) => p.endsWith(`/healthy/${tread}`));
        expect(scrolled.length, `${stem}: ${tread} scrolled`).toBeGreaterThan(0);
        for (const p of scrolled) expect(lib.frames.some(([f]) => f === p), `${stem}: ${p} framed`).toBe(true);
      }
    }
  });

  it.skipIf(!DISC)(`MP53's and MP72's library sky roots are translated and framed${SKIP}`, () => {
    for (const [stem, root] of [['MP53', 'worldmodel/sky=sky'], ['MP72', 'worldmodel/mp72_sky=mp72_sky']] as const) {
      const { appended } = metas(stem);
      expect(isLibrary(appended, root), `${stem}: ${root} a library part`).toBe(true);
      expect(appended.motion?.translated ?? [], stem).toContain(root);
      expect(appended.motion?.frames.has(root), `${stem}: ${root} framed`).toBe(true);
    }
  });
});

/** The world chunks `setNodeUvOffset` reached on each own scrolled path before LATER 1903 (one merged chunk each). */
const OWN_REACH: Record<string, number> = { M71: 9, M72: 0, MP71: 7 };
/**
 * The library scrolled paths (the fix round's F3: a count, so the red cannot pass on an empty list): each tank's
 * `healthy/left_tread` and `right_tread` -- M71 one tank, M72 two, MP71 none. Each tread node holds two visuals with no
 * `vtype` key and no children (T72Y_GEO.ZED, read through `@s2u/archive`'s Zar): a plain `CVisual` (type byte 0xff), so the
 * scroll's begin registers both (r0004 `FUN_00330a60` D4:L234834-234850; research 436 s4).
 */
const LIBRARY_SCROLLED: Record<string, number> = { M71: 2, M72: 4, MP71: 0 };

describe("LATER 1903: a library tread's drawn mesh takes its scroll (disc)", () => {
  it.skipIf(!DISC)(`setNodeUvOffset reaches each tank's treads on M71 and M72, and the own scrolled paths as before${SKIP}`, async () => {
    for (const stem of ['M71', 'M72', 'MP71']) {
      const map = await loadMap(new FsAssetSource(DISC!), `RUN/${stem}.ZDB`);
      const view = buildWorld(map);
      const meta = map.meta!;
      const reach = (p: string): number => view.setNodeUvOffset(p, 0, 0);
      const own = (meta.motion?.scrolled ?? []).filter((p) => !isLibrary(meta, p));
      expect(own.length, `${stem}: own scrolled paths`).toBe(OWN_REACH[stem]);
      for (const p of own) expect(reach(p), `${stem}: ${p}, one world chunk as before`).toBe(1);
      // Each tread a mesh of its own placement (its parts' draws), with its own offset: M72's two tanks apart.
      const lib = (meta.motion?.scrolled ?? []).filter((q) => isLibrary(meta, q));
      expect(lib.length, `${stem}: library scrolled paths`).toBe(LIBRARY_SCROLLED[stem]);
      for (const p of lib) expect(reach(p), `${stem}: ${p}`).toBeGreaterThan(0);
      // The offset objects the drawn tread meshes carry, by placement (`userData.nodePath`): a tank's never another's.
      const byPlacement = new Map<string, Set<unknown>>();
      for (const task of [...view.revealWorld, ...view.revealProps]) task();
      view.group.traverse((o) => {
        if (!(o instanceof Mesh) || !o.userData.uvOffset || typeof o.userData.nodePath !== 'string') return;
        const path = o.userData.nodePath as string;
        const at = lib.find((p) => path === p || path.startsWith(`${p}/`));
        if (!at) return;
        const tank = at.slice(0, at.indexOf('/healthy/'));
        byPlacement.set(tank, (byPlacement.get(tank) ?? new Set()).add(o.userData.uvOffset));
      });
      if (stem === 'M72') {
        expect(byPlacement.size, 'M72: tread meshes on two placements').toBe(2);
        const [a, b] = [...byPlacement.values()];
        expect([...a!].filter((x) => b!.has(x)), 'M72: the two tanks share no offset object').toEqual([]);
      }
    }
  }, 300_000);
});
