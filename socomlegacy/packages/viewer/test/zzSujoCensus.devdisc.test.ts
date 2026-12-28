// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseRdr, parseZdb, Zar, zdbMember, type ZdbEntry } from '@s2u/archive';
import { FsAssetSource } from '@s2u/archive/node';
import { decodeEffectProgram, parseAnimSets, type EffectProgram } from '@s2u/scene';
import { ACTION_TYPE_CODES, actionRecordsOf, actionTeamAllows, actionTeamMask, type MapAction } from '../src/mapActions';
import type { SceneMeta } from '../src/sceneHealth';
import { loadSimMap } from '../src/simMap';
import { CALL_FREE_INSTANCE_READING } from '../src/worldState';

/**
 * LANE SJ-CARRY round 5 (the second reader's r4 review; EVIDENCE for the box, no source change): two rules of this lane
 * reach EVERY map, not Sujo alone. A census of both over every map file on the dev disc (`RUN/*.ZDB`, loaded as the room
 * loads one, `loadSimMap`; modelled on the lane's round-4 box census, the `SJSHAPE` lines, and on
 * `match/test/airstrikeRadios.devdisc.test.ts`'s loading). It PRINTS (one console.log at the end); it asserts that
 * every map loaded and that no map's action or animation data failed to decode.
 *
 * - `SJDECODE` (round 6, the second reader's r5 item 2): the readers never throw -- a failed `READERM.ZAR`/`actions.rdr`
 *   or a failed walk of the map's graph leaves no actions (`./mapActions` `readMapActions`), a failed `MZANIM.ZAR` leaves
 *   no scene (`./mapMeta` `readMapMeta`) -- so an empty inventory alone does not say "none". Here the decoders the
 *   readers call are called directly on the map's bytes (`actionRecordsOf(parseRdr(...))` on `actions.rdr`;
 *   `parseAnimSets(Zar.parse(...))` on `MZANIM.ZAR`, then `decodeEffectProgram` on each animation), so a throw is seen,
 *   and the readers' own diagnostic for the actions' placement walk is read: `ok`, `FAILED: why`, or `absent` (the member
 *   or the key is not in the archive). The readers' behaviour for the game is not changed.
 * - `SJTEAM` -- the team gate (`ACTION_TEAM_GATE_READING`, `./mapActions` `actionTeamAllows`; the room's
 *   `match/src/room.ts` refuses a press with it, `FUN_00592d50` D:L452003-452011): each action record carrying a `team`
 *   entry, its folded mask (`actionTeamMask`, `FUN_00533c10` D:L400723-400762), the side the mask refuses (the seats'
 *   words `ACTION_TEAM_WORDS`), and whether the room's press reaches the gate (`reachedByPress`): a tcm row of type
 *   ACT_BREACH, MPBOMB or SATCHEL is refused first (`room.ts`'s action event, `TCM_ROW_TYPE_PLACEHOLDER`), and a non-tcm
 *   record that is not a SWITCH. Before this lane the room let either side press such a record.
 * - `SJCALL` -- the free-instance rule (`CALL_FREE_INSTANCE_READING`, `./worldState` `instanceFree`, `FUN_00270ef0`
 *   D:L119142-119216): each `CALL_ANIMATION` in each of the map's scene programs (the first program of each name, as the
 *   world's `program()` picks), its callee's copy bit 0x80 and whether a second start finds an instance while the first
 *   runs: `no` without the copy bit, or with it and a live limit `(flags & 0x7ffff) >> 13` of 1; `yes` with it and no
 *   limit (0) or a limit above 1; `unknown` when the map's set holds no animation of the name (the page's common effect,
 *   `COMMON_EFFECT_CALL_READING`; the room starts nothing). Static: whether a caller ever runs twice while its callee
 *   runs is not asked here. A door's own call (`doorCall`) is not a scene program's op and is not counted.
 *
 * Off the dev disc (`SOCOM_DISC`, else `<SOCOM_PC_ROOT>/game/disc`), skipped -- and said so in the suite's title.
 */
const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? join(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => !!d && existsSync(join(d, 'RUN')) && readdirSync(join(d, 'RUN')).some((f) => /\.ZDB$/i.test(f)));

