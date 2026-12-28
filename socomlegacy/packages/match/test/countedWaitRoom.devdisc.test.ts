// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { decodeEffectProgram, parseAnimSets, type EffectOp, type EffectProgram } from '@s2u/scene';
import { EffectRun, type EffectHost } from '../../viewer/src/effectRunner';
import { effectInstanceLimit } from '../../viewer/src/effects';
import { loadSimMap } from '../../viewer/src/simMap';
import { ROOM_SKIP_EFFECTS_READING, WorldState } from '../../viewer/src/worldState';

/**
 * H494 (the owner's ruling of 2026-12-13, R2503: a counted WAIT in the original's game frames; viewer `effectRunner.ts`
 * `COUNTED_WAIT_FRAME_READING`) in the ROOM. The room runs the shared runner three ways: its doors (`DoorSet`, viewer
 * `doors.ts`), its world (`WorldState`, viewer `worldState.ts`, with `skip_effects` reading 1: ROOM_SKIP_EFFECTS_READING)
 * and its lever gates (`GateSet`, viewer `gates.ts`); its cranes read their programs without running them (`CraneSet`).
 * The census (dev disc; skipped, and said, without `SOCOM_DISC`):
 * - every map file's `CZANIM` and `MZANIM`: the counted WAITs (flag 0x10) by archive -- `CZANIM`'s are the common
 *   effects', run by the pages alone (the room's world skips the effects, SUP-03);
 * - every multiplayer map through the room's own loader (`loadSimMap`): NONE in a door program, a lever program or a
 *   crane program (a future map or a missed class fails here);
 * - the counted WAITs the room's world can reach -- an action's animation, a destructible's death, a door's CALL, and
 *   every CALL from those -- listed exactly, BY PROGRAM IDENTITY (corrected 2026-12-14 on the review's findings 1 and 2:
 *   the first census kept the last program of a name and took every reached WAIT as started). None is reached from an
 *   action (whose run, while alive, refuses the press: `WorldState.actionRefusal`). Each is the last command of its
 *   sequence (an IF's ENDIF aside) and holds only the particle source before it: no node, valve, weapon or call waits on
 *   one, so nothing a player can hit or stand on moves by the change. Whether it STARTS in the room: the room's host
 *   draws 0.5 for a run that is not an autostart, so a WAIT under `IF RANDOM_WEIGHT 0.25` never starts there -- MP1's
 *   four `toilet_flypart` WAITs and MP9's two 80-frame ones -- while MP9's 100-frame WAITs under 0.5 do (3.35 s, tick
 *   201, where they ran 1.67 s): held on the real host below. What lengthens is the run's life, which the room reads
 *   only through the instance limit a CALL meets (`WorldState.instanceFree`, asked by `callAnimation` alone; a death's own
 *   run meets none): for MP6's `gastank_explode` and MP73's `blowout_fire1/2` (limit 1) a second CALL inside the run is
 *   refused for N game frames (the original's) where it was N room ticks -- `blowout_fire1`, 4 frames: 9 room ticks, was
 *   4. MP7's `destroy_lamp` invalidates itself before its WAIT, so a second start is refused for the round either way.
 */

const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : null;
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '';
const RUN = DISC ? join(DISC, 'RUN') : '';
const HAVE_DISC = RUN !== '' && existsSync(RUN) && readdirSync(RUN).some((f) => /\.ZDB$/i.test(f));

type Wait = Extract<EffectOp, { op: 'wait' }>;
const counted = (p: EffectProgram): [Wait, number, number][] =>
  p.sequences.flatMap((s, si) => s.ops.flatMap((o, i) => (o.op === 'wait' && o.frames !== null ? [[o, si, i] as [Wait, number, number]] : [])));
const calls = (p: EffectProgram): string[] =>
  p.sequences.flatMap((s) => s.ops.flatMap((o) => (o.op === 'call' ? [o.anim.toLowerCase()] : [])));
/** The room's world's draw for a run that is not an autostart (`WorldState`'s `sceneHost.random`); an IF's RANDOM_WEIGHT holds at <= p. */
const ROOM_RANDOM_DRAW = 0.5;

/**
 * Every counted WAIT the room's world can reach, by program identity (a CALL's, an action's and a door CALL's program the
 * FIRST of its name, `WorldState.program`; a death's its OWN bound program, `@k` the k-th definition of a repeated name):
 * `map program#sequence[op] frames entry starts limit` -- whether the WAIT starts in the room (its IF's RANDOM_WEIGHT p
 * against the room's draw, `ROOM_RANDOM_DRAW`), and the instance limit a CALL meets (`effectInstanceLimit`; a death's own
 * run meets none: `WorldState.instanceFree` is asked by `callAnimation` alone). The census pins it.
 */
