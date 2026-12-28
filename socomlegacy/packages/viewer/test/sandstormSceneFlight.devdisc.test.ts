// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Reader, Zar, parseZdb, zdbMember } from '@s2u/archive';
import { decodeEffectProgram, parseAnimSets, parseSceneGraph, readKitTable, sceneRoundOf } from '@s2u/scene';
import { readMapMeta } from '../src/mapMeta';
import { groundGrid, packGround } from '../src/mover';
import { WorldState, type WorldHooks } from '../src/worldState';

const disc = process.env.SOCOM_DISC;
const have = !!disc && existsSync(resolve(disc, 'RUN/MP73.ZDB'));

describe.skipIf(!have)('MP73 authored scripted flight (SOCOM_DISC required)', () => {
  it('retains both raw rocket direction operands and independent weapon/ammo timers', () => {
    const bytes = new Uint8Array(readFileSync(resolve(disc!, 'RUN/MP73.ZDB'))), toc = parseZdb(bytes);
    const anim = parseAnimSets(Zar.parse(zdbMember(bytes, toc, 'MZANIM.ZAR'))).sets.flatMap((s) => s.anims).find((a) => a.name === 'airstrike')!;
    const raw = anim.sequences.flatMap((s) => s.commands).filter((c) => c.type === 57);
    const decoded = decodeEffectProgram(anim).sequences.flatMap((s) => s.ops).filter((o) => o.op === 'fireWeapon');
    expect(decodeEffectProgram(anim).flags).toBe(0x22); // no copy: one shared aircraft program
    expect(raw).toHaveLength(2);
    expect(decoded).toHaveLength(2);
    for (let i = 0; i < 2; i++) {
      const r = new Reader(raw[i]!.bytes), op = decoded[i]!;
      expect([r.u8(4), r.u8(10)]).toEqual([0, 0]);
      expect(op).toMatchObject({ weapon: 'RPG', ammo: 'RPG Ammo', node: 4 + i, directionNode: 4 + i, f1: -1, f2: -1 });
      expect(op.direction).toEqual([r.f32(32), r.f32(36), r.f32(40)]);
      expect(Math.hypot(...op.direction!)).toBeCloseTo(0.9254961799689413, 12);
    }
    const table = readKitTable(readFileSync(resolve(disc!, 'RUN/ZWEAPON.ZAR')));
    expect(sceneRoundOf(table, 'RPG', 'RPG Ammo')?.record).toMatchObject({ muzzleVelocity: 400, acceleration: 980,
      armingDistance: 100, fuse: 20, removal: 20.1, hasBackblast: true });
  });

  it('reads all six firing-window programs directly from their WAIT operands', () => {
    const bytes = new Uint8Array(readFileSync(resolve(disc!, 'RUN/MP73.ZDB'))), toc = parseZdb(bytes);
    const anims = parseAnimSets(Zar.parse(zdbMember(bytes, toc, 'MZANIM.ZAR'))).sets.flatMap((s) => s.anims);
    // MZANIM.ZAR: alternating CALL_SEQUENCE / STOP_SEQUENCE around these fixed-second WAITs.
    const waits = [[5, 2, 3, 3], [5.5, 2.25, 3, 2], [6, 2, 3, 2, 2, 1]];
    for (const route of ['cliff', 'dunes']) for (let pattern = 1; pattern <= 3; pattern++) {
      const anim = anims.find((a) => a.name === 'airstrike')!;
      const sequence = anim.sequences.find((sequence) => sequence.name === `timing${route}${pattern}`)!;
      const raw = sequence.commands.filter((command) => command.type === 15).map((command) => new Reader(command.bytes));
      expect(raw.map((r) => r.u16(4) & 0x30)).toEqual(waits[pattern - 1]!.map(() => 0));
      expect(raw.map((r) => r.f32(8))).toEqual(waits[pattern - 1]);
    }
  });

  it('accepts the other radio action while refusing a copy of its already-running shared aircraft child', () => {
    const bytes = new Uint8Array(readFileSync(resolve(disc!, 'RUN/MP73.ZDB'))), toc = parseZdb(bytes);
    const meta = readMapMeta(bytes, toc, 'MP73', parseSceneGraph(Zar.parse(zdbMember(bytes, toc, 'MP73_GEO.ZED'))));
    const ground = packGround({ atomCount: 8192, posts: 16, cellDim: 200, cellsX: 1, cellsZ: 1, originX: 0, originZ: 0 }, [], []);
    const starts: string[] = [];
    const world = new WorldState(meta, ground, groundGrid(ground), { soundSlot: (key, verb) => { if (verb === 'start') starts.push(key); } });
    world.applyInitial();
    expect(world.executeAction('airstrike1', false)).toBe(true);
    for (let i = 0; i < 4 * 60; i++) world.step(1 / 60);
    expect(world.executeAction('airstrike2', false)).toBe(true);
    for (let i = 0; i < 4 * 60; i++) world.step(1 / 60);
    expect(world.valve('strikecliffs')).toBe(1);
    expect(world.valve('strikedunes')).toBe(0);
    expect(starts).toHaveLength(3);
  });

  it('rewinds across the aircraft child start to the same pose and visibility as a fresh join', () => {
    const bytes = new Uint8Array(readFileSync(resolve(disc!, 'RUN/MP73.ZDB'))), toc = parseZdb(bytes);
    const meta = readMapMeta(bytes, toc, 'MP73', parseSceneGraph(Zar.parse(zdbMember(bytes, toc, 'MP73_GEO.ZED'))));
    const make = () => {
      const visible = new Map<string, boolean>();
      const ground = packGround({ atomCount: 8192, posts: 16, cellDim: 200, cellsX: 1, cellsZ: 1, originX: 0, originZ: 0 }, [], []);
      const world = new WorldState(meta, ground, groundGrid(ground), { visible: (path, on) => visible.set(path, on) });
      world.applyInitial(); return { world, visible };
    };
    const room = make(), page = make(), fresh = make();
    expect(room.world.executeAction('airstrike1', false)).toBe(true);
    expect(page.world.executeAction('airstrike1', false, true)).toBe(true);
    for (let i = 0; i < 60; i++) room.world.step(1 / 60);
    for (let i = 0; i < 4 * 60; i++) page.world.step(1 / 60);
    const state = room.world.presentationState();
    fresh.world.hydratePresentation(state);
    page.world.hydratePresentation(state);
    expect(page.world.nodePose('worldmodel/chopper1')).toEqual(fresh.world.nodePose('worldmodel/chopper1'));
    expect(page.visible.get('worldmodel/chopper1')).toBe(fresh.visible.get('worldmodel/chopper1'));
    for (let i = 0; i < 4 * 60; i++) page.world.step(1 / 60);
    expect(page.world.nodePose('worldmodel/chopper1')).not.toBeNull();
    page.world.hydratePresentation({ actions: [], valves: [] });
    const empty = make(); empty.world.hydratePresentation({ actions: [], valves: [] });
    expect(page.world.nodePose('worldmodel/chopper1')).toEqual(empty.world.nodePose('worldmodel/chopper1'));
    expect(page.visible.get('worldmodel/chopper1')).toBe(empty.visible.get('worldmodel/chopper1'));
  });

  it.each(['airstrike1', 'airstrike2'])('%s: the page follows all three authored counter patterns and joins a current flight', (valve) => {
    const bytes = new Uint8Array(readFileSync(resolve(disc!, 'RUN/MP73.ZDB'))), toc = parseZdb(bytes);
    const meta = readMapMeta(bytes, toc, 'MP73', parseSceneGraph(Zar.parse(zdbMember(bytes, toc, 'MP73_GEO.ZED'))));
    const make = (hooks?: WorldHooks) => {
      const ground = packGround({ atomCount: 8192, posts: 16, cellDim: 200, cellsX: 1, cellsZ: 1, originX: 0, originZ: 0 }, [], []);
      const w = new WorldState(meta, ground, groundGrid(ground), hooks); w.applyInitial(); return w;
    };
    const points: number[][] = [];
    // Lane MAPS: next's `fire` hook hands the live transform itself (its fifth argument, SCENE_FIRE_LIVE_NODE_READING).
    const room = make({ fire: (op, _path, _by, _context, live) => {
      if (op.weapon !== 'RPG') return;
      const shot = live;
      expect(shot).toBeTruthy();
      expect(Math.hypot(...shot!.direction) * 400).toBeCloseTo(400, 8); // FUN_00269170 ends by normalizing
      points.push(shot!.point);
    } }), page = make();
    const counter = valve === 'airstrike1' ? 'strikecliffs' : 'strikedunes';
    for (let cycle = 1; cycle <= 4; cycle++) {
      expect(room.executeAction(valve, false, false)).toBe(true);
      expect(page.executeAction(valve, false, true)).toBe(true);
      for (let i = 0; i < 12 * 60; i++) { room.step(1 / 60); page.step(1 / 60); }
      expect(page.nodePose('worldmodel/chopper1')).toEqual(room.nodePose('worldmodel/chopper1'));
      expect(room.valve(counter)).toBe(cycle % 3);
      expect(page.valve(counter)).toBe(0);
      expect(new Map(page.presentationState().valves).get(counter)).toBe(room.valve(counter));
      const joined = make(); joined.hydratePresentation(room.presentationState());
      const at = joined.nodePose('worldmodel/chopper1')?.translation;
      expect(at).not.toBeNull();
      room.nodePose('worldmodel/chopper1')!.translation!.forEach((x, k) => expect(at![k]).toBeCloseTo(x, 4));
      for (let i = 0; i < 46 * 60; i++) { room.step(1 / 60); page.step(1 / 60); }
    }
    expect(room.valve(counter)).toBe(1);
    expect(points.length).toBeGreaterThan(20);
    expect(new Set(points.map((p) => p.map((x) => x.toFixed(2)).join(','))).size).toBeGreaterThan(10);
    room.reset(); page.reset();
    expect(room.presentationState().actions).toEqual([]);
    expect(page.presentationState().actions).toEqual([]);
  });
});
