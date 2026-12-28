// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { decodeEffectProgram, parseAnimSets, surfaceMaterial } from '@s2u/scene';
import type { LoadedMap } from '../src/loadMap';
import { actionRayDetail } from '../src/equipment';
import { actionReachNote, tcmRows } from '../src/mapActions';
import { buildPageWorld, type PageWorldHooks } from '../src/matchWorld';
import { groundPolygons } from '../src/mover';
import { simMapFromBytes } from '../src/simMap';
import { placeRefs } from '../src/sceneHealth';
import { soundFromDisc } from '../src/soundData';
import { WorldState } from '../src/worldState';
import { GameplayAudioSource } from '../../../tools/gameplayAudioSource';

/**
 * The rendered round's three strike findings (lane SUJO-FINISH's second builder; SIMULATION track, GUARDED; readings
 * off the disc, pending review; research 174 s10.13), on the breach maps' own worlds as the page builds them
 * (`buildPageWorld`, the match page's), the room's `action` played as the page plays it (a presentation run, PF.R26).
 *
 * (1) The strikes' effects stand at the calls' places. Each strike's `destroy_strike_N` calls the common set's
 *     `law_impact` (and the room's round, `knockdown_everything`) with a place (CALL_ANIMATION flag 8): MP61 Whiskey at
 *     `access2` (18 s) and `astrike1` (20 s); Foxtrot at `astrike2_1` and `pigeon_coop` (18 s) and `astrike2_2` (20 s);
 *     MP62 Delta at `astrike1` (16 s), Echo at `astrike2_1` (18 s) and `astrike2_2` (20 s). The callee takes the place's
 *     world position (`CALL_PLACE_POSITION_READING`; the rounds' places proven by SUJO-STRIKE-r0004 on MP61). The page
 *     drew the effect at the CALLING program's root's polygons instead: Whiskey's and Delta's root (`astrike1`) is an
 *     empty locator, so nothing was drawn; Foxtrot's and Echo's were drawn at their root's model, not their places.
 *     And Whiskey picked first in a round, after a round's reset, plays the same.
 * (2) The radio's voices load. `radio_inbound` (5 s after a strike's call) plays one of `^PO_0268`, `^PO_0269`,
 *     `^PO_0270` and `radio_completion` (22 s; MP62 Delta's 18 s) one of `^PO_0274`, `^PO_0275`, `^PO_0276` (RANDOM_WEIGHT
 *     0.33 each IF), each a SOUND of a world program on the radio's `radio_static`. The load decoded streams only for the
 *     round cues, the taunts and the escortees, so the page answered 'unknown'. Every stream a map's own programs name
 *     is now among its loaded streams, on the three breach maps (MP73's radio too).
 * (3) A pin, not a mend: the port matches the disc on a second strike. Each strike's `airstrike_anim_N` turns off only its
 *     own call node (`radio_call_N`); the two nodes are adjacent quads of the radio's panel. After one strike, the
 *     reticle on the other node's quad names its tcm record and both rows are enabled (the struck one's own action ended
 *     at once: `FUN_002b46f0`); on the struck node's quad it names nothing. After both, neither quad names anything.
 */

const DISC = process.env.SOCOM_DISC;
type Effect = { name: string; at: [number, number, number]; t: number };

function strikeOnPage(stem: string, valve: string, rounds = 1): { effects: Effect[][]; world: (path: string) => number[] | undefined } {
  const map = simMapFromBytes(readFileSync(join(DISC!, `RUN/${stem}.ZDB`)), `RUN/${stem}.ZDB`);
  const clock = { t: 0 };
  let effects: Effect[] = [];
  const hooks: PageWorldHooks = {
    setNodeActive: () => undefined, sound: () => undefined, log: () => undefined,
    effect: (name, at) => { effects.push({ name, at: [at[0], at[1], at[2]], t: clock.t }); },
  };
  const page = buildPageWorld(map as unknown as LoadedMap, hooks)!;
  const out: Effect[][] = [];
  for (let round = 0; round < rounds; round++) {
    effects = [];
    expect(page.world.executeAction(valve, false, true), `${stem} ${valve} starts in round ${round + 1}`).toBe(true);
    for (let f = 0; f < 25 * 60; f++) { clock.t = Math.round((f / 60) * 100) / 100; page.world.step(1 / 60); }
    out.push(effects);
    page.world.reset();
  }
  return { effects: out, world: (path) => (map.meta!.worlds?.get(path) as number[] | undefined)?.slice(12, 15) };
}

