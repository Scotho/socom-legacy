// @vitest-environment node
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CAMPAIGN_STEMS, parseZdb, Zar, zdbMember, type ZarKey, type ZdbEntry } from '@s2u/archive';
import { FsAssetSource } from '@s2u/archive/node';
import {
  decodeEffectProgram, isDestructibleAnim, parseAnimSets, parseSceneGraph, type SceneNode, type ZAnimAnimation, type ZAnimArchive,
} from '@s2u/scene';
import { composeForgeSimMap } from '../../match/src/forgeSimMap';
import type { DoorSpec } from '../src/doors';
import { loadMap } from '../src/loadMap';
import { readActionRecords } from '../src/mapActions';
import { AUTOSTART_INITIAL_READING, readMapMeta, type MapMeta } from '../src/mapMeta';
import { placeRefs } from '../src/sceneHealth';
import { simMapFromBytes } from '../src/simMap';

/**
 * PAR-92 B4 and B5 (PARITY-2; research 319 §4.1): the twelve campaign maps' zAnim archives off the dev disc
 * (`SOCOM_DISC`, else `<SOCOM_PC_ROOT>/game/disc`; skipped -- and said so -- without it).
 *
 * Asserted, per campaign map (B4): every zAnim archive of the map reads (`CZAnim::Load` 0x26d370 refuses no parent,
 * D:L116925-116982, research 319 §1.1); `readMapMeta` carries no `meta: MZANIM.ZAR` line, has its `scene`, and has an
 * `initial` wherever the archive holds an init bit; `readDoors` drops no `DOOR` record for its swing "not in
 * MZANIM.ZAR" (a kick named but not in the mission set costs a line and is printed: research 92 §6, the kick is not
 * run); the destructibles are there exactly where the archive holds a kind-3 damage block (`isDestructibleAnim`). B5:
 * the room (`simMapFromBytes`), the page (`loadMap`) and a forge map on the campaign base (`composeForgeSimMap`) agree
 * on `initial`, `scene` and the doors (each `DOOR` record's node and programs).
 *
 * Printed, not asserted: research 319 §4.2's survey -- U1 (`otc_posechar` dumped, and how alike it is on the twelve),
 * U2 (who names it: every `CALL_ANIMATION`, `STOP_ANIMATION`, `PAUSE_ANIMATION` and `EXECUTE_ACTION` of the map's
 * archives, every `actions.rdr` record, its own start flags), U3 (the campaign maps' parents by value, by animation),
 * U4 (the multiplayer maps' in-range non-zero parents, the count B2's goldens wait on), and B2's reach: what the parent
 * moves in `readMapMeta` (against the same archive with every parent read as 0) and in `placeRefs` at run time.
 */

const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : null;
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '';
/** The 22 multiplayer maps (`packages/scene/test/golden/scene-graphs.json`), for U4. */
const MP = ['MP1', 'MP2', 'MP5', 'MP6', 'MP7', 'MP8', 'MP9', 'MP10', 'MP11', 'MP12', 'MP51', 'MP52', 'MP53', 'MP61', 'MP62',
  'MP64', 'MP71', 'MP72', 'MP73', 'MP81', 'MP82', 'MP83'];
const HAVE_DISC = DISC !== '' && [...MP, ...CAMPAIGN_STEMS].every((m) => existsSync(join(DISC, 'RUN', `${m}.ZDB`)));
const POSECHAR = 'otc_posechar';
const MISSION = /(^|[\\/])MZANIM\.ZAR$/i;

const hex = (n: number): string => `0x${(n >>> 0).toString(16)}`;
const bytesOf = (stem: string): Uint8Array => new Uint8Array(readFileSync(join(DISC, 'RUN', `${stem}.ZDB`)));
const hexBytes = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);

