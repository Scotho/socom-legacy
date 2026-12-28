import type { ForgeObject, Layout, ScriptStep } from '@s2u/creator-contracts';
import type { AssetSource } from '@s2u/archive';
import { describe, expect, it, vi } from 'vitest';
import type { LoadedMap } from '../../src/loadMap';
import { checkChristmasLayout, christmasEffects, christmasSky, loadCrossroadsXmasMap } from '../../src/variants/crossroadsXmasMap';

describe('bundled Christmas world (OT.R251)', () => {
  it('refuses mismatched map identities and missing payloads before decoding a disc', async () => {
    const read = vi.fn(async () => new Uint8Array());
    const source = { read } as unknown as AssetSource;
    const missing = vi.fn(async () => undefined);
    await expect(loadCrossroadsXmasMap(source, 'RUN/MP2.ZDB', '0'.repeat(64), missing)).rejects.toThrow(/MP72/);
    expect(missing).not.toHaveBeenCalled();
    await expect(loadCrossroadsXmasMap(source, 'RUN/MP72.ZDB', '0'.repeat(64), missing)).rejects.toThrow(/missing/i);
    expect(read).not.toHaveBeenCalled();
  });

  it('accepts complete same-side appearance selections from disc maps, with no arsenal override', () => {
    const check = (map: string, count = 4, index = 0) => () => checkChristmasLayout({
      forge: 1, base: { kind: 'map', archive: 'MP72' }, pieces: [], spawns: [],
      settings: { characters: { seal: Array.from({ length: count }, () => ({ map, index })), terrorist: [] } },
    });
    expect(check('MP83')).not.toThrow();
    expect(check('MP6', 4, 2)).not.toThrow();
    expect(check('MP999')).toThrow(/characters/);
    expect(check('M83')).toThrow(/characters/);
    expect(check('MP83', 2)).toThrow(/characters/);
    expect(check('MP83', 4, 4)).toThrow(/characters/);
  });

  it('borrows each ambient program once without erasing placements', () => {
    const snow = { name: 'snow_falling', source: 'MP1' };
    const ambients = [snow, snow, { source: 'MP72', name: 'local' }];
    const map = { archive: 'MP72', meta: { forgeAmbients: ambients } } as unknown as LoadedMap;
    expect(christmasEffects(map)).toEqual([{ path: 'RUN/MP1.ZDB', names: ['snow_falling'] }]);
    expect(ambients).toHaveLength(3);
  });

  it('resolves a borrowed dome and refuses a missing sky or missing texture', () => {
    const donor = {
      archive: 'MP82', world: [], props: [], textures: {}, textureFlags: {},
    } as unknown as LoadedMap;
    expect(christmasSky(null, 'MP72')).toBeNull();
    expect(() => christmasSky(donor, 'MP72')).toThrow(/sky.*MP82/);
    const name = 'mp82_skycap.tif';
    donor.world.push({ textureName: name, positions: Float32Array.of(0, 0, 0) } as LoadedMap['world'][number]);
    expect(() => christmasSky(donor, 'MP72')).toThrow(/sky.*MP82/);
    donor.textures[name] = {} as LoadedMap['textures'][string];
    donor.textureFlags[name] = {} as LoadedMap['textureFlags'][string];
    expect(christmasSky(donor, 'MP72')!.world[0]!.textureName).toBe('MP82/' + name);
  });

  it('admits one MP72 plant bell and rejects unrelated scripts or changed operations', () => {
    const waitFor = (away: boolean): ScriptStep[] => [
      { do: 'while', game: 'mp_bomb', equals: 3, ...(away ? { test: '!=' as const } : {}) },
      { do: 'wait', seconds: away ? 0.25 : 1 }, { do: 'endWhile' },
    ];
    const toll: ScriptStep = { do: 'sound', name: '.BUL_BELL' };
    const gap: ScriptStep = { do: 'wait', seconds: 2 };
    const steps: ScriptStep[] = [
      ...waitFor(false), ...waitFor(true), toll, gap, toll, gap, toll, ...waitFor(false), { do: 'loop' },
    ];
    const bell: ForgeObject = { kind: 'ambient', source: 'MP72', name: '=script', at: [1, 2, 3], yaw: 0, script: { steps } };
    const check = (...objects: ForgeObject[]) => () => checkChristmasLayout({
      forge: 1, base: { kind: 'map', archive: 'MP72' }, objects, pieces: [], spawns: [],
    } satisfies Layout);
    expect(check(bell)).not.toThrow();
    expect(check(bell, bell)).toThrow(/scripted ambient/);
    expect(check({ ...bell, source: 'MP1' })).toThrow(/scripted ambient/);
    expect(check({ ...bell, script: { steps, sequences: [{ name: 'more', steps: [toll] }] } })).toThrow(/scripted ambient/);
    for (const bad of [{ do: 'message', text: 'x' }, { ...toll, from: 'MP1' }, { ...toll, name: '.other' }] as ScriptStep[]) {
      expect(check({ ...bell, script: { steps: steps.map((s) => s === toll ? bad : s) } })).toThrow(/scripted ambient/);
    }
    expect(check({ ...bell, script: { steps: steps.slice(1) } })).toThrow(/scripted ambient/);
  });
});
