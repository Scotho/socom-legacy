import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Group, Mesh, Vector3, type Object3D } from 'three';
import { FsAssetSource } from '@s2u/archive/node';
import { loadMap } from '../src/loadMap';
import { buildWorld } from '../src/world';
import { heldBandDrawn, heldBandDrawnFrom, type HeldBand } from '../src/heldBand';
import { prototypeDraws } from '../src/xboxPrototype/model';

/**
 * R610 (research 459; the controller's R610 / R612; simulation track, a READING -- two readers at the source and a GS dump
 * of the original holding the jackhammer). Red first: on the base every held weapon visual draws at every range, so (a)
 * finds the jackhammer's far copy drawn in hand and (b) finds no banded node at all.
 *
 * (a) The jackhammer in hand draws exactly visuals 0 + 1 -- the GS dump's seven draws (visual 0's six packets, visual 1's
 *     one), all in band 1 (0-60 u).
 * (b) Every weapon node with two bands (the jackhammer, the AK-105, the Steyr AUG and the scopes of the Barrett, the
 *     McMillan, the SR-25 and the Remington 700: ten nodes, R610) draws only its near band's visuals at 30 u and only its
 *     far band's at 100 u.
 *
 * A disc test: the served tree's Frostfire (WEAP_GEO is identical on every map, R610); skipped, and said, without it.
 */
const here = dirname(fileURLToPath(import.meta.url));
const SERVED = resolve(here, '../../../public/maps');
const present = existsSync(resolve(SERVED, 'RUN/MP2.ZDB'));
const MODELS = ['jackhammer', 'ak105', 'steyr_aug9', 'barretm82A1', 'mcmillanM87', 'stoner_sr25', 'remington700'];

/** Whether a mesh draws with the eye `range` units from its node's world origin (no band: always, as on the base). */
const drawnAt = (mesh: Mesh, range: number): boolean => {
  const b = mesh.userData['heldBand'] as HeldBand | undefined;
  if (!b) return true;
  const node = new Vector3(b.at[0], b.at[1], b.at[2]).applyMatrix4(mesh.matrixWorld);
  return heldBandDrawn(b, node, { x: node.x + range, y: node.y, z: node.z, magnification: 1 });
};
const meshesOf = (g: Object3D): Mesh[] => { const out: Mesh[] = []; g.traverse((o) => { if (o instanceof Mesh) out.push(o); }); return out; };
/**
 * XBOX-PERF piece 1: a held mesh may draw a merged run of consecutive packets (`userData.heldPieces`, `./world` `held`), so
 * the GS dump's draws are counted as the PIECES the drawn meshes hold -- the packets -- never as meshes.
 */
const piecesOf = (meshes: readonly Mesh[]): number => meshes.reduce((n, m) => n + ((m.userData['heldPieces'] as number | undefined) ?? 1), 0);

describe.skipIf(!present)(`R610: a held weapon's visuals draw by their LOD band${present ? '' : ' (no served tree: skipped)'}`, () => {
  let world: ReturnType<typeof buildWorld>;
  const held = async (model: string): Promise<Group> => {
    world ??= buildWorld(await loadMap(new FsAssetSource(SERVED), 'RUN/MP2.ZDB'));
    const g = world.held(model);
    expect(g, model).not.toBeNull();
    const copy = g!.clone(true);           // as cloneHeld does: another player's weapon is a copy
    copy.updateMatrixWorld(true);
    return copy;
  };

  it('(a) the jackhammer in hand draws exactly its near copy: seven pieces, all band 1', async () => {
    const meshes = meshesOf(await held('jackhammer'));
    const drawn = meshes.filter((m) => drawnAt(m, 2));
    expect(piecesOf(meshes)).toBeGreaterThan(piecesOf(drawn));           // the base draws every visual: red here
    expect(piecesOf(drawn)).toBe(7);
    for (const m of drawn) expect((m.userData['heldBand'] as HeldBand | undefined)?.band.nearFade[0] ?? 0).toBe(0);
  });

  it('(b) every two-band weapon node draws its near band at 30 u and its far band at 100 u', async () => {
    const nodes: { model: string; node: string; near: Mesh[]; far: Mesh[] }[] = [];
    for (const model of MODELS) {
      const byNode = new Map<string, Mesh[]>();
      for (const m of meshesOf(await held(model))) if (m.userData['heldBand']) {
        const n = String(m.userData['node'] ?? '?');
        byNode.set(n, [...(byNode.get(n) ?? []), m]);
      }
      for (const [node, ms] of byNode) {
        const starts = [...new Set(ms.map((m) => (m.userData['heldBand'] as HeldBand).band.nearFade[0]))].sort((a, b) => a - b);
        if (starts.length < 2) continue;
        nodes.push({ model, node, near: ms.filter((m) => (m.userData['heldBand'] as HeldBand).band.nearFade[0] === starts[0]),
          far: ms.filter((m) => (m.userData['heldBand'] as HeldBand).band.nearFade[0] === starts[starts.length - 1]) });
      }
    }
    console.log('R610 two-band nodes', JSON.stringify(nodes.map((n) => `${n.model}/${n.node} near ${n.near.length} far ${n.far.length}`)));
    expect(nodes).toHaveLength(10);
    expect(new Set(nodes.map((n) => n.model))).toEqual(new Set(MODELS));
    for (const n of nodes) {
      expect(n.near.every((m) => drawnAt(m, 30)), `${n.node} near at 30`).toBe(true);
      expect(n.far.some((m) => drawnAt(m, 30)), `${n.node} far at 30`).toBe(false);
      expect(n.far.every((m) => drawnAt(m, 100)), `${n.node} far at 100`).toBe(true);
      expect(n.near.some((m) => drawnAt(m, 100)), `${n.node} near at 100`).toBe(false);
    }
  });

  it('R612: the far copy is the last band (kept past its end), the near copy never is', async () => {
    // Not vacuous (box-wlb1: it passed at the base, which carries no band): both copies must be there to be judged.
    const banded = meshesOf(await held('jackhammer')).map((m) => ({ m, b: m.userData['heldBand'] as HeldBand | undefined })).filter((x) => x.b);
    expect(piecesOf(banded.filter((x) => x.b!.band.nearFade[0] === 0).map((x) => x.m))).toBe(7);   // the near copy's seven
    expect(piecesOf(banded.filter((x) => x.b!.band.nearFade[0] > 0).map((x) => x.m))).toBe(3);     // the far copy's three
    for (const { m, b } of banded) expect(b!.last, `${m.name} band from ${b!.band.nearFade[0]}`).toBe(b!.band.nearFade[0] > 0);
  });

  it("R618 (3): Xbox Lite's own weapon draw carries the band and submits the near copy only in hand", async () => {
    const map = await loadMap(new FsAssetSource(SERVED), 'RUN/MP2.ZDB');
    const draws = prototypeDraws(map, map.body ? [map.body] : [], ['jackhammer']).filter((d) => d.weapon === 'jackhammer');
    expect(draws.filter((d) => d.heldBand).length).toBeGreaterThan(0);      // the base carries none: red here
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const submitted = draws.filter((d) => !d.heldBand || heldBandDrawnFrom(d.heldBand, identity, { x: 2, y: 0, z: 0 }));
    expect(submitted).toHaveLength(7);
  });
});