interface ReadArchive { member: string; zar: Zar; archive: ZAnimArchive | null; error: string | null }
/** Every zAnim archive a map's ZDB carries, by member name, parsed (or the reader's refusal). */
function zanimArchives(bytes: Uint8Array, toc: readonly ZdbEntry[]): ReadArchive[] {
  return toc.filter((e) => /ZANIM\.ZAR$/i.test(e.name)).map((e) => {
    const zar = Zar.parse(bytes.subarray(e.offset, e.offset + e.size));
    try {
      return { member: e.name, zar, archive: parseAnimSets(zar), error: null };
    } catch (err) {
      return { member: e.name, zar, archive: null, error: err instanceof Error ? err.message : String(err) };
    }
  });
}

/** A node reference's parent byte by kind (research 319 §2.2): 0, in the table, 0xf9, 0xfa, anything else. */
type ParentKind = 'zero' | 'inRange' | 'f9' | 'fa' | 'other';
function parentKind(byte: number, count: number): ParentKind {
  if (byte === 0) return 'zero';
  if (byte === 0xf9) return 'f9';
  if (byte === 0xfa) return 'fa';
  return byte < count ? 'inRange' : 'other';
}
const draws = (a: ZAnimAnimation): boolean => {
  try { return decodeEffectProgram(a).sequences.some((s) => s.ops.some((o) => o.op === 'particles' || o.op === 'light')); } catch { return false; }
};
interface ParentCount { zero: number; inRange: number; f9: number; fa: number; other: number; largest: number; byAnim: string[] }
/** The parents by kind over every archive, and each animation with a non-zero one, its references grouped. */
function countParents(archives: readonly { member: string; archive: ZAnimArchive | null }[]): ParentCount {
  const out: ParentCount = { zero: 0, inRange: 0, f9: 0, fa: 0, other: 0, largest: 0, byAnim: [] };
  for (const { member, archive } of archives) {
    for (const set of archive?.sets ?? []) {
      for (const a of set.anims) {
        out.largest = Math.max(out.largest, a.nodeRefs.length);
        const odd: string[] = [];
        let f9 = 0;
        a.nodeRefs.forEach((r, i) => {
          const byte = r.word & 0xff, kind = parentKind(byte, a.nodeRefs.length);
          out[kind]++;
          if (kind === 'f9') f9++;
          else if (kind !== 'zero') odd.push(`${i} ${r.name} (search ${r.search}${r.init.deactivate || r.init.saveActive || r.init.saveTranslation || r.init.saveRotation || r.init.saveParent ? ', init' : ''}) parent ${kind === 'inRange' ? `${byte} ${a.nodeRefs[byte]!.name}` : hex(byte)}`);
        });
        if (odd.length === 0 && f9 === 0) continue;
        const f9Refs = a.nodeRefs.filter((r) => (r.word & 0xff) === 0xf9);
        const f9Line = f9 ? `${f9} with parent 0xf9 (search ${[...new Set(f9Refs.map((r) => r.search))].join('/')}; ${f9Refs[0]!.name} .. ${f9Refs[f9Refs.length - 1]!.name})` : '';
        out.byAnim.push(`${member.replace(/^.*[\\/]/, '')} ${set.name}/${a.name} (root ${a.nodeRefs[a.params.rootNodeIndex]?.name ?? '-'}, flags ${hex(a.params.flags)}, `
          + `with its set ${AUTOSTART_INITIAL_READING.startsWithSet(a.params.flags)}, draws ${draws(a)}, destructible ${isDestructibleAnim(a)}): ${[f9Line, ...odd].filter(Boolean).join('; ')}`);
      }
    }
  }
  return out;
}

/** The raw bytes of every key under an animation's key, names and data, hashed. */
function keyHash(zar: Zar, key: ZarKey): string {
  const h = createHash('sha256');
  const walk = (k: ZarKey): void => { h.update(k.name); h.update(zar.data(k)); k.children.forEach(walk); };
  walk(key);
  return h.digest('hex').slice(0, 16);
}

