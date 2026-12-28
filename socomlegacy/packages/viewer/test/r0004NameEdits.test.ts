import { describe, expect, it } from 'vitest';
import type { ZAnimAnimation, ZAnimArchive } from '@s2u/scene';
import * as sceneHealth from '../src/sceneHealth';

/**
 * r0004 parity A18 (research 376 s2, s4; reading, pending review): `CZAnim::Load` `FUN_0026e120` D4:L123538-123559 -- on
 * `mp12`, in the animation named `tower_part_fly`, the first name-table entry equal to `m17` becomes `mp12` (`strcmp`: the
 * case counts); every node reference on that slot reads the new name. Red before: the function did not exist.
 */
const { r0004NameEdits, R0004_NAME_EDITS } = sceneHealth;
const ref = (names: readonly string[], slot: number) => ({ parent: 0, name: names[slot]!, search: 0, word: slot << 8, flags: 0, init: {} });
const anim = (name: string, names: string[], slots: number[]): ZAnimAnimation =>
  ({ name, names, nodeRefs: slots.map((s) => ref(names, s)), params: {}, health: null, sequences: [] }) as unknown as ZAnimAnimation;
const archive = (...anims: ZAnimAnimation[]): ZAnimArchive => ({ main: {}, names: [], sets: [{ name: 's', names: [], rdrPaths: [], siScripts: [], siData: null, anims }] }) as unknown as ZAnimArchive;
const NAMES = ['NA', 'tower_part_fly', 'm17', 'part', 'm17', 'M17'];
const of = (a: ZAnimArchive, i = 0) => ({ names: [...a.sets[0]!.anims[i]!.names], refs: a.sets[0]!.anims[i]!.nodeRefs.map((r) => r.name) });

describe('r0004 renames one node of one animation on one map', () => {
  it('the list is the one edit read', () => {
    expect(R0004_NAME_EDITS).toEqual([{ mission: 'mp12', anim: 'tower_part_fly', from: 'm17', to: 'mp12' }]);
  });

  it('the first m17 slot and every reference on it, nothing else; the archive read is not changed', () => {
    const a = archive(anim('tower_part_fly', [...NAMES], [2, 3, 2, 4, 5]));
    const was = JSON.stringify(a);
    expect(of(r0004NameEdits('mp12', a))).toEqual({ names: ['NA', 'tower_part_fly', 'mp12', 'part', 'm17', 'M17'], refs: ['mp12', 'part', 'mp12', 'm17', 'M17'] });
    expect(JSON.stringify(a)).toBe(was);
  });

  it('another map, another animation, or another case of the name: the archive as it was', () => {
    const tower = archive(anim('tower_part_fly', [...NAMES], [2]));
    for (const mission of ['mp1', 'mp120', 'MP12', null]) expect(r0004NameEdits(mission, tower), String(mission)).toBe(tower);
    for (const name of ['ant_part_fly1', 'Tower_part_fly', 'tower_part_fly2']) { const a = archive(anim(name, [...NAMES], [2])); expect(r0004NameEdits('mp12', a), name).toBe(a); }
    const none = archive(anim('tower_part_fly', ['NA', 'tower_part_fly', 'M17'], [2]));
    expect(r0004NameEdits('mp12', none)).toBe(none);
  });
});