const ROOM_WORLD_COUNTED: readonly string[] = [
  'MP1 toilet_flypart1#2[2] 100 call<outhouse1 never(p0.25) limit=none', 'MP1 toilet_flypart1#3[2] 80 call<outhouse1 never(p0.25) limit=none',
  'MP1 toilet_flypart2#2[2] 100 call<outhouse2 never(p0.25) limit=none', 'MP1 toilet_flypart2#3[2] 80 call<outhouse2 never(p0.25) limit=none',
  'MP6 gastank_explode#0[1] 2 call<truck_stop_hitme starts limit=1', 'MP6 gastank_explode#1[1] 1 call<truck_stop_hitme starts limit=1',
  'MP62 destroy_aklite#0[1] 2 call<hit_drug_bulb01|call<hit_drug_bulb04|call<hit_drug_bulb05|call<hit_drug_bulb06 starts limit=none',
  'MP7 destroy_lamp#1[1] 2 call<sealtable1@1|call<sealtable2@1|death starts limit=1 self-invalidates',
  'MP7 shoot_firepit#0[2] 3 death starts limit=death-unlimited',
  'MP7 stick_hit1#1[1] 3 death starts limit=death-unlimited', 'MP7 stick_hit2#1[1] 3 death starts limit=death-unlimited',
  'MP7 stick_hit3#1[1] 3 death starts limit=death-unlimited',
  'MP73 blowout_fire1#0[2] 4 call<destroy_comm_wall starts limit=1', 'MP73 blowout_fire2#0[2] 4 call<destroy_comm_wall starts limit=1',
  ...(['bbox', 'gcrate'] as const).flatMap((k) => {
    const by = Array.from({ length: k === 'bbox' ? 9 : 8 }, (_, n) => `call<${k}_destroy@${n}`).join('|');
    return [`MP9 ${k}_part_fly@0#1[2] 100 ${by} starts(p0.5) limit=none`, `MP9 ${k}_part_fly@0#2[2] 80 ${by} never(p0.25) limit=none`];
  }),
];

/** The room tick (the room steps its world at 60 Hz) on which a lone counted sequence ends, from `update(0)`. */
function roomEndTick(ops: readonly EffectOp[]): number {
  const host: EffectHost = { begin: () => undefined, test: () => true, random: () => 0 };
  const run = new EffectRun({ name: 'census', root: 0, flags: 0, nodes: ['NA'], sequences: [{ name: 's', activation: 1, ops: [...ops] }] }, host);
  run.update(0);
  let k = 0;
  while (!run.finished && k < 1000) { k++; run.update(1 / 60); }
  return k;
}