/** An animation read through its name tables (its params, names, references, decoded commands), hashed: alike when decoded. */
function decodedHash(a: ZAnimAnimation): string {
  let ops: unknown = null;
  try { ops = decodeEffectProgram(a).sequences; } catch (e) { ops = String(e); }
  return hashOf(JSON.stringify({ params: a.params, names: a.names, refs: a.nodeRefs.map((r) => [r.name, r.parent, r.search, r.word >>> 22, r.flags]), health: a.health, ops }));
}

/** U1: one animation dumped -- its `Anim_Params`, its references, its sequences' decoded commands and their bytes. */
function dump(a: ZAnimAnimation): string[] {
  const p = a.params, f = p.flags;
  const lines = [
    `  params: nameIndex ${p.nameIndex} root ${p.rootNodeIndex} (${a.nodeRefs[p.rootNodeIndex]?.name ?? '-'}) paused ${p.paused} state ${p.state} `
      + `flags ${hex(f)} (activation ${f & 7}, starts with its set ${AUTOSTART_INITIAL_READING.startsWithSet(f)}, bit 9 ${(f >>> 9) & 1}, `
      + `bit 10 ${(f >>> 10) & 1}, bit 11 ${(f >>> 11) & 1}, bit 12 ${(f >>> 12) & 1}) timer ${p.timer} priority ${p.priority} seqOffsets ${p.seqOffsets.join(',')}`,
    `  health: ${a.health ? JSON.stringify(a.health) : 'none'}; destructible ${isDestructibleAnim(a)}; names ${a.names.join(',')}`,
    `  refs (index name parent/search/word, second word): ${a.nodeRefs.map((r, i) => `${i} ${r.name} ${r.word & 0xff}/${r.search}/${hex(r.word)}${r.flags ? `,${hex(r.flags)}` : ''}`).join('; ')}`,
  ];
  let program: ReturnType<typeof decodeEffectProgram> | null = null;
  try { program = decodeEffectProgram(a); } catch (e) { lines.push(`  program: ${e instanceof Error ? e.message : String(e)}`); }
  a.sequences.forEach((s, k) => {
    lines.push(`  sequence ${s.name} word ${hex(s.word)} (activation ${program?.sequences[k]?.activation ?? '?'}):`);
    for (const op of program?.sequences[k]?.ops ?? []) lines.push(`    ${JSON.stringify(op)}`);
    for (const c of s.commands) lines.push(`    bytes @${c.offset} set ${c.set} cmd ${c.cmd}: ${hexBytes(c.bytes)}`);
  });
  return lines;
}

/** U2: every command of every animation of the map's archives that names `anim`, by its op. */
function namers(archives: readonly { member: string; archive: ZAnimArchive | null }[], anim: string): string[] {
  const out: string[] = [];
  const n = anim.toLowerCase();
  for (const { member, archive } of archives) {
    for (const set of archive?.sets ?? []) {
      for (const a of set.anims) {
        let program: ReturnType<typeof decodeEffectProgram>;
        try { program = decodeEffectProgram(a); } catch { continue; }
        for (const s of program.sequences) {
          for (const op of s.ops) {
            const named = op.op === 'call' || op.op === 'stopAnimation' || op.op === 'pauseAnimation' || op.op === 'executeAction' ? op.anim : null;
            if (named !== null && named.toLowerCase() === n) {
              out.push(`${member.replace(/^.*[\\/]/, '')} ${set.name}/${a.name} (flags ${hex(a.params.flags)}, with its set ${AUTOSTART_INITIAL_READING.startsWithSet(a.params.flags)}) sequence ${s.name} activation ${s.activation}: ${op.op}`);
            }
          }
        }
      }
    }
  }
  return out;
}

/** The archive with every node reference's parent read as 0: what the port placed before B2. */
const parentsZeroed = (archive: ZAnimArchive): ZAnimArchive => ({
  ...archive, sets: archive.sets.map((s) => ({ ...s, anims: s.anims.map((a) => ({ ...a, nodeRefs: a.nodeRefs.map((r) => ({ ...r, parent: 0 })) })) })),
});

