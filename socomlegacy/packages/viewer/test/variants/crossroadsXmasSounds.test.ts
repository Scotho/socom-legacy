import type { AssetSource } from '@s2u/archive';
import type { EffectOp, EffectProgram } from '@s2u/scene';
import { describe, expect, it, vi } from 'vitest';
import type { LoadedMap } from '../../src/loadMap';

/**
 * XMAS-FIRE-AUDIO (the owner, 2026-12-21, playing: the fire's sound missing by the fire in a live match). Frostroads'
 * ambient objects from another map sound as the Forge's own Play sounds them (`forge/page.ts`'s `ambientLent` and
 * `forgeAmbientEmitters`): each one's program's sounds lent from its map's bank, its `~` loops the audio's emitters at
 * its place. The program shape is M53's `loop_cfire2` as the brief reads it (one `~FIRE_SM` loop at volume 1); the
 * disc's own program is what the worker reads (`effectProgramsFromDisc`), mocked here.
 */
const read = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('../../src/effectData', async (original) => {
  const fire = (name: string): EffectProgram => ({
    name, root: 1, flags: 33, nodes: ['NA', 'cfire2'],
    sequences: [{ name: 'NA', activation: 1, ops: [{ op: 'sound', sound: '~FIRE_SM', volume: 1 } as EffectOp, { op: 'particles' } as unknown as EffectOp] }],
  });
  return {
    ...await original<typeof import('../../src/effectData')>(),
    effectProgramsFromDisc: vi.fn(async (_source: unknown, path: string) => {
      read.calls.push(path);
      return { all: path === 'RUN/M53.ZDB' ? [fire('loop_cfire2')] : [], mission: [] };
    }),
  };
});
const { christmasSounds } = await import('../../src/variants/crossroadsXmasMap');

const source = { read: vi.fn() } as unknown as AssetSource;
const map = (forgeAmbients: unknown[]): LoadedMap => ({ archive: 'MP72', meta: { forgeAmbients } }) as unknown as LoadedMap;

describe('XMAS-FIRE-AUDIO: the layout\'s borrowed ambients\' sounds', () => {
  it("lends M53's ~FIRE_SM and sounds the fire's loop at its place; the bell and snow add nothing", async () => {
    read.calls.length = 0;
    const out = await christmasSounds(source, map([
      { path: 'forge/object_1', source: 'MP72', name: '=script', at: [0, 0, 0], yaw: 0, script: [{ do: 'sound', name: '.BUL_BELL' }] },
      { path: 'forge/object_2', source: 'M53', name: 'loop_cfire2', at: [820.7, 95, 1432.1], yaw: 0 },
      { path: 'forge/object_3', source: 'MP82', name: 'snow_falling', at: [1, 2, 3], yaw: 0 },
    ]));
    expect(out).toEqual({
      lend: [{ from: 'M53', names: ['~FIRE_SM'] }],
      emitters: [{ anim: 'loop_cfire2', sound: '~FIRE_SM', node: 'forge/object_2', position: [820.7, 95, 1432.1] }],
    });
    expect(read.calls.sort()).toEqual(['RUN/M53.ZDB', 'RUN/MP82.ZDB']);
  });

  it('a map with no borrowed ambients asks nothing and reads nothing', async () => {
    read.calls.length = 0;
    expect(await christmasSounds(source, map([]))).toEqual({ lend: [], emitters: [] });
    expect(await christmasSounds(source, { archive: 'MP72' } as LoadedMap)).toEqual({ lend: [], emitters: [] });
    expect(read.calls).toEqual([]);
  });
});
