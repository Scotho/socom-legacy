import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { groundGrid, TICK } from '../src/mover';
import { loadSimMap, type SimMap } from '../src/simMap';
import { forkGround, ROOM_SKIP_EFFECTS_READING, WorldState } from '../src/worldState';

/**
 * Sandstorm piece 8 (lane MAPS, 2026-12-19): MP73's own destructibles held -- the disc's health records through the
 * readers, and what each death program does in the port's world (the room's, `ROOM_SKIP_EFFECTS_READING`), its death told
 * to a joiner's world by the snapshot and both put back at the round's reset. A READING of the disc run on the port's
 * runner, not a measurement of the original: what the original does at each death is the lane's capture C6 (Shadow PC 3,
 * two consoles; SANDSTORM-PLAN 4B). The doors and the three access barriers are `remainingDoors` / `remainingBarriers`;
 * the comm wall's and the AA gun's blast gates are `blastSkipWiden.parity`; the bomb round is `roomBreachBomb`.
 */
const DISC = process.env.SOCOM_DISC;
const HAVE = !!DISC && existsSync(resolve(DISC, 'RUN/MP73.ZDB'));
const RADIO = 'worldmodel/radio_control=radio_control';
const ROWS = [`${RADIO}/radio_call/radio_call_1`, `${RADIO}/radio_call/radio_call_2`];

function fresh(map: SimMap, room: boolean): WorldState {
  const ground = forkGround(map.ground);
  const world = new WorldState(map.meta!, ground, groundGrid(ground));
  if (room) world.skipEffects = ROOM_SKIP_EFFECTS_READING;
  world.applyInitial();
  return world;
}