const near = (a: readonly number[], b: readonly number[]): boolean => a.every((v, i) => Math.abs(v - b[i]!) < 0.01);

for (const stem of ['MP61', 'MP62']) {
  const path = DISC ? join(DISC, `RUN/${stem}.ZDB`) : '';
  const here = !!path && existsSync(path);
  describe.skipIf(!here)(`${stem}: the strikes' effects at their calls' places (dev disc${here ? '' : ': SOCOM_DISC or the map absent -- SKIPPED'})`, () => {
    const PLACES: Record<string, Record<string, [number, string][]>> = {
      MP61: { airstrike_v1: [[18, 'access2'], [20, 'astrike1']], airstrike_v2: [[18, 'astrike2_1'], [18, 'pigeon_coop'], [20, 'astrike2_2']] },
      MP62: { airstrike_v1: [[16, 'astrike1']], airstrike_v2: [[18, 'astrike2_1'], [20, 'astrike2_2']] },
    };
    for (const valve of ['airstrike_v1', 'airstrike_v2']) {
      it(`${valve}: law_impact at each call's place, at its second; the same when picked first in the next round`, () => {
        const { effects, world } = strikeOnPage(stem, valve, 2);
        const want = PLACES[stem]![valve]!.map(([t, node]) => ({ t, node, at: world(`worldmodel/${node}`)! }));
        for (const w of want) expect(w.at, `${w.node} placed`).toBeDefined();
        for (const [round, got] of effects.entries()) {
          const impacts = got.filter((e) => e.name === 'law_impact');
          expect(impacts.map((e) => e.t), `${stem} ${valve} round ${round + 1}`).toEqual(want.map((w) => w.t));
          for (const w of want) expect(impacts.some((e) => e.t === w.t && near(e.at, w.at)), `${stem} ${valve} round ${round + 1}: law_impact at ${w.node} ${JSON.stringify(w.at)}, got ${JSON.stringify(impacts)}`).toBe(true);
        }
      }, 300_000);
    }
    it('a pin (held before the mend): the room\'s world fires each strike\'s exploding_fuel round at its place, Whiskey\'s and Delta\'s too', () => {
      const map = simMapFromBytes(readFileSync(join(DISC!, `RUN/${stem}.ZDB`)), `RUN/${stem}.ZDB`);
      const rounds: string[] = [];
      const clock = { t: 0 };
      const world = new WorldState(map.meta!, map.ground, map.grid, {
        fire: (op, _path, _by, at) => { rounds.push(`${clock.t} ${op.weapon} ${at ? at.map((v) => +v.toFixed(2)).join(',') : 'nowhere'}`); },
      });
      world.applyInitial();
      const place = (node: string) => (map.meta!.worlds!.get(`worldmodel/${node}`) as number[]).slice(12, 15).map((v) => +v.toFixed(2)).join(',');
      const WANT: Record<string, Record<string, [number, string][]>> = {
        MP61: { airstrike_v1: [[20, 'astrike1']], airstrike_v2: [[18, 'astrike2_1'], [18, 'pigeon_coop'], [20, 'astrike2_2']] },
        MP62: { airstrike_v1: [[16, 'astrike1']], airstrike_v2: [[18, 'astrike2_1'], [20, 'astrike2_2']] },
      };
      for (const valve of ['airstrike_v1', 'airstrike_v2']) {
        rounds.length = 0;
        expect(world.executeAction(valve, true, false)).toBe(true);
        for (let f = 0; f < 25 * 60; f++) { clock.t = Math.round((f / 60) * 100) / 100; world.step(1 / 60); }
        expect(rounds, `${stem} ${valve}`).toEqual(WANT[stem]![valve]!.map(([t, node]) => `${t} exploding_fuel ${place(node)}`));
        world.reset();
      }
    }, 300_000);
    if (stem === 'MP61') {
      it('the places are the captured rounds\' (SUJO-STRIKE-r0004): astrike1, astrike2_1, the coop, astrike2_2', () => {
        const { world } = strikeOnPage(stem, 'airstrike_v1', 0);
        expect(world('worldmodel/astrike1')!.map((v) => +v.toFixed(2))).toEqual([375, 52, 1413.79]);
        expect(world('worldmodel/astrike2_1')!.map((v) => +v.toFixed(2))).toEqual([906.22, 42.35, 1901.11]);
        expect(world('worldmodel/pigeon_coop')!.map((v) => +v.toFixed(2))).toEqual([914.56, 67.24, 1807.51]);
        expect(world('worldmodel/astrike2_2')!.map((v) => +v.toFixed(2))).toEqual([984.74, 63.16, 1739.07]);
      }, 300_000);
    }
  });
}