describe.skipIf(!HAVE_DISC)(`H494: the counted WAITs the room can run${HAVE_DISC ? '' : ' (SOCOM_DISC with RUN/*.ZDB absent: skipped)'}`, () => {
  it('every map file: 1,705 counted WAITs, 1,088 in the common effects (CZANIM, the pages\' alone), 617 in the maps\' own sets', () => {
    let c = 0, m = 0;
    for (const file of readdirSync(RUN).filter((f) => /\.ZDB$/i.test(f))) {
      const bytes = new Uint8Array(readFileSync(join(RUN, file)));
      const toc = parseZdb(bytes);
      for (const member of ['CZANIM.ZAR', 'MZANIM.ZAR'] as const) {
        let n = 0;
        try {
          for (const set of parseAnimSets(Zar.parse(zdbMember(bytes, toc, member))).sets) for (const a of set.anims) n += counted(decodeEffectProgram(a)).length;
        } catch { continue; }
        if (member === 'CZANIM.ZAR') c += n; else m += n;
      }
    }
    expect([c + m, c, m]).toEqual([1705, 1088, 617]);
  });

  it('the multiplayer maps through the room\'s loader: none in a door, lever or crane program; the world\'s reach by program identity, none from an action, each closing its sequence', async () => {
    const found: string[] = [];
    let doors = 0, levers = 0, cranes = 0;
    for (const file of readdirSync(RUN).filter((f) => /^MP\d+\.ZDB$/i.test(f)).sort()) {
      const stem = file.replace(/\.ZDB$/i, '');
      const map = await loadSimMap(new FsAssetSource(DISC), `RUN/${file}`);
      const doorP = (map.doors ?? []).flatMap((d) => d.programs);
      const leverP = (map.gates ?? []).flatMap((g) => g.levers.map((l) => l.program));
      const scene = (map.meta?.scene?.programs ?? []).map((p) => p.program);
      const craneP = scene.filter((p) => /^(translate_hook|sound_hook|crane_onoff)_\d$/i.test(p.name));
      doors += doorP.length; levers += leverP.length; cranes += craneP.length;
      for (const [what, ps] of [['door', doorP], ['lever', leverP], ['crane', craneP]] as const) {
        for (const p of ps) expect(counted(p).map(([, si, i]) => `${stem} ${what} ${p.name}#${si}[${i}]`)).toEqual([]);
      }
      // Program identity (the review of 2026-12-14, finding 2): a CALL, an action and a door's CALL take the FIRST program
      // of the name (`WorldState.program`); a death runs its OWN bound program (`SceneHealth`'s `d.program`).
      const first = (name: string): EffectProgram | undefined => scene.find((p) => p.name.toLowerCase() === name.toLowerCase());
      const label = (p: EffectProgram): string => {
        const same = scene.filter((q) => q.name.toLowerCase() === p.name.toLowerCase());
        const k = same.indexOf(p);
        return k < 0 ? `${p.name.toLowerCase()}@bound` : same.length > 1 ? `${p.name.toLowerCase()}@${k}` : p.name.toLowerCase();
      };
      const entry = new Map<EffectProgram, Set<string>>();
      const reach = (p: EffectProgram | undefined, why: string): boolean => {
        if (!p) return false;
        const s = entry.get(p) ?? new Set<string>();
        const fresh = s.size === 0;
        s.add(why); entry.set(p, s);
        return fresh;
      };
      for (const a of map.meta?.actions ?? []) if (a.anims[0]) reach(first(a.anims[0]), 'action');
      for (const d of map.meta?.scene?.destructibles ?? []) reach(d.program, 'death');
      for (const p of doorP) for (const c of calls(p)) reach(first(c), 'doorcall');
      for (let grew = true; grew;) {
        grew = false;
        for (const p of [...entry.keys()]) for (const c of calls(p)) if (reach(first(c), `call<${label(p)}`)) grew = true;
      }
      for (const [p, why] of entry) {
        const called = [...why].some((w) => w.startsWith('call<'));
        for (const [w, si, i] of counted(p)) {
          const ops = p.sequences[si]!.ops;
          expect(ops.slice(i + 1).every((o) => o.op === 'endif'), `${stem} ${label(p)}#${si}[${i}] closes its sequence`).toBe(true);
          expect(ops.slice(0, i).some((o) => o.op === 'particles'), `${stem} ${label(p)}#${si}[${i}] holds a particle source`).toBe(true);
          // The room's host draws 0.5 for a run that is not an autostart (`WorldState`'s `sceneHost.random`), and an IF's
          // RANDOM_WEIGHT holds at a draw <= p (`EffectRun.holds`): the enclosing IF's p decides whether the WAIT starts.
          const gate = ops.slice(0, i).reverse().find((o) => o.op === 'if');
          const random = gate && gate.op === 'if' ? gate.conditions.find((c) => c.kind === 'random') : undefined;
          const starts = random && random.kind === 'random' ? (ROOM_RANDOM_DRAW <= random.p ? `starts(p${random.p})` : `never(p${random.p})`) : 'starts';
          const lim = called ? effectInstanceLimit(p.flags) : 'death-unlimited';
          const self = p.sequences.some((q) => q.ops.some((o) => o.op === 'invalidate' && (o.anim ?? p.name).toLowerCase() === p.name.toLowerCase()));
          found.push(`${stem} ${label(p)}#${si}[${i}] ${w.frames} ${[...why].sort().join('|')} ${starts} limit=${lim ?? 'none'}${self ? ' self-invalidates' : ''}`);
        }
      }
    }
    expect([doors > 0, levers > 0, cranes > 0]).toEqual([true, true, true]);   // each class was reached, so its zero means something
    expect(found.sort()).toEqual([...ROOM_WORLD_COUNTED].sort());
    expect(found.filter((f) => f.includes('action'))).toEqual([]);
  });

  it('the actual host gate: a room world runs MP1\'s outhouse death -- its parts\' WAITs never start; MP9\'s crate death -- the 100-frame WAIT does', async () => {
    /** The room tick (60 Hz) on which the last run of `callee` ends, after the destructible whose program is `death` dies in a room-like world. */
    const endTick = async (stem: string, death: string, callee: string): Promise<number> => {
      const map = await loadSimMap(new FsAssetSource(DISC), `RUN/${stem}.ZDB`);
      const world = new WorldState(map.meta!, map.ground, map.grid);
      world.skipEffects = ROOM_SKIP_EFFECTS_READING;                  // as room.ts builds its world
      world.applyInitial();
      const d = map.meta!.scene!.destructibles.find((x) => x.program.name.toLowerCase() === death)!;
      expect(d, `${stem} ${death}`).toBeDefined();
      world.runProgram(d.program, { root: d.root, nodes: d.nodes, caller: d.targetPath, valve: null, silent: world.skipEffects });
      expect(world.running(callee), `${stem}: ${callee} called`).toBe(true);
      let k = 0;
      while (world.running(callee) && k < 1000) { k++; world.step(1 / 60); }
      return k;
    };
    const mp1 = await endTick('MP1', 'outhouse1', 'toilet_flypart1');
    const mp9 = await endTick('MP9', 'gcrate_destroy', 'gcrate_part_fly');
    console.log(`HOSTGATE MP1 ${mp1} MP9 ${mp9}`);
    expect(mp1).toBeLessThan(201);                                     // the part's own 1 s wait and 1 s fade govern
    expect(mp9).toBe(201);                                             // the p 0.5 branch's 100 frames: tick 201
  });

  it('their runs\' life at the room\'s 60 Hz is the original\'s N game frames: 1 -> 3 ticks, 2 -> 5, 3 -> 7, 4 -> 9, 80 -> 161, 100 -> 201', () => {
    const lone = (frames: number): EffectOp[] => [{ op: 'wait', seconds: 0, range: 0, frames }];
    expect([1, 2, 3, 4, 80, 100].map((n) => roomEndTick(lone(n)))).toEqual([3, 5, 7, 9, 161, 201]);
  });
});