describe.skipIf(!HAVE)('MP73 Sandstorm: its destructibles on the dev disc (SOCOM_DISC required)', () => {
  let map: SimMap;
  const load = async (): Promise<SimMap> => (map ??= await loadSimMap(new FsAssetSource(DISC!), 'RUN/MP73.ZDB'));

  it('the health records: the radio, the comm wall, the AA gun, the transformer, 53 windows, three accesses, the plank, the base', async () => {
    const world = fresh(await load(), true);
    const by = new Map<string, { n: number; hp: number[]; shield: number[] }>();
    for (const d of world.health.list) {
      const e = by.get(d.anim) ?? { n: 0, hp: [], shield: [] };
      e.n++; e.hp.push(+world.health.hp(d.id).toFixed(3)); e.shield.push(d.shield);
      by.set(d.anim, e);
    }
    const one = (anim: string) => { const e = by.get(anim)!; return { n: e.n, hp: e.hp[0], shield: e.shield[0] }; };
    expect([...by.keys()].sort()).toEqual(['access1', 'access2', 'access3', 'destroy_aagun', 'destroy_comm_wall', 'destroy_terrorist_base',
      'kill_radio', 'kill_rtower', 'plankaccess1', 'wglass']);
    expect(one('kill_radio')).toEqual({ n: 1, hp: 1, shield: 0 });                 // radio_good
    expect(one('destroy_comm_wall')).toEqual({ n: 1, hp: 0.1, shield: 21 });       // basedi_fake: only MPBOMB's 50 beats 21
    expect(one('destroy_aagun')).toEqual({ n: 1, hp: 1, shield: 9 });
    expect(one('kill_rtower')).toEqual({ n: 1, hp: 1, shield: 17 });               // transformerdi
    expect(one('plankaccess1')).toEqual({ n: 1, hp: 0, shield: 0 });
    expect(one('destroy_terrorist_base')).toEqual({ n: 1, hp: 2, shield: 21 });
    expect(by.get('wglass')!.n).toBe(53);
    expect(by.get('wglass')!.shield.every((s) => s === 0)).toBe(true);
    for (const a of ['access1', 'access2', 'access3']) expect(one(a)).toEqual({ n: 1, hp: 1, shield: 17 });
  });

  /** Each death program's drawn result, run 20 s on the room's world: the nodes it turned off and on. */
  const DEATHS: { anim: string; off: string[]; on: string[]; changed: number }[] = [
    { anim: 'kill_radio', off: [...ROWS, `${RADIO}/radio_on`], on: [], changed: 3 },
    { anim: 'kill_rtower', off: [...ROWS, `${RADIO}/radio_on`, 'worldmodel/twr/lighton', 'worldmodel/transformer/transformerdi', 'worldmodel/vistwr'],
      on: ['worldmodel/transformer/broken'], changed: 10 },
    { anim: 'destroy_aagun', off: ['worldmodel/aagun/aagun_zpu4=aagun_zpu4/good_parts/di_good'], on: ['worldmodel/aagun/aagun_zpu4=aagun_zpu4/whats_left/di_left'], changed: 5 },
    { anim: 'plankaccess1', off: ['worldmodel/plankaccess1/good_parts/di_good'], on: ['worldmodel/plankaccess1/whats_left'], changed: 5 },
    { anim: 'destroy_comm_wall', off: ['worldmodel/wall_breaker/good', 'worldmodel/wall_breaker/good/basedi_fake'], on: [], changed: 40 },
    { anim: 'destroy_terrorist_base', off: [], on: [], changed: 0 },
  ];

  it.each(DEATHS)('$anim: dies once, its program turns its nodes, a joiner is told by the snapshot, the reset puts both back', async ({ anim, off, on, changed }) => {
    const m = await load();
    const room = fresh(m, true);
    const paths = m.meta!.instances.map((i) => i.path);
    const before = new Map(paths.map((p) => [p, room.isActive(p)]));
    const d = room.health.list.find((x) => x.anim === anim)!;
    const hit = () => room.health.hitAt(d.targetPath, { kind: 'explosion', rating: 50, modifier: 0, point: [0, 0, 0] });
    expect(hit()).toEqual({ applied: true, died: true });
    for (let t = 0; t < 20 * 60; t++) room.step(TICK);
    expect(hit(), 'a second death').toEqual({ applied: false, died: false });
    expect(room.health.hp(d.id)).toBe(0);
    const turned = paths.filter((p) => before.get(p) !== room.isActive(p));
    expect(turned.length).toBe(changed);
    for (const p of off) expect(room.isActive(p), p).toBe(false);
    for (const p of on) expect(room.isActive(p), p).toBe(true);

    // The fifth fresh review's F4: the joiner is held on every node the death turned, and on the record's death itself --
    // laid as a welcome lays it: the snapshot's world, then the welcome's `sceneDead` (match `room.ts` `sceneDeadWire`: every
    // spent record), each taken silently. The radio's and the base's targets stay drawn at their deaths, so the snapshot
    // alone cannot imply them (SCENE_DEATH_ON_WIRE_READING 'targetOffOrTold'): the welcome's list tells them.
    const joiner = fresh(m, false);
    joiner.applyWire(room.wireAll(), true);
    for (const x of room.health.list) if (room.health.isSpent(x.id)) joiner.takeDeath(x.id, true);
    for (const p of turned) expect(joiner.isActive(p), `joiner ${p}`).toBe(room.isActive(p));
    expect(joiner.health.isSpent(d.id), 'the joiner holds the record spent').toBe(true);

    room.reset(); joiner.reset();
    expect(joiner.health.isSpent(d.id)).toBe(false);
    for (const p of turned) {
      expect(room.isActive(p), `room reset ${p}`).toBe(before.get(p));
      expect(joiner.isActive(p), `joiner reset ${p}`).toBe(before.get(p));
    }
    expect(room.health.hp(d.id)).toBe(d.health);
  }, 60_000);

  it("the radio's two rows are gone with the radio, and with the transformer (its power): nothing left to pick", async () => {
    const m = await load();
    for (const anim of ['kill_radio', 'kill_rtower']) {
      const room = fresh(m, true);
      for (const p of ROWS) expect(room.isActive(p), `${anim} before: ${p}`).toBe(true);
      const d = room.health.list.find((x) => x.anim === anim)!;
      room.health.hitAt(d.targetPath, { kind: 'explosion', rating: 50, modifier: 0, point: [0, 0, 0] });
      for (let t = 0; t < 5 * 60; t++) room.step(TICK);
      for (const p of ROWS) expect(room.isActive(p), `${anim} after: ${p}`).toBe(false);
    }
  }, 60_000);
});