/**
 * B2's reach on one map: what the parents move in `readMapMeta` (initial, autostart, the destructibles' nodes) against
 * the archive read with every parent 0, and in `placeRefs` per program with a parent, at no scope and at each
 * placement of its root (the run-time placement `worldState.ts` makes).
 */
function b2Reach(stem: string, bytes: Uint8Array, toc: ZdbEntry[], models: SceneNode[], archive: ZAnimArchive): string[] {
  const now = readMapMeta(bytes, toc, stem, models, archive), before = readMapMeta(bytes, toc, stem, models, parentsZeroed(archive));
  const lines: string[] = [];
  const set = (m: MapMeta): Set<string> => new Set(m.initial.map((e) => `${e.path} off ${e.deactivate} active ${e.saveActive} transform ${e.saveTransform} parent ${e.saveParent}`));
  const a = set(now), b = set(before);
  const gained = [...a].filter((x) => !b.has(x)), lost = [...b].filter((x) => !a.has(x));
  lines.push(`${stem} meta: initial ${before.initial.length} -> ${now.initial.length} (gained ${gained.length}, lost ${lost.length}); `
    + `autostart ${JSON.stringify(before.autostart ?? []) === JSON.stringify(now.autostart ?? []) ? 'unchanged' : `${before.autostart?.length ?? 0} -> ${now.autostart?.length ?? 0} changed`}; `
    + `destructibles' nodes ${JSON.stringify(before.scene?.destructibles.map((d) => [d.key, d.targetPath, d.nodes])) === JSON.stringify(now.scene?.destructibles.map((d) => [d.key, d.targetPath, d.nodes])) ? 'unchanged' : 'changed'}`);
  for (const x of gained) lines.push(`  + ${x}`);
  for (const x of lost) lines.push(`  - ${x}`);
  for (const anim of archive.sets.flatMap((s) => s.anims)) {
    const parents = anim.nodeRefs.map((r) => r.parent);
    if (parents.every((p) => p === 0)) continue;
    const names = anim.nodeRefs.map((r) => r.name), search = anim.nodeRefs.map((r) => r.search), root = anim.params.rootNodeIndex;
    const rootName = (names[root] ?? 'NA').toLowerCase();
    const scopes: (string | null)[] = [null, ...now.instances.filter((i) => rootName !== 'na' && i.node.toLowerCase() === rootName).map((i) => i.path)];
    const moved: string[] = [];
    for (const scope of scopes) {
      const was = placeRefs(now, names, search, root, scope), is = placeRefs(now, names, search, root, scope, parents);
      was.forEach((p, i) => { if (p !== is[i]) moved.push(`@${scope ?? '(none)'} ${i} ${names[i]}: ${p ?? 'null'} -> ${is[i] ?? 'null'}`); });
    }
    lines.push(`  run time ${anim.name}: ${scopes.length} scopes, ${moved.length} placements moved${moved.length ? `: ${moved.slice(0, 6).join('; ')}${moved.length > 6 ? ' ...' : ''}` : ''}`);
  }
  return lines;
}

/** The parts of a map's metadata the room and the page must agree on (B5). */
function agreed(meta: MapMeta | undefined): unknown {
  return {
    initial: meta?.initial ?? null,
    autostart: meta?.autostart ?? null,
    destructibles: meta?.scene?.destructibles.map((d) => ({ key: d.key, targetPath: d.targetPath, nodes: d.nodes, health: d.health, shield: d.shield })) ?? null,
    programs: meta?.scene?.programs.map((p) => p.program.name) ?? null,
    unplaced: meta?.scene?.unplaced ?? null,
  };
}
const doorsOf = (doors: readonly DoorSpec[] | undefined): unknown => (doors ?? []).map((d) => ({ node: d.node, path: d.path, valve: d.valve, programs: d.programs.map((p) => p.name) }));
/** `readDoors`' line for a `DOOR` record dropped: its swing not in the archive, or the archive not read. */
const DROPPED = /^doors: (MZANIM\.ZAR: |[^:]+: animation .* not in MZANIM\.ZAR$)/;
const KICK = /^doors: [^:]+: kick animation (\S+) not in MZANIM\.ZAR/;

