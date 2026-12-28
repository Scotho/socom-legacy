// @vitest-environment node
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { readZdbMember, Zar } from '@s2u/archive';
import { FsAssetSource } from '@s2u/archive/node';
import { parseAnimSets, type ZAnimAnimation } from '@s2u/scene';
import { EFFECT_ARCHIVES } from '../src/effectData';
import { lensAnimationOf } from '../src/sights';
import { viewRangeExtra } from '../src/zoom';

/**
 * B343 (research 232 s2; dev-disc; reading, pending review): which lens animations put the map's own view range back. The
 * command is CAMERA_PARAMS (set 0, command 69): its flags are the byte at +4, bit 1 the restore, its run time the f32 at
 * +8 (r0004's tick reads both and restores once the time is up: the time at D4:L145413-145428, the flag at D4:L145687; the names are
 * r0001's exact source, zcam_main.cpp `CmdParseParams` / `CmdTickParams`). Read through the repository's reader
 * (`parseAnimSets`) over every map archive on the disc whose sets hold the lens animations. Off the dev disc
 * (`SOCOM_DISC`, else `<SOCOM_PC_ROOT>/game/disc`), skipped -- and said so.
 */
const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : null;
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '';
const RUN = DISC ? join(DISC, 'RUN') : '';
const HAVE = RUN !== '' && existsSync(join(RUN, 'MP6.ZDB'));

const CAMERA_PARAMS = 69, VALVE = 61, RESTORE = 2;
const RESTORING = ['to_nvg_lens_fx', 'to_thermal_lens_fx'];
const KEEPING = ['to_binocs_lens_fx', 'to_scope_lens_fx', 'to_starlight_scope_lens_fx'];

/** An animation's camera commands: the sequence and its activation, the commands before it there, the flags, the time. */
function cameraParams(a: ZAnimAnimation): string[] {
  return a.sequences.flatMap((s) => s.commands.flatMap((c, i) => {
    if (c.set !== 0 || c.cmd !== CAMERA_PARAMS) return [];
    const v = new DataView(c.bytes.buffer, c.bytes.byteOffset, c.bytes.byteLength);
    const before = s.commands.slice(0, i).map((b) => `${b.set}:${b.cmd}`).join(' ');
    return [`${s.name} a${(s.word >>> 1) & 0x7f} after [${before}] flags ${v.getUint8(4)} time ${v.getFloat32(8, true)}`];
  }));
}

describe.skipIf(!HAVE)(`the lens animations' CAMERA_PARAMS on the disc (B343)${HAVE ? '' : ' (SOCOM_DISC with RUN/MP6.ZDB absent)'}`, () => {
  /** By map, the lens animations of its two sets, every copy. */
  const maps = new Map<string, ZAnimAnimation[]>();
  const archives: string[] = [];

  beforeAll(async () => {
    const source = new FsAssetSource(DISC);
    for (const file of readdirSync(RUN).filter((f) => /\.ZDB$/i.test(f)).sort()) {
      const map = file.replace(/\.ZDB$/i, '').toUpperCase();
      archives.push(map);
      const lenses: ZAnimAnimation[] = [];
      for (const member of EFFECT_ARCHIVES)
        for (const set of parseAnimSets(Zar.parse(await readZdbMember(source, `RUN/${file}`, member))).sets)
          lenses.push(...set.anims.filter((a) => /_lens_fx$/.test(a.name)));
      if (lenses.length) maps.set(map, lenses);
    }
  }, 300_000);

  it('on every map the thermal and the goggles animations restore the camera at the start; the plain scope, starlight and binoculars ones hold no CAMERA_PARAMS', () => {
    expect(archives).toHaveLength(34);
    expect([...maps.keys()]).toEqual(archives);
    for (const [map, lenses] of maps) {
      const by = (name: string): ZAnimAnimation[] => lenses.filter((a) => a.name === name);
      for (const name of RESTORING) {
        expect(by(name).map(cameraParams), `${map} ${name}`).toEqual([[`restore_lensfx a1 after [0:${VALVE}] flags ${RESTORE} time 0`]]);
        // No special sequence (damage, activation, execution, cleanup): nothing of the animation runs inside its start.
        expect(by(name)[0]!.params.seqOffsets, `${map} ${name}`).toEqual([0, 0, 0, 0]);
      }
      for (const name of KEEPING) expect(by(name).map(cameraParams), `${map} ${name}`).toEqual([[]]);
    }
  });

  it('the page follows the disc: a scope keeps its +300 exactly where its own lens animation holds no restore', () => {
    expect(maps.size).toBeGreaterThan(0);
    for (const [map, lenses] of maps)
      for (let state = 5; state <= 12; state++)
        for (const thermal of [false, true])
          for (const night of [false, true]) {
            const name = lensAnimationOf(state, thermal, night);
            const restores = lenses.filter((a) => a.name === name).some((a) => cameraParams(a).length > 0);
            expect([map, state, name, viewRangeExtra(state, thermal)]).toEqual([map, state, name, restores ? 0 : 300]);
          }
  });
});