/** Every stream (a `^` name) the map's mission programs' SOUND commands name, and those of its radio's two programs. */
const programStreams = (stem: string): { all: string[]; radio: string[] } => {
  const bytes = new Uint8Array(readFileSync(join(DISC!, `RUN/${stem}.ZDB`)));
  const all = new Set<string>(), radio = new Set<string>();
  for (const a of parseAnimSets(Zar.parse(zdbMember(bytes, parseZdb(bytes), 'MZANIM.ZAR'))).sets.flatMap((s) => s.anims)) {
    let p; try { p = decodeEffectProgram(a); } catch { continue; }
    for (const q of p.sequences) for (const o of q.ops) if (o.op === 'sound' && o.sound.startsWith('^')) {
      all.add(o.sound);
      if (a.name === 'radio_inbound' || a.name === 'radio_completion') radio.add(o.sound);
    }
  }
  return { all: [...all].sort(), radio: [...radio].sort() };
};
/** The radio's voices by map, off the disc (`radio_inbound`, `radio_completion`). */
const RADIO: Record<string, string[]> = {
  MP61: ['^PO_0268', '^PO_0269', '^PO_0270', '^PO_0274', '^PO_0275', '^PO_0276'],
  MP62: ['^PO_0268', '^PO_0269', '^PO_0270', '^PO_0274', '^PO_0275', '^PO_0276'],
  MP73: ['^PO_0241', '^PO_0242', '^PO_0243', '^PO_0247', '^PO_0248', '^PO_0249'],
  MP82: ['^PO_0268', '^PO_0269', '^PO_0270', '^PO_0274', '^PO_0275', '^PO_0276'],
};

for (const stem of ['MP61', 'MP62', 'MP73', 'MP82']) {
  const path = DISC ? join(DISC, `RUN/${stem}.ZDB`) : '';
  const here = !!path && existsSync(path);
  describe.skipIf(!here)(`${stem}: the streams the map's programs name are loaded (dev disc${here ? '' : ': SKIPPED'})`, () => {
    it('the radio\'s voices among them; each loaded (or its group\'s members), none named missing', async () => {
      const { all: names, radio } = programStreams(stem);
      if (RADIO[stem]) expect(radio).toEqual(RADIO[stem]);
      expect(radio.length, `${stem}: the radio's voices`).toBeGreaterThan(0);
      const d = await soundFromDisc(new GameplayAudioSource(DISC!), `RUN/${stem}.ZDB`, stem, undefined, [], undefined, true);
      const loaded = new Set((d.streams ?? []).map((x) => x.name));
      const groups = new Map((d.tacticalGroups ?? []).map((g) => [g.name, g.members.map((m) => m.name)]));
      const unloaded = names.filter((n) => !(loaded.has(n) || (groups.get(n)?.length && groups.get(n)!.every((m) => loaded.has(m)))));
      expect(unloaded, `${stem}: program streams the load left out`).toEqual([]);
      expect(d.missing.filter((m) => names.some((n) => m.includes(n)))).toEqual([]);
    }, 300_000);
  });
}