interface CampaignRow {
  stem: string;
  archives: { member: string; error: string | null }[];
  parents: ParentCount;
  posechar: { hash: string; decoded: string; dump: string[]; namers: string[]; records: string[] } | null;
  counts: string;
  kicks: string;
  reach: string[];
  diagnostics: string[];
}
const campaign: CampaignRow[] = [];

describe.skipIf(!HAVE_DISC)(`PAR-92 B4/B5: the campaign maps' zAnim archives${HAVE_DISC ? '' : ' (no dev disc: SOCOM_DISC or SOCOM_PC_ROOT -- skipped)'}`, () => {
  for (const stem of CAMPAIGN_STEMS) {
    it(`${stem}: MZANIM.ZAR reads; the meta's scene and initial, the doors' programs; the room, the page and the forge agree`, async () => {
      const path = `RUN/${stem}.ZDB`;
      const bytes = bytesOf(stem);
      const toc = parseZdb(bytes);
      const archives = zanimArchives(bytes, toc);
      const mission = archives.find((a) => MISSION.test(a.member));
      const row: CampaignRow = {
        stem, archives: archives.map(({ member, error }) => ({ member, error })), parents: countParents(archives), posechar: null,
        counts: '', kicks: '', reach: [], diagnostics: [],
      };
      campaign.push(row);
      const read = mission && mission.archive ? { zar: mission.zar, archive: mission.archive } : null;
      for (const set of read?.archive.sets ?? []) {
        const a = set.anims.find((x) => x.name === POSECHAR);
        const key = a ? read!.zar.find(`Anim_Sets/${set.name}/Animation_List/${POSECHAR}`) : undefined;
        if (!a || !key) continue;
        const { records } = readActionRecords(bytes, toc);
        row.posechar = {
          hash: keyHash(read!.zar, key), decoded: decodedHash(a), dump: dump(a), namers: namers(archives, POSECHAR),
          records: records.filter((r) => r.anims.some((n) => n.toLowerCase() === POSECHAR) || r.valve.toLowerCase() === POSECHAR)
            .map((r) => `${r.type || '(none)'} node ${r.node} valve ${r.valve} anims ${r.anims.join(',')}`),
        };
      }

      // B4: the reader takes every archive of the map.
      expect(archives.filter((a) => a.error !== null).map((a) => `${a.member}: ${a.error}`), `${stem}: the zAnim archives the reader refuses`).toEqual([]);
      expect(read, `${stem}: its MZANIM.ZAR`).not.toBeNull();
      const anims = read!.archive.sets.flatMap((s) => s.anims);
      const models = parseSceneGraph(Zar.parse(zdbMember(bytes, toc, `${stem}_GEO.ZED`)));
      const meta = readMapMeta(bytes, toc, stem, models);
      row.diagnostics = meta.diagnostics.filter((d) => d.startsWith('meta: '));
      row.reach = b2Reach(stem, bytes, toc, models, read!.archive);
      expect(meta.diagnostics.filter((d) => d.startsWith('meta: MZANIM.ZAR')), `${stem}: the meta's MZANIM.ZAR line`).toEqual([]);
      expect(meta.scene, `${stem}: the meta's scene`).toBeDefined();
      const isInit = (r: ZAnimAnimation['nodeRefs'][number]): boolean => r.init.deactivate || r.init.saveActive || r.init.saveTranslation || r.init.saveRotation || r.init.saveParent;
      if (anims.some((a) => a.nodeRefs.some(isInit))) expect(meta.initial.length, `${stem}: an initial state, the archive holding init bits`).toBeGreaterThan(0);
      const kind3 = anims.filter(isDestructibleAnim).length;
      const bound = meta.scene!.destructibles.length + (meta.scene!.unplaced?.length ?? 0);
      expect(bound > 0, `${stem}: destructibles (or unplaced damage blocks) exactly where the archive holds a kind-3 damage block (${kind3})`).toBe(kind3 > 0);

      // B5: the room, the page and the forge on the campaign base.
      const room = simMapFromBytes(bytes, path, null);
      expect(room.notes.filter((n) => DROPPED.test(n)), `${stem}: a DOOR record the room drops for its zAnim`).toEqual([]);
      const kicks = [...new Set(room.notes.map((n) => KICK.exec(n)?.[1]).filter((k): k is string => k !== undefined))];
      const common = archives.filter((a) => !MISSION.test(a.member)).flatMap((a) => a.archive?.sets.flatMap((s) => s.anims.map((x) => x.name.toLowerCase())) ?? []);
      row.kicks = kicks.length ? `${room.notes.filter((n) => KICK.test(n)).length} doors name a kick not in MZANIM.ZAR: ${kicks.map((k) => `${k} (${common.includes(k.toLowerCase()) ? 'in another archive of the map' : 'in no archive of the map'})`).join(', ')}` : 'no kick line';
      const page = await loadMap(new FsAssetSource(DISC), path);
      const forge = await composeForgeSimMap({ forge: 1, base: { kind: 'map', archive: stem }, pieces: [], spawns: [] }, async (s) => bytesOf(s));
      row.counts = `anims ${anims.length}, init refs ${anims.reduce((n, a) => n + a.nodeRefs.filter(isInit).length, 0)}, `
        + `initial ${meta.initial.length} (off ${meta.initial.filter((e) => e.deactivate).length}), autostart ${meta.autostart?.length ?? 0}, kind-3 ${kind3}, `
        + `destructibles ${meta.scene!.destructibles.length}, unplaced ${meta.scene!.unplaced?.length ?? 0}, programs ${meta.scene!.programs.length}, `
        + `doors room ${room.doors?.length ?? 0} / page ${page.doors?.length ?? 0} / forge ${forge.map.doors?.length ?? 0}`;
      expect(agreed(page.meta), `${stem}: the page's meta against the room's`).toEqual(agreed(room.meta));
      expect(agreed(forge.map.meta), `${stem}: the forge's meta against the room's`).toEqual(agreed(room.meta));
      expect(doorsOf(page.doors), `${stem}: the page's doors against the room's`).toEqual(doorsOf(room.doors));
      expect(doorsOf(forge.map.doors), `${stem}: the forge's doors against the room's`).toEqual(doorsOf(room.doors));
    }, 600_000);
  }

  it('prints research 319 §4.2\'s survey: U1-U3 over the twelve campaign maps, U4 over the 22 multiplayer maps, and B2\'s reach', () => {
    expect(campaign.length, 'every campaign map surveyed').toBe(CAMPAIGN_STEMS.length);
    const out: string[] = ['PAR-92 survey (research 319 §4.2)', ''];
    const withPose = campaign.filter((c) => c.posechar !== null);
    const raw = new Set(withPose.map((c) => c.posechar!.hash)), decoded = new Set(withPose.map((c) => c.posechar!.decoded));
    out.push(`U1. ${POSECHAR}: on ${withPose.length} of ${campaign.length} maps (${withPose.map((c) => c.stem).join(', ')}); `
      + `its key's raw bytes in ${raw.size} variant(s), read through its name tables in ${decoded.size}: ${withPose.map((c) => `${c.stem} ${c.posechar!.hash}/${c.posechar!.decoded}`).join(', ')}`);
    const seen = new Set<string>();
    for (const c of withPose) {
      if (seen.has(c.posechar!.hash)) continue;
      seen.add(c.posechar!.hash);
      out.push(`  -- ${c.stem} (${c.posechar!.hash}):`, ...c.posechar!.dump);
    }
    out.push('', 'U2. who names it (CALL_ANIMATION / STOP_ANIMATION / PAUSE_ANIMATION / EXECUTE_ACTION in any zAnim archive of the map; actions.rdr records):');
    for (const c of withPose) out.push(`  ${c.stem}: commands ${c.posechar!.namers.length ? c.posechar!.namers.join('; ') : 'none'}; actions.rdr ${c.posechar!.records.length ? c.posechar!.records.join('; ') : 'none'}`);
    out.push('', 'U3. the campaign maps\' node-reference parents by value, every zAnim archive of the map (0 / in range / 0xf9 / 0xfa / other; largest reference count), each animation with a non-zero parent:');
    for (const c of campaign) {
      const p = c.parents;
      out.push(`  ${c.stem}: ${c.archives.map((a) => `${a.member}${a.error ? ' REFUSED' : ''}`).join(', ')}: ${p.zero} / ${p.inRange} / ${p.f9} / ${p.fa} / ${p.other}; largest ${p.largest}`);
      for (const line of p.byAnim) out.push(`    ${line}`);
      out.push(`    ${c.counts}`, `    ${c.kicks}`);
      for (const d of c.diagnostics) out.push(`    ${d}`);
    }
    const all = campaign.reduce((s, c) => ({ zero: s.zero + c.parents.zero, inRange: s.inRange + c.parents.inRange, f9: s.f9 + c.parents.f9, fa: s.fa + c.parents.fa, other: s.other + c.parents.other }), { zero: 0, inRange: 0, f9: 0, fa: 0, other: 0 });
    out.push(`  all twelve: ${all.zero} / ${all.inRange} / ${all.f9} / ${all.fa} / ${all.other}`);

    out.push('', 'U4. the multiplayer maps\' node-reference parents by value, every zAnim archive of the map (0 / in range / 0xf9 / 0xfa / other; largest reference count):');
    const mp = { archives: 0, refused: 0, refs: 0, zero: 0, inRange: 0, f9: 0, fa: 0, other: 0, largest: 0 };
    const reach: string[] = [];
    for (const stem of MP) {
      const bytes = bytesOf(stem), toc = parseZdb(bytes);
      const archives = zanimArchives(bytes, toc);
      const p = countParents(archives);
      mp.archives += archives.length;
      mp.refused += archives.filter((a) => a.error !== null).length;
      mp.zero += p.zero; mp.inRange += p.inRange; mp.f9 += p.f9; mp.fa += p.fa; mp.other += p.other;
      mp.refs += p.zero + p.inRange + p.f9 + p.fa + p.other;
      mp.largest = Math.max(mp.largest, p.largest);
      out.push(`  ${stem}: ${archives.map((a) => `${a.member}${a.error ? ' REFUSED' : ''}`).join(', ')}: ${p.zero} / ${p.inRange} / ${p.f9} / ${p.fa} / ${p.other}; largest ${p.largest}`);
      for (const line of p.byAnim) out.push(`    ${line}`);
      const mission = archives.find((a) => MISSION.test(a.member))?.archive;
      if (mission && p.byAnim.length) reach.push(...b2Reach(stem, bytes, toc, parseSceneGraph(Zar.parse(zdbMember(bytes, toc, `${stem}_GEO.ZED`))), mission));
    }
    out.push(`  U4: ${mp.inRange} in-range non-zero parents over ${mp.archives} archives of ${MP.length} maps (${mp.refs} references; ${mp.refused} refused; `
      + `0 ${mp.zero}, 0xf9 ${mp.f9}, 0xfa ${mp.fa}, other ${mp.other}; largest count ${mp.largest})`);
    out.push('', 'B2\'s reach: what the parents move, against the same archive read with every parent 0 (meta) and in placeRefs at run time:');
    for (const c of campaign) out.push(...c.reach.map((l) => `  ${l}`));
    out.push(...reach.map((l) => `  ${l}`));
    console.log(out.join('\n'));
  }, 600_000);
});