const SIDES = ['seal', 'terrorist'] as const;
const hex = (n: number): string => `0x${(n >>> 0).toString(16).padStart(8, '0')}`;
const why = (e: unknown): string => (e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ');

/** A member the archive holds, as `zdbMember` finds one (a disc path ending with the name, case aside). */
const holds = (toc: readonly ZdbEntry[], member: string): boolean => toc.some((e) => e.name.toLowerCase().endsWith(member.toLowerCase()));

/** `ok`, `absent` or `FAILED: why`. */
type Decode = string;

/**
 * The actions' decode: `actions.rdr` in `READERM.ZAR` through the decoders `readActionRecords` calls, then the reader's
 * own diagnostic for its placement walk (`readMapActions`: `actions: <stem>_GEO.ZED: ...`; a node not placed is a
 * record dropped, not a failure: counted apart).
 */
function decodeActions(bytes: Uint8Array, toc: ZdbEntry[], readerLines: readonly string[]): { state: Decode; records: number; unplaced: number } {
  const unplaced = readerLines.filter((l) => /^actions: node .* is not placed$/.test(l)).length;
  if (!holds(toc, 'READERM.ZAR')) return { state: 'absent', records: 0, unplaced };
  let records = 0;
  try {
    const readerm = Zar.parse(zdbMember(bytes, toc, 'READERM.ZAR'));
    const key = readerm.root.children.find((k) => k.name.toLowerCase() === 'actions.rdr');
    if (!key) return { state: 'absent', records: 0, unplaced };
    records = actionRecordsOf(parseRdr(readerm.data(key))).length;
  } catch (e) {
    return { state: `FAILED: ${why(e)}`, records, unplaced };
  }
  const walk = readerLines.find((l) => l.startsWith('actions: ') && !/^actions: node .* is not placed$/.test(l));
  return { state: walk ? `FAILED: ${walk}` : 'ok', records, unplaced };
}

/** The animations' decode: `MZANIM.ZAR` as `readMapMeta` parses it, each animation through `decodeEffectProgram`. */
function decodeScene(bytes: Uint8Array, toc: ZdbEntry[], scene: SceneMeta | undefined): { state: Decode; anims: number } {
  if (!holds(toc, 'MZANIM.ZAR')) return { state: 'absent', anims: 0 };
  let anims: ReturnType<typeof parseAnimSets>['sets'][number]['anims'];
  try {
    anims = parseAnimSets(Zar.parse(zdbMember(bytes, toc, 'MZANIM.ZAR'))).sets.flatMap((s) => s.anims);
  } catch (e) {
    return { state: `FAILED: ${why(e)}`, anims: 0 };
  }
  const bad: string[] = [];
  for (const a of anims) { try { decodeEffectProgram(a); } catch (e) { bad.push(`${a.name}: ${why(e)}`); } }
  if (bad.length) return { state: `FAILED: ${bad.length} of ${anims.length} animations do not decode (first ${bad[0]})`, anims: anims.length };
  if (!scene) return { state: 'FAILED: the archive decodes but the map carries no scene', anims: anims.length };
  return { state: 'ok', anims: anims.length };
}

/** Whether the room's press of record `a` reaches the team gate (`match/src/room.ts`, the action event). */
function reachedByPress(a: MapAction): string {
  if (a.tcm) {
    const first = ['ACT_BREACH', 'MPBOMB', 'SATCHEL'].some((t) => a.typeCode === ACTION_TYPE_CODES[t]);
    return first ? `no: type ${a.type} refused first` : 'yes';
  }
  return a.typeCode === ACTION_TYPE_CODES['SWITCH'] ? 'yes' : `no: type ${a.type} refused first`;
}

/** Whether a second start of `callee` finds an instance while the first runs (`instanceFree`'s rule, statically). */
function whileRunning(callee: EffectProgram | undefined): string {
  if (!callee) return 'unknown: no animation of the name in the map set (the page common effect; the room starts nothing)';
  if ((callee.flags & 0x80) === 0) return 'no';
  const limit = (callee.flags & 0x7ffff) >> 13;
  return limit === 0 ? 'yes (no limit)' : limit === 1 ? 'no (copy bit, limit 1)' : `yes (up to ${limit} live)`;
}

describe.skipIf(!DISC)(`LANE SJ-CARRY round 5: the every-map census of the team gate and the free-instance rule (SJDECODE, SJTEAM, SJCALL lines)${DISC ? '' : ' -- skipped: SOCOM_DISC / SOCOM_PC_ROOT absent, no dev disc'}`, () => {
  it('prints, for every map on the disc, its decode, each team-gated record and each CALL_ANIMATION callee; every map loaded and decoded', async () => {
    expect(CALL_FREE_INSTANCE_READING).toMatch(/copy bit 0x80/);
    const lines: string[] = [];
    const stems = readdirSync(join(DISC!, 'RUN')).filter((f) => /\.ZDB$/i.test(f)).map((f) => f.replace(/\.ZDB$/i, '').toUpperCase()).sort();
    const loaded: string[] = [], failed: string[] = [], undecoded: string[] = [];
    const all = {
      team: 0, refusesSeal: 0, refusesTerrorist: 0, refusesBoth: 0, reached: 0, actionsFailed: 0, actionsAbsent: 0,
      calls: 0, copy0: 0, copy1: 0, unknown: 0, noSecond: 0, sceneFailed: 0, sceneAbsent: 0,
    };
    try {
      for (const stem of stems) {
        let map: Awaited<ReturnType<typeof loadSimMap>>;
        try { map = await loadSimMap(new FsAssetSource(DISC!), `RUN/${stem}.ZDB`); } catch (e) {
          failed.push(stem);
          lines.push(`SJCENSUS ${stem} FAILED ${why(e)}`);
          continue;
        }
        loaded.push(stem);
        const bytes = new Uint8Array(readFileSync(join(DISC!, 'RUN', `${stem}.ZDB`)));
        const toc = parseZdb(bytes);
        const acts = decodeActions(bytes, toc, map.meta?.diagnostics ?? []);
        const scn = decodeScene(bytes, toc, map.meta?.scene);
        lines.push(`SJDECODE ${stem} actions=${acts.state} scene=${scn.state} records=${acts.records} unplaced=${acts.unplaced} animations=${scn.anims}`);
        const actionsFailed = acts.state.startsWith('FAILED') ? 1 : 0, sceneFailed = scn.state.startsWith('FAILED') ? 1 : 0;
        if (actionsFailed) undecoded.push(`${stem} actions ${acts.state}`);
        if (sceneFailed) undecoded.push(`${stem} scene ${scn.state}`);
        all.actionsFailed += actionsFailed; all.sceneFailed += sceneFailed;
        if (acts.state === 'absent') all.actionsAbsent++;
        if (scn.state === 'absent') all.sceneAbsent++;

        const actions = map.meta?.actions ?? [];
        let team = 0, refSeal = 0, refTer = 0, refBoth = 0, reached = 0;
        actions.forEach((a, i) => {
          if (a.teams === undefined) return;
          team++;
          const refused = SIDES.filter((s) => !actionTeamAllows(a, s));
          if (refused.length === 2) refBoth++; else if (refused[0] === 'seal') refSeal++; else if (refused[0] === 'terrorist') refTer++;
          const press = reachedByPress(a);
          if (press === 'yes') reached++;
          lines.push(`SJTEAM ${stem} ${i}:${a.node} team=${hex(actionTeamMask(a))} refuses=${refused.length ? refused.join(',') : 'none'} entries=[${a.teams.join(',')}] type=${a.type} tcm=${a.tcm ? 1 : 0} reachedByPress=${press}`);
        });
        lines.push(`SJTEAM ${stem} TOTAL actions=${acts.state} decodeFailed=${actionsFailed} records=${actions.length} withTeam=${team} refusesSeal=${refSeal} refusesTerrorist=${refTer} refusesBoth=${refBoth} reachedByPress=${reached}`);
        all.team += team; all.refusesSeal += refSeal; all.refusesTerrorist += refTer; all.refusesBoth += refBoth; all.reached += reached;

        const programs = new Map<string, EffectProgram>();
        for (const p of map.meta?.scene?.programs ?? []) if (!programs.has(p.program.name.toLowerCase())) programs.set(p.program.name.toLowerCase(), p.program);
        let calls = 0, copy0 = 0, copy1 = 0, unknown = 0, noSecond = 0;
        for (const caller of programs.values()) {
          caller.sequences.forEach((seq, si) => seq.ops.forEach((op, k) => {
            if (op.op !== 'call') return;
            calls++;
            const callee = programs.get(op.anim.toLowerCase());
            const can = whileRunning(callee);
            if (!callee) unknown++; else if ((callee.flags & 0x80) === 0) copy0++; else copy1++;
            if (can.startsWith('no')) noSecond++;
            const bit = callee ? ((callee.flags & 0x80) !== 0 ? 1 : 0) : '?';
            lines.push(`SJCALL ${stem} ${caller.name} -> ${op.anim} copyBit=${bit} canBeCalledWhileRunning=${can} flags=${callee ? `0x${callee.flags.toString(16)}` : '-'} seq=${si} op=${k}${op.place !== undefined ? ' place' : ''}`);
          }));
        }
        lines.push(`SJCALL ${stem} TOTAL scene=${scn.state} decodeFailed=${sceneFailed} programs=${programs.size} calls=${calls} copyBit0=${copy0} copyBit1=${copy1} unknown=${unknown} noSecondStart=${noSecond}`);
        all.calls += calls; all.copy0 += copy0; all.copy1 += copy1; all.unknown += unknown; all.noSecond += noSecond;
      }
      lines.push(`SJTEAM TOTAL maps=${loaded.length} actionsDecodeFailed=${all.actionsFailed} actionsAbsent=${all.actionsAbsent} withTeam=${all.team} refusesSeal=${all.refusesSeal} refusesTerrorist=${all.refusesTerrorist} refusesBoth=${all.refusesBoth} reachedByPress=${all.reached}`);
      lines.push(`SJCALL TOTAL maps=${loaded.length} sceneDecodeFailed=${all.sceneFailed} sceneAbsent=${all.sceneAbsent} calls=${all.calls} copyBit0=${all.copy0} copyBit1=${all.copy1} unknown=${all.unknown} noSecondStart=${all.noSecond}`);
      lines.push(`SJCENSUS TOTAL maps=${stems.length} loaded=${loaded.length} failed=${failed.length}${failed.length ? ` (${failed.join(' ')})` : ''} decodeFailed=${undecoded.length}`);
    } finally {
      console.log(lines.join('\n'));
    }
    expect(stems.length).toBeGreaterThan(0);
    expect(failed).toEqual([]);
    expect(loaded).toEqual(stems);
    // Round 6: a map whose actions or animations failed to decode is not a map with none; 'absent' is not a failure.
    expect(undecoded).toEqual([]);
  }, 1_800_000);
});
