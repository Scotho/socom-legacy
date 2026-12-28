// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { loadMap } from '../src/loadMap';
import { groundGrid, simMapFromBytes, WorldState } from '../src/sim';
import { forkGround } from '../src/worldState';

/**
 * The airstrike radio's housing (research 318 §3.2, the paragraph of 2026-12-24). On MP61, MP62, MP73 and MP82 the
 * node `radio_parts` is the radio's body: it carries the visuals itself, its `m_active` is set, and no program of the
 * map names it. The page hid it by its name, as debris, so the lit parts (`radio_on`) hung over a bare table. On the
 * campaign's M73 `radio_parts` is a group whose children `part1..3` are the pieces `obj_radio` throws: they stay hidden
 * at the opening. The dev disc (`SOCOM_DISC` or `<SOCOM_PC_ROOT>/game/disc`); skipped, and said, without it.
 */
const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : null;
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '';
const RADIOS: [map: string, body: string, on: string | null][] = [
  ['MP61', 'worldmodel/radio_strike/radio_portable=radio_portable/radio_parts', null],
  ['MP62', 'worldmodel/radio_strike/radio_portable=radio_portable/radio_parts', null],
  ['MP73', 'worldmodel/radio_control=radio_control/radio_parts', 'worldmodel/radio_control=radio_control/radio_on'],
  ['MP82', 'worldmodel/radio_strike/radio=radio/radio_parts', 'worldmodel/radio_strike/radio=radio/radio_on'],
];
const HAVE = DISC !== '' && ['MP61', 'MP62', 'MP73', 'MP82', 'M73'].every((m) => existsSync(join(DISC, 'RUN', `${m}.ZDB`)));

describe.skipIf(!HAVE)(`the airstrike radio's housing${HAVE ? '' : ' (no dev disc -- skipped)'}`, () => {
  it.each(RADIOS)('%s opens with its housing drawn', async (stem, body, on) => {
    const map = await loadMap(new FsAssetSource(DISC), `RUN/${stem}.ZDB`);
    const at = (path: string) => map.props.filter((p) => p.paths?.includes(path));
    expect(at(body).length, 'the housing reaches the page').toBeGreaterThan(0);
    expect(at(body).flatMap((p) => p.parts).length).toBeGreaterThan(0);
    expect(at(body).filter((p) => p.alternate).map((p) => p.modelName), 'hidden at the opening').toEqual([]);
    if (on !== null) expect(at(on).map((p) => p.alternate)).toEqual(at(on).map(() => false));
    if (on !== null) expect(at(on).length).toBeGreaterThan(0);
  }, 120_000);

  it("M73's radio_parts, a group of thrown pieces, stays hidden at the opening", async () => {
    const map = await loadMap(new FsAssetSource(DISC), 'RUN/M73.ZDB');
    const pieces = map.props.filter((p) => p.paths?.some((path) => /\/radio_parts\/part\d$/.test(path)));
    expect(pieces.length).toBeGreaterThan(0);
    expect(pieces.every((p) => p.alternate)).toBe(true);
  }, 120_000);

  it("MP73's own programs: a strike switches the calls' node alone; a dead radio loses its lights, not its body; the whole radio goes as one", () => {
    const loaded = simMapFromBytes(new Uint8Array(readFileSync(join(DISC, 'RUN', 'MP73.ZDB'))), 'RUN/MP73.ZDB');
    const root = 'worldmodel/radio_control';
    const world = () => {
      const ground = forkGround(loaded.ground), w = new WorldState(loaded.meta!, ground, groundGrid(ground), { fire: () => {} });
      w.applyInitial();
      return w;
    };
    const state = (w: WorldState) => ['radio_parts', 'radio_on', 'radio_call'].map((n) => w.isActive(`${root}=radio_control/${n}`));
    const run = (w: WorldState, seconds: number) => { for (let i = 0; i < seconds * 60; i++) w.step(1 / 60); };
    for (const valve of ['airstrike1', 'airstrike2']) {
      const w = world();
      expect(state(w), `${valve}: before`).toEqual([true, true, true]);
      expect(w.executeAction(valve)).toBe(true);
      run(w, 20);
      expect(state(w), `${valve}: during`).toEqual([true, true, false]);
      run(w, 40);
      expect(state(w), `${valve}: after`).toEqual([true, true, true]);
    }
    const dead = world();
    expect(dead.executeAction('set_radio')).toBe(true);
    run(dead, 1);
    expect(state(dead).slice(0, 2), 'radio_dead').toEqual([true, false]);
    const gone = world();
    gone.setActive(root, false);                                 // what `radio_disappear` does as the wall goes
    expect(state(gone)).toEqual([false, false, false]);
  }, 120_000);
});