for (const stem of ['MP61', 'MP62']) {
  const path = DISC ? join(DISC, `RUN/${stem}.ZDB`) : '';
  const here = !!path && existsSync(path);
  describe.skipIf(!here)(`${stem}: a second strike's offer as the disc gives it (dev disc${here ? '' : ': SKIPPED'})`, () => {
    it('after one strike the other call node\'s quad offers both rows, the struck one\'s offers nothing; after both, nothing', () => {
      const map = simMapFromBytes(readFileSync(path), `RUN/${stem}.ZDB`);
      const meta = map.meta!;
      const world = new WorldState(meta, map.ground, map.grid);
      world.applyInitial();
      const polys = groundPolygons(map.ground);
      const call = (n: number) => meta.actions.find((a) => a.valve === `airstrike_v${n}`)!;
      /** A ray at the centre of call node `n`'s quad from its front, found before any strike. */
      const ray = (n: number): { eye: number[]; far: number[] } => {
        const owner = map.ground.owners.find((o) => o.path === call(n).path)!;
        const q = polys[owner.first]!.points;
        const c = [0, 1, 2].map((k) => (q[k]! + q[3 + k]! + q[6 + k]! + q[9 + k]!) / 4);
        const u = [0, 1, 2].map((k) => q[3 + k]! - q[k]!), v = [0, 1, 2].map((k) => q[9 + k]! - q[k]!);
        const nrm = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
        const len = Math.hypot(...nrm);
        for (const sign of [1, -1]) {
          const d = nrm.map((x) => (sign * x) / len);
          const eye = c.map((x, k) => x + d[k]! * 20), far = c.map((x, k) => x - d[k]! * 20);
          if (actionRayDetail(world.grid, eye, far, meta.actions, (m) => surfaceMaterial(m, '')).pick?.path === call(n).path) return { eye, far };
        }
        throw new Error(`${stem}: no front for radio_call_${n}`);
      };
      const rays = [ray(1), ray(2)];
      const offer = (n: number): string => {
        const { eye, far } = rays[n - 1]!;
        const d = actionRayDetail(world.grid, eye, far, meta.actions, (m) => surfaceMaterial(m, ''));
        const note = d.pick ? actionReachNote(meta.actions, d.pick, [eye[0]!, eye[1]! - 10, eye[2]!], (x) => world.valve(x)) : null;
        const record = note?.why === 'ok' ? note.record : null;
        const rows = tcmRows(meta.actions, { current: record, team: 'seal', refusal: (i) => world.actionRefusal(i), valve: (x) => world.valve(x) });
        return `${record?.valve ?? 'nothing'}: ${rows.filter((r) => r.enabled).length} rows`;
      };
      expect([offer(1), offer(2)]).toEqual(['airstrike_v1: 2 rows', 'airstrike_v2: 2 rows']);
      expect(world.executeAction('airstrike_v1', true, false)).toBe(true);
      for (let f = 0; f < 60; f++) world.step(1 / 60);
      expect([offer(1), offer(2)], 'after the first strike').toEqual(['nothing: 0 rows', 'airstrike_v2: 2 rows']);
      expect(world.executeAction('airstrike_v2', true, false)).toBe(true);
      for (let f = 0; f < 60; f++) world.step(1 / 60);
      expect([offer(1), offer(2)], 'after both').toEqual(['nothing: 0 rows', 'nothing: 0 rows']);
    }, 300_000);
  });
}

const SUJO = DISC ? join(DISC, 'RUN/MP61.ZDB') : '';
describe.skipIf(!SUJO || !existsSync(SUJO))(`MP61: the radio's voice drawn as the original draws it (dev disc${SUJO && existsSync(SUJO) ? '' : ': SKIPPED'})`, () => {
  it('a page\'s presentation run draws its own RANDOM_WEIGHT (FUN_0025dcf0: rand / 2^31 <= p): each of radio_inbound\'s three lines', () => {
    const map = simMapFromBytes(readFileSync(SUJO), 'RUN/MP61.ZDB');
    const heard = (draws: number[]): string[] => {
      const out: string[] = [];
      const world = new WorldState(map.meta!, map.ground, map.grid, { sound: (name) => { if (name.startsWith('^PO_')) out.push(name); } });
      world.applyInitial();
      let i = 0;
      world.presentationRandom = () => draws[i++ % draws.length]!;
      world.executeAction('airstrike_v1', false, true);
      for (let f = 0; f < 6 * 60; f++) world.step(1 / 60);
      return out;
    };
    expect(heard([0.1])).toEqual(['^PO_0268']);             // the first IF: 0.1 <= 0.33
    expect(heard([0.9, 0.2])).toEqual(['^PO_0269']);        // the ELSEIF: a second draw
    expect(heard([0.9, 0.9])).toEqual(['^PO_0270']);        // the ELSE
  }, 300_000);
});

