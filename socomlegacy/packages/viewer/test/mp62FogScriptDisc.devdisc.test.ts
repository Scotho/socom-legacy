// @vitest-environment node
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { GAME_FRAME_DT, type EffectProgram } from '@s2u/scene';
import { ambientOf, effectProgramsFromDisc, effectsFromDisc } from '../src/effectData';
import { Effects } from '../src/effects';
import { lensAnimationOf } from '../src/sights';

/**
 * LATER 1669, the Fable delta's F2 (dev-disc; reading, pending review): whether the port runs the disc's
 * `fog_color_indoors_mp62` -- mp62's mission animation (MZANIM.ZAR, `Anim_Params` flags 0x21: activation 1, a self-start)
 * whose one sequence is a forever WHILE, a 0.03 s WAIT, and `IF set 0 cmd 66` (CAMERA_INDOORS) with set 0's command 69 in
 * both branches -- so that command 66's tick (r0004 0x00294b10, D4:L146402-146433) and its colour write run at the
 * script's own cadence. The original starts every self-starting animation of the set at the load (`FUN_0026c600`
 * D:L116351-116371, the start bit read as `params.flags & 3` == 1: research 209 `AUTOSTART_INITIAL_READING`); the port's
 * `EffectData.ambient` kept only those that draw, and this program draws nothing. Off the dev disc (`SOCOM_DISC`, else
 * `<SOCOM_PC_ROOT>/game/disc`), skipped -- and said so.
 */

const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : null;
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '';
const RUN = DISC ? join(DISC, 'RUN') : '';
const HAVE = RUN !== '' && existsSync(join(RUN, 'MP62.ZDB'));
const SCRIPT = 'fog_color_indoors_mp62';

/** The port's rule before the fold: a self-starting program that draws (particles, a light, or a call that draws). */
function drawsOnly(programs: readonly EffectProgram[], autoStart: readonly string[]): string[] {
  const byName = new Map(programs.map((p) => [p.name.toLowerCase(), p]));
  const draws = (name: string, depth = 0): boolean => {
    const p = byName.get(name.toLowerCase());
    if (!p || depth > 4) return false;
    return p.sequences.some((s) => s.ops.some((o) => o.op === 'particles' || o.op === 'light' || (o.op === 'call' && draws(o.anim, depth + 1))));
  };
  return autoStart.filter((n) => draws(n));
}

describe.skipIf(!HAVE)(`mp62's fog_color_indoors_mp62 runs, and command 66 at each WAIT (the Fable delta's F2)${HAVE ? '' : ' (SOCOM_DISC with RUN/MP62.ZDB absent)'}`, () => {
  it('the disc program is the one the note describes, and mp62\'s ambient list holds it', async () => {
    const data = await effectsFromDisc(new FsAssetSource(DISC), 'RUN/MP62.ZDB', 'MP62');
    const p = data.programs.find((q) => q.name === SCRIPT)!;
    expect(p).toBeDefined();
    expect(p.flags & 3).toBe(1);
    expect(p.sequences.map((s) => s.ops.map((o) => o.op === 'other' ? `cmd ${o.cmd}` : o.op))).toEqual([
      ['while', 'wait', 'if', 'cmd 69', 'else', 'cmd 69', 'endif', 'endWhile'],
    ]);
    const wait = p.sequences[0]!.ops[1]!;
    expect(wait.op === 'wait' && Math.fround(wait.seconds)).toBe(Math.fround(0.03));
    expect(p.sequences[0]!.ops[2]).toEqual({ op: 'if', conditions: [{ kind: 'other', cmd: 66, set: 0 }] });
    expect(data.ambient).toContain(SCRIPT);
  }, 120_000);

  it('driven at the game rate, command 66 is asked (and its write made) once a WAIT: 30 times in 30 game frames', async () => {
    const data = await effectsFromDisc(new FsAssetSource(DISC), 'RUN/MP62.ZDB', 'MP62');
    const fx = new Effects(() => 0.5);
    const asked: boolean[] = [];
    fx.setCameraIndoors(() => true, (inside) => asked.push(inside));
    fx.setData(data);
    const perFrame: number[] = [];
    for (let f = 0; f < 30; f++) {
      const before = asked.length;
      fx.update(GAME_FRAME_DT, null, false);
      perFrame.push(asked.length - before);
    }
    fx.setData(null);
    // A 0.03 s WAIT against a 525/15734 s game frame: one WAIT runs out each frame, its leftover handed on.
    expect(perFrame.every((n) => n >= 1)).toBe(true);
    expect(asked.every((a) => a)).toBe(true);
    expect(asked.length).toBe(30);
  }, 120_000);

  it('the widened rule reaches mp62\'s script alone on the disc, and nothing it adds draws', async () => {
    const source = new FsAssetSource(DISC);
    const added: string[] = [];
    let maps = 0;
    for (const file of readdirSync(RUN).filter((f) => /\.ZDB$/i.test(f)).sort()) {
      const { all, mission } = await effectProgramsFromDisc(source, `RUN/${file}`);
      if (!mission.length) continue;
      maps++;
      const autoStart = mission.filter((p) => (p.flags & 3) === 1).map((p) => p.name);
      const before = new Set(drawsOnly(all, autoStart));
      const after = ambientOf(all, autoStart);
      for (const n of before) expect(after, `${file} lost ${n}`).toContain(n);
      for (const n of after) if (!before.has(n)) added.push(`${file.replace(/\.ZDB$/i, '')} ${n}`);
    }
    console.log(`F2 reach: ${maps} maps with a mission set; added ${JSON.stringify(added)}`);
    expect(maps).toBeGreaterThan(0);
    expect(added).toEqual([`MP62 ${SCRIPT}`]);
  }, 300_000);
});

