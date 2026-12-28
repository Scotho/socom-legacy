// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { decodeEffectProgram, parseAnimSets, parseSceneGraph, type ZAnimArchive } from '@s2u/scene';
import type { StreamPlay } from '../src/audio';
import { readMapMeta, type MapMeta } from '../src/mapMeta';
import { breachProbe, deathValves, PerimeterValves, perimeterCuesFromArchive, stopAfter, type PerimeterCue } from '../src/perimeterCues';
import { RoundAudioHost } from '../src/roundAudioHost';
import { placeRefs } from '../src/sceneHealth';
import { simMapFromBytes } from '../src/simMap';
import { soundFromDisc, type SoundData } from '../src/soundData';
import { WorldState } from '../src/worldState';
import { GameplayAudioSource } from '../../../tools/gameplayAudioSource';

/**
 * LATER 2303, the review's F1 and F2 (lane SUJO-FINISH's second builder; SIMULATION track, what the page plays; a reading
 * off the disc, pending review): the breach maps' PERIMETER BREACHED watchers (`../src/perimeterCues`, research 174
 * s10.11) on the real load and the real deaths, per map.
 *
 * - F1: the map's load (`soundFromDisc`, the worker's own call) lays the watchers on the round cues and takes every
 *   watcher's voice and music among the streams it decodes -- `GameAudio` plays no stream it was not handed
 *   (`audio.ts` `streamFor`: 'unknown'), so a stream the load leaves out never sounds. Then the page's path: each placed
 *   barrier's death, the valves its program executes (`deathValves`), through `RoundAudioHost.perimeter` to an audio
 *   that holds exactly the loaded streams, plays its watcher's voice and music, none refused.
 * - F2: each watcher's valve is executed by a placed destructible's death, spelled exactly as the watcher spells it, and
 *   carried by an action of the map's -- the original matches both hops byte for byte (`FUN_002b4e80` D:L157219-157226,
 *   the action by its valve's name; `FUN_00351ef0` D:L251006-251014, the valve by name; both through `FUN_00198f18`, the
 *   case-sensitive compare, research 104 R104.4, research 94 A0). And the reverse: a placed death that executes a
 *   `set_accessN` no watcher waits on is reported, and so is every other program that executes a watcher's valve (the
 *   page hears only a death the room tells: `sceneDeath`).
 *
 * - The review's (1), the stop timing: each watcher's `afterBomb` as the stoppers run (`stopAfter`) -- the SEAL
 *   detonation's `bomb_timer` branch 2 s on, a Terrorist detonation at once (`mp_winner = 8`, `breach_success`), the
 *   defenders' defuse 3 s on, a SEAL defuse never -- and the decisions the round audio closes at once: `start`'s
 *   eliminations, `mission_timer`'s time-out; the plant (`switch_timer`) never.
 * - The review's (3): each watcher's valve read off its action's nodes (`breachProbe`), and on MP61's own world
 *   (`WorldState`, the room's) the valve view turning `set_access2` at Whiskey's strike (`destroy_strike_1`, no death)
 *   in the step the room's valve turns, and `set_access1` at its barrier's action.
 *
 * Skipped without the disc (`SOCOM_DISC`), each map without its archive.
 */

const DISC = process.env.SOCOM_DISC;
/** The watchers each breach map's `objectives` holds (research 174 s10.11). */
const COUNT: Record<string, number> = { MP61: 6, MP62: 3, MP73: 3 };
/** A watcher whose valve no placed death executes, or no action of the map carries: it never sounds, in the original too. */
const UNRUN: Record<string, string[]> = {
  MP61: [],
  // MP62 places access1 and access2 only (access3..6 are unplaced `Anim_Health` records) and its actions carry
  // `set_access1` and `set_access2` alone: `music3` waits on a valve nothing on the map can set.
  MP62: ['music3 set_access3'],
  MP73: [],
};
/**
 * The programs, other than a placed destructible's death, that execute a watcher's valve. MP61's Whiskey strike
 * (`destroy_strike_1` / `hitgate`, after its WAIT 18) executes `set_access2`, whose action runs `destroy_access2` with the
 * valve as its context and sets it to 1 when it was 0 -- so on the original Whiskey's strike plays `music2`'s PERIMETER
 * BREACHED when access2 still stood. The page follows the valve, not a death (`PerimeterValves`, the review's (3)), so it
 * hears this one too: the last block of this file holds it on MP61's own world. An unplaced record never dies.
 */