/**
 * The final read's F1 (research 174 s10.13): a placed call's point starts from the vector its flag 0x10 names and adds
 * the one its flag 0x20 names (`FUN_0025d5c0` D:L107622-107636: the vector carried through the place node's chain by
 * `FUN_00310980`, then `FUN_00309240`'s add). Every base's `fire_explode_med` carries 0x18 with (0,10,0), (0,12,0) or
 * (0,15,0); one of Crossroads' demo-site fires (0,30,0). The page drew them at the place node's origin.
 */
const near2 = (a: readonly number[], b: readonly number[]): boolean => Math.abs(a[0]! - b[0]!) < 0.01 && Math.abs(a[2]! - b[2]!) < 0.01;
for (const stem of ['MP61', 'MP72']) {
  const path = DISC ? join(DISC, `RUN/${stem}.ZDB`) : '';
  const here = !!path && existsSync(path);
  describe.skipIf(!here)(`${stem}: a placed call's fire stands at its vector above the place (dev disc${here ? '' : ': SKIPPED'})`, () => {
    it(stem === 'MP61' ? 'the terrorist base\'s death: each of its five fire_explode_med 10, 12 or 15 above its effect point' : 'seal_demo_site1: the dust and one fire at damage_point, the other fire 30 above it', () => {
      const map = simMapFromBytes(readFileSync(path), `RUN/${stem}.ZDB`);
      const effects: Effect[] = [];
      const page = buildPageWorld(map as unknown as LoadedMap, {
        setNodeActive: () => undefined, sound: () => undefined, log: () => undefined,
        effect: (name, at) => { effects.push({ name, at: [at[0], at[1], at[2]], t: 0 }); },
      })!;
      const world = page.world, origin = (p: string) => (map.meta!.worlds!.get(p) as number[]).slice(12, 15);
      if (stem === 'MP61') {
        const d = world.scene.destructibles.find((x) => x.anim === 'destroy_terrorist_base')!;
        expect(world.takeDeath(d.id, false)).toBe(true);
      } else {
        const lib = world.program('seal_demo_site1')!;
        const nodes = placeRefs(map.meta!, lib.program.nodes, lib.search, lib.program.root, null, lib.parents);
        expect(world.runProgram(lib.program, { root: nodes[lib.program.root] ?? null, nodes, caller: null, valve: null, silent: false, presentation: true })).not.toBeNull();
      }
      for (let f = 0; f < 10 * 60; f++) world.step(1 / 60);
      const points = [...map.meta!.worlds!.keys()].filter((p) => /\/(effect_point\d|damage_point)$/.test(p));
      const rise = effects.filter((e) => /explode/.test(e.name)).map((e) => {
        const at = points.find((p) => near2(origin(p), e.at));
        return `${e.name} ${at ? at.split('/').pop() : 'nowhere'} +${at ? +(e.at[1] - origin(at)[1]!).toFixed(2) : '?'}`;
      }).sort();
      expect(rise).toEqual(stem === 'MP61'
        // The death's five placed fires (`destroy_terrorist_base`), each at its call's own vector.
        ? ['fire_explode_med effect_point1 +10', 'fire_explode_med effect_point2 +10', 'fire_explode_med effect_point2 +10',
          'fire_explode_med effect_point2 +12', 'fire_explode_med effect_point2 +15']
        : ['dust_explode_long damage_point +0', 'fire_explode_med damage_point +0', 'fire_explode_med damage_point +30']);
    }, 300_000);
  });
}