/**
 * MP62-LENS-FOG's carry (research 456 s5; dev-disc; reading, pending review): the lens animations' STOP_ANIMATION (46) and
 * CALL_ANIMATION (45) of `fog_color_indoors_mp62` and `lightning_flash_bright` in mp62's mission set, read through the
 * port's reader (`effectsFromDisc` over `RUN/MP62.ZDB`'s `MZANIM.ZAR`, `@s2u/scene` `parseEffectPrograms`): the night
 * vision's and the thermal's activation-1 `NA` sequence stops both; the other lens animations' activation-1 sequence calls
 * the script, unconditionally. The page's rule (`Effects.lensAnimation`) runs these commands; this fails if the data differs.
 */
const STOPPERS = ['to_nvg_lens_fx', 'to_thermal_lens_fx'];
const CALLERS: Record<string, string> = {
  to_no_lens_fx: 'reset_transition_animations', to_scope_lens_fx: 'turnoniris', to_starlight_scope_lens_fx: 'turnoniris',
  to_first_person_lens_fx: 'turnoniris', to_third_person_lens_fx: 'turnoniris', to_binocs_lens_fx: 'turnoniris',
};

describe.skipIf(!HAVE)(`mp62's lens animations stop (46) and call (45) the fog script (research 456 s5)${HAVE ? '' : ' (SOCOM_DISC with RUN/MP62.ZDB absent)'}`, () => {
  it('the 46 / 45 commands of the named lens animations, each in an activation-1 sequence, none under an IF', async () => {
    const data = await effectsFromDisc(new FsAssetSource(DISC), 'RUN/MP62.ZDB', 'MP62');
    const found: string[] = [];
    for (const p of data.programs) {
      if (!/_lens_fx$/.test(p.name)) continue;
      for (const s of p.sequences) {
        let depth = 0;
        for (const o of s.ops) {
          if (o.op === 'if' || o.op === 'while') depth++;
          else if (o.op === 'endif' || o.op === 'endWhile') depth--;
          else if ((o.op === 'stopAnimation' || o.op === 'call') && /fog_color_indoors_mp62|lightning_flash_bright/.test(o.anim))
            found.push(`${p.name} ${s.name} a${s.activation} d${depth} ${o.op === 'call' ? 45 : 46} ${o.anim}`);
        }
      }
    }
    expect(found.sort()).toEqual([
      ...STOPPERS.flatMap((n) => [`${n} NA a1 d0 46 fog_color_indoors_mp62`, `${n} NA a1 d0 46 lightning_flash_bright`]),
      ...Object.entries(CALLERS).map(([n, s]) => `${n} ${s} a1 d0 45 ${SCRIPT}`),
    ].sort());
    expect(data.ambient).not.toContain('lightning_flash_bright');   // not started by the port: its stop is not built
  }, 120_000);

  it('driven: the night vision\'s and the thermal\'s animations stop 66\'s writes; every other view state\'s restarts them', async () => {
    const data = await effectsFromDisc(new FsAssetSource(DISC), 'RUN/MP62.ZDB', 'MP62');
    const fx = new Effects(() => 0.5);
    let writes = 0;
    fx.setCameraIndoors(() => false, () => { writes++; });
    fx.setData(data);
    const ticks = (n: number): number => { const before = writes; for (let i = 0; i < n; i++) fx.update(GAME_FRAME_DT, null, false); return writes - before; };
    expect(ticks(30)).toBe(30);
    for (const [on, off] of [[3, 1], [2, 0], [3, 4], [7, 1], [3, 5], [3, 12]] as const) {
      fx.lensAnimation(lensAnimationOf(on, on === 7, false));
      expect(ticks(30), `state ${on}`).toBe(0);
      fx.lensAnimation(lensAnimationOf(off, false, off === 12));
      expect(ticks(30), `state ${off}`).toBe(30);
    }
    fx.setData(null);
  }, 120_000);
});