const OTHER: Record<string, string[]> = {
  MP61: ['destroy_strike_1/hitgate set_access2'],
  MP62: ['access3/NA set_access3 (unplaced)'],
  MP73: [],
};

const soundsOf = (cues: readonly PerimeterCue[]): string[] =>
  [...new Set(cues.flatMap((c) => c.steps.flatMap((s) => ('sound' in s ? [s.sound] : []))))];

for (const map of Object.keys(COUNT)) {
  const path = DISC ? join(DISC, `RUN/${map}.ZDB`) : '';
  const here = !!path && existsSync(path);
  describe.skipIf(!here)(`${map}: PERIMETER BREACHED on the load and the deaths (dev disc${here ? '' : ': SOCOM_DISC or the map absent -- SKIPPED'})`, () => {
    let sound: SoundData;
    let meta: MapMeta;
    let archive: ZAnimArchive;
    let watchers: PerimeterCue[];
    beforeAll(async () => {
      const bytes = new Uint8Array(readFileSync(path));
      const toc = parseZdb(bytes);
      archive = parseAnimSets(Zar.parse(zdbMember(bytes, toc, 'MZANIM.ZAR')));
      meta = readMapMeta(bytes, toc, map, parseSceneGraph(Zar.parse(zdbMember(bytes, toc, `${map}_GEO.ZED`))), archive);
      watchers = perimeterCuesFromArchive(archive);
      // The worker's call (`worker.ts`), compact streams (the lightweight match's PCM16) to spare the host's memory.
      sound = await soundFromDisc(new GameplayAudioSource(DISC!), `RUN/${map}.ZDB`, map, undefined, [], undefined, true);
    }, 300_000);

    it('F1: the load lays the watchers on the round cues and decodes every watcher\'s voice and music among the map\'s streams', () => {
      expect(watchers).toHaveLength(COUNT[map]!);
      expect(sound.roundCues?.perimeter?.map((c) => `${c.sequence} ${c.valve}`)).toEqual(watchers.map((c) => `${c.sequence} ${c.valve}`));
      const names = soundsOf(watchers);
      expect(names.length).toBeGreaterThan(0);
      const loaded = new Map((sound.streams ?? []).map((s) => [s.name, s.sound]));
      expect(names.filter((n) => !loaded.has(n)), 'a watcher\'s stream the load left out').toEqual([]);
      for (const n of names) expect(loaded.get(n)!.left.length, n).toBeGreaterThan(0);
      expect(sound.missing.filter((m) => names.some((n) => m.includes(n)))).toEqual([]);
    });

    it('F1, the page\'s path: each placed barrier\'s death plays its watcher\'s voice and music through an audio holding only the loaded streams', () => {
      const loaded = new Set((sound.streams ?? []).map((s) => s.name));
      const calls: string[] = [], refused: string[] = [], lines: string[] = [];
      const play = (kind: string, n: string): StreamPlay => {
        if (!loaded.has(n)) { refused.push(`${kind} ${n}`); return 'unknown'; }
        calls.push(`${kind} ${n}`);
        return 'played';
      };
      const audio = { roundCues: () => sound.roundCues ?? null, playMusic: (n: string) => play('music', n), playStream: (n: string) => play('voice', n), stopMusic: () => undefined };
      const host = new RoundAudioHost(audio, () => 0);
      host.roundStart('seal', false);
      calls.length = 0;
      const deaths = (meta.scene?.destructibles ?? []).flatMap((d) => deathValves(d.program));
      for (const valve of deaths) host.perimeter(valve, (text, scale) => lines.push(`${text} ${scale}`));
      const heard = watchers.filter((c) => deaths.includes(c.valve));
      expect(heard.length).toBe(COUNT[map]! - UNRUN[map]!.length);
      expect(calls).toEqual(heard.flatMap((c) => c.steps.flatMap((s) => ('sound' in s ? [`${s.slot ? 'music' : 'voice'} ${s.sound}`] : []))));
      expect(refused).toEqual([]);
      expect(lines).toEqual(heard.map(() => 'PERIMETER BREACHED 0.7'));
    });

    it('F2: each watcher\'s valve is executed, spelled exactly, by a placed death and carried by the map\'s action; the reverse reported', () => {
      const deaths = (meta.scene?.destructibles ?? []).flatMap((d) => deathValves(d.program).map((valve) => ({ anim: d.anim, valve })));
      const actions = new Set(meta.actions.map((a) => a.valve));
      expect(watchers.filter((c) => !deaths.some((d) => d.valve === c.valve) || !actions.has(c.valve)).map((c) => `${c.sequence} ${c.valve}`)).toEqual(UNRUN[map]);
      // The reverse: a placed death's `set_accessN` that no watcher waits on.
      expect(deaths.filter((d) => /^set_access/i.test(d.valve) && !watchers.some((c) => c.valve === d.valve)).map((d) => `${d.anim} ${d.valve}`)).toEqual([]);
      // A spelling that differs only in case would be another valve on the original (an exact compare): none on the disc.
      const fold = (a: string, b: string): boolean => a !== b && a.toLowerCase() === b.toLowerCase();
      expect(deaths.filter((d) => watchers.some((c) => fold(c.valve, d.valve)) || [...actions].some((a) => fold(a, d.valve)))).toEqual([]);
      // Every other program that executes a watcher's valve.
      const placed = new Set((meta.scene?.destructibles ?? []).map((d) => d.anim));
      const unplaced = new Set(meta.scene?.unplaced ?? []);
      const other: string[] = [];
      for (const a of archive.sets.flatMap((s) => s.anims)) {
        if (placed.has(a.name)) continue;
        let program;
        try { program = decodeEffectProgram(a); } catch { continue; }
        for (const s of program.sequences) for (const o of s.ops) {
          if (o.op === 'executeAction' && watchers.some((c) => c.valve === o.anim)) other.push(`${a.name}/${s.name} ${o.anim}${unplaced.has(a.name) ? ' (unplaced)' : ''}`);
        }
      }
      expect(other).toEqual(OTHER[map]);
    });

    it('(1) the stop timing: a SEAL detonation 2 s on, a Terrorist one and the eliminations and the time-out at once, a defenders\' defuse 3 s on; a SEAL defuse and a plant never', () => {
      const objectives = decodeEffectProgram(archive.sets.flatMap((s) => s.anims).find((a) => a.name === 'objectives')!);
      const all = <T>(x: T) => ({ 0: x, 8: x, 16: x });
      // Codex (1): each stop's turn on the disc's own file order (game_over, start, defuse, switch_timer, bomb_drop,
      // bomb_pickup, bomb_timer, the watchers, mission_timer, breach_success, success, failure): start's and bomb_timer's
      // stops act before the watchers' turn on their tick, breach_success's after it.
      for (const c of watchers) {
        expect(c.afterBomb, c.sequence).toEqual({
          detonated: { seal: all({ after: 2, turn: 'before' }), terrorist: all({ after: 0, turn: 'after' }) },
          defused: { seal: {}, terrorist: all({ after: 3, turn: 'after' }) },
        });
        expect(c.afterDecision, c.sequence).toEqual({
          sealElimination: all({ after: 0, turn: 'before' }), terroristElimination: all({ after: 0, turn: 'after' }), timeout: all({ after: 0, turn: 'after' }),
        });
        for (const team of [0, 8, 16]) {
          const at = (sequence: string, valves: Record<string, number>) => stopAfter(objectives, sequence, { ...valves, player_team: team, mission_complete: 0, mission_failure: 0 }, c.sequence);
          expect(at('start', { aiteam_08: 0, aiteam_00: 1 }), `${c.sequence} SEAL elimination, team ${team}`).toBe(0);
          expect(at('start', { aiteam_08: 1, aiteam_00: 0 }), `${c.sequence} Terrorist elimination, team ${team}`).toBe(0);
          expect(at('mission_timer', {}), `${c.sequence} time-out`).toBe(0);
          expect(at('switch_timer', { mp_bomb: 3, bomb_owner: 1 }), `${c.sequence} SEAL plant, team ${team}`).toBeNull();
        }
      }
    });

    it('(3) each watcher\'s valve is read off its action\'s nodes: good_parts and di_good off, whats_left on where placed', () => {
      const world = { meta, program: (n: string) => meta.scene?.programs.find((p) => p.program.name.toLowerCase() === n.toLowerCase()), isActive: () => true };
      const probes = watchers.map((c) => [c.sequence, breachProbe(world, c.valve)?.map((n) => `${n.path.split('/').pop()} ${n.on ? 'on' : 'off'}`) ?? null] as const);
      expect(probes.filter(([, p]) => p === null).map(([s]) => s)).toEqual(UNRUN[map]!.map((u) => u.split(' ')[0]));
      // `whats_left` where its reference places under the action's root (MP62's access1's does not: the probe reads two nodes).
      for (const [s, p] of probes) if (p) expect([['good_parts off', 'di_good off'], ['good_parts off', 'di_good off', 'whats_left on']], s).toContainEqual(p);
    });

    it('(3) no program but the action\'s own destroy_accessN turns a probe\'s nodes: the nodes stand for the valve alone', () => {
      const programs = meta.scene?.programs ?? [];
      const world = { meta, program: (n: string) => programs.find((p) => p.program.name.toLowerCase() === n.toLowerCase()), isActive: () => true };
      const probed = new Map<string, string>();
      for (const c of watchers) {
        const action = meta.actions.find((a) => a.valve === c.valve);
        for (const n of breachProbe(world, c.valve) ?? []) probed.set(n.path, action!.anims[0]!);
      }
      const others: string[] = [];
      for (const lib of programs) {
        const scope = meta.actions.find((a) => a.anims[0]?.toLowerCase() === lib.program.name.toLowerCase())?.path ?? null;
        const nodes = placeRefs(meta, lib.program.nodes, lib.search, lib.program.root, scope, lib.parents);
        for (const q of lib.program.sequences) for (const o of q.ops) {
          if (o.op !== 'active') continue;
          const path = nodes[o.node];
          const own = path ? probed.get(path) : undefined;
          if (own !== undefined && own !== lib.program.name) others.push(`${lib.program.name}/${q.name} turns ${path}`);
        }
      }
      expect(others).toEqual([]);
    });
  });
}

/** The review's (3) on MP61's own world: the room's (`WorldState`, its valves real) and the page's valve view over it. */
const SUJO = DISC ? join(DISC, 'RUN/MP61.ZDB') : '';
describe.skipIf(!SUJO || !existsSync(SUJO))(`MP61: the valve view follows the world's set_accessN, a strike's and a death's (dev disc${SUJO && existsSync(SUJO) ? '' : ': SKIPPED'})`, () => {
  it('Whiskey\'s strike turns set_access2 with no death: the view names it in the step the room\'s valve turns; set_access1\'s action likewise; the reset none', () => {
    const map = simMapFromBytes(readFileSync(SUJO), 'RUN/MP61.ZDB');
    const world = new WorldState(map.meta!, map.ground, map.grid);
    world.applyInitial();
    const view = new PerimeterValves();
    expect(view.poll(world)).toEqual([]);                      // the baseline
    const lib = world.program('destroy_strike_1')!;
    const p = lib.program, nodes = placeRefs(map.meta!, p.nodes, lib.search, p.root, null, lib.parents);
    expect(world.runProgram(p, { root: nodes[p.root] ?? null, nodes, caller: null, valve: null, silent: true })).not.toBeNull();
    const heard: string[] = [];
    let frames = 0, turned = -1;
    while (frames++ < 25 * 60) {
      world.step(1 / 60);
      const got = view.poll(world);
      if (world.valve('set_access2') !== 0 && turned < 0) turned = frames;
      heard.push(...got.map((v) => `${v} ${frames === turned ? 'with the valve' : `frame ${frames}, the valve at ${turned}`}`));
    }
    expect(heard).toEqual(['set_access2 with the valve']);
    expect(turned / 60).toBeGreaterThanOrEqual(18);
    expect(turned / 60).toBeLessThan(18.1);
    expect(world.executeAction('set_access1', true)).toBe(true);   // the barrier's death executes it (research 174 s3)
    world.step(1 / 60);
    expect(world.valve('set_access1')).toBe(1);
    expect(view.poll(world)).toEqual(['set_access1']);
    world.reset();
    expect(view.poll(world)).toEqual([]);
  }, 300_000);
});
