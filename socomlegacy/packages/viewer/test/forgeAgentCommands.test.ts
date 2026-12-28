import { describe, expect, it } from 'vitest';
import { exportForgeCommand, FORGE_EXPORT_COMMAND, planForgeLayout } from '../src/forge/agent/commands';
import { exportForgePack } from '../src/forge/exportPack';
import { DEPENDENCY, DEPENDENCY_TEAM, dependentYard, discYard, rulesYard } from './forge/exportFixture';
import { emptyLayout, serializeLayout } from '../src/forge/layout';
import { History, recordEdit, decodeHistoryStep, encodeHistoryStep } from '../src/forge/history';
import { layoutOfRecord, recordOfLayout } from '../src/forge/record';
import { contentAssetKey } from '@s2u/creator-contracts';
import { REF } from './packs/contentFixtures';

describe('Forge recipe plans use the existing layout and history', () => {
  it('placement.set changes one field a placement keeps, checked; a locked one, an unknown field or a bad value refused', () => {
    let l = planForgeLayout(emptyLayout({ kind: 'blank', library: 'floor' }), 'type.set', { type: 4 }, []);
    l = planForgeLayout(l, 'extraction.place', { at: [0, 0, 0] }, []);
    l = planForgeLayout(l, 'spawn.place', { team: 'A', at: [5, 0, 5] }, []);
    l = planForgeLayout(l, 'placement.set', { ref: 'xzone:0', field: 'width', value: 240 }, []);
    l = planForgeLayout(l, 'placement.set', { ref: 'xzone:0', field: 'name', value: 'Safety2' }, []);
    l = planForgeLayout(l, 'placement.set', { ref: 'spawn:0', field: 'team', value: 'B' }, []);
    expect(l.extractionZones![0]).toMatchObject({ name: 'Safety2', size: [240, 100] });
    expect(l.spawns[0]!.team).toBe('B');
    expect(() => planForgeLayout(l, 'placement.set', { ref: 'xzone:0', field: 'width', value: 0 }, [])).toThrow(/width/);
    expect(() => planForgeLayout(l, 'placement.set', { ref: 'xzone:0', field: 'name', value: 'bad/name' }, [])).toThrow(/name/);
    expect(() => planForgeLayout(l, 'placement.set', { ref: 'spawn:0', field: 'width', value: 1 }, [])).toThrow();
    let e = planForgeLayout(emptyLayout({ kind: 'blank', library: 'floor' }), 'type.set', { type: 4 }, []);
    e = planForgeLayout(e, 'hostage.place', { at: [1, 0, 1] }, []);
    e = planForgeLayout(e, 'placement.set', { ref: 'hostage:0', field: 'name', value: 'Doctor' }, []);
    e = planForgeLayout(e, 'placement.set', { ref: 'hostage:0', field: 'character', value: 'thai_wife' }, []);
    expect(e.hostages![0]).toMatchObject({ name: 'Doctor', character: 'thai_wife' });
    expect(() => planForgeLayout(e, 'placement.set', { ref: 'hostage:0', field: 'character', value: 'a b' }, [])).toThrow(/character/);
    // Another disc map's character: `<stem>:<character>` names its map (`source`); a bare one is the base's again.
    e = planForgeLayout(e, 'placement.set', { ref: 'hostage:0', field: 'character', value: 'MP6:mp_fem2' }, []);
    expect(e.hostages![0]).toMatchObject({ source: 'MP6', character: 'mp_fem2' });
    e = planForgeLayout(e, 'placement.set', { ref: 'hostage:0', field: 'character', value: 'thai_wife' }, []);
    expect(e.hostages![0]!.source).toBeUndefined();
    expect(() => planForgeLayout(e, 'placement.set', { ref: 'hostage:0', field: 'character', value: 'mp6:x' }, [])).toThrow(/character/);
    const locked = planForgeLayout(l, 'piece.lock', { refs: ['xzone:0'] }, []);
    expect(() => planForgeLayout(locked, 'placement.set', { ref: 'xzone:0', field: 'depth', value: 50 }, [])).toThrow(/locked/);
  });
  it("FP-1b (REVIEW-A 14): placed extraction zones are keyed xzone:<index>, a rules zone zone:<id> -- one key per kind", () => {
    let l = planForgeLayout(emptyLayout({ kind: 'blank', library: 'floor' }), 'type.set', { type: 4 }, []);
    l = planForgeLayout(l, 'extraction.place', { at: [0, 0, 0] }, []);
    // A rules zone whose authored id is "0" (`AUTHORED_ID` allows it): it no longer shares extraction zone 0's key.
    l = planForgeLayout(l, 'zone.place', { id: '0', shape: 'cylinder', at: [50, 0, 50], radius: 5, height: 3 }, []);
    l = planForgeLayout(l, 'piece.move', { refs: ['xzone:0'], delta: [1, 0, 0] }, []);
    expect(l.extractionZones![0]!.at).toEqual([1, 0, 0]);
    expect(l.zones![0]!.at).toEqual([50, 0, 50]);
    l = planForgeLayout(l, 'piece.move', { refs: ['zone:0'], delta: [0, 0, 1] }, []);
    expect(l.zones![0]!.at).toEqual([50, 0, 51]);
    expect(l.extractionZones![0]!.at).toEqual([1, 0, 0]);
    // A rules zone has no extraction zone's fields: refused by name, never a TypeError off a missing row.
    expect(() => planForgeLayout(l, 'placement.set', { ref: 'zone:0', field: 'width', value: 240 }, [])).toThrow(/zone:0 has no field to set/);
    expect(() => planForgeLayout(l, 'placement.set', { ref: 'zone:0', field: 'width', value: 240 }, [])).not.toThrow(TypeError);
  });
  it('a door is placed in any game type, Frostfire\'s bdoor_4 by default, its model set', () => {
    let l = planForgeLayout(emptyLayout({ kind: 'blank', library: 'floor' }), 'door.place', { at: [1, 0, 2], yaw: 0 }, []);
    expect(l.doors).toEqual([{ source: 'MP2', name: 'bdoor_4', at: [1, 0, 2], yaw: 0 }]);
    l = planForgeLayout(l, 'placement.set', { ref: 'door:0', field: 'model', value: 'MP2:wdoor_1' }, []);
    expect(l.doors![0]!.name).toBe('wdoor_1');
    // A gate and a C4 barrier: a disc map's access object copied (Death Trap's access1, Vigilance's access1 by default),
    // in any game type; moved, turned, its model set as a door's.
    let g = planForgeLayout(emptyLayout({ kind: 'blank', library: 'floor' }), 'gate.place', { at: [1, 2, 3], yaw: 0.5 }, []);
    g = planForgeLayout(g, 'barrier.place', { at: [4, 5, 6] }, []);
    expect([g.gates![0]!.source, g.gates![0]!.name, g.gates![0]!.at, g.gates![0]!.yaw]).toEqual(['MP11', 'access1', [1, 2, 3], 0.5]);
    expect([g.barriers![0]!.source, g.barriers![0]!.name]).toEqual(['MP51', 'access1']);
    g = planForgeLayout(g, 'placement.set', { ref: 'gate:0', field: 'model', value: 'MP62:access2' }, []);
    g = planForgeLayout(g, 'placement.set', { ref: 'barrier:0', field: 'model', value: 'MP61:access5' }, []);
    expect([g.gates![0]!.source, g.gates![0]!.name, g.barriers![0]!.source]).toEqual(['MP62', 'access2', 'MP61']);
    g = planForgeLayout(g, 'piece.move', { refs: ['gate:0'], delta: [1, 0, 0] }, []);
    expect(g.gates![0]!.at).toEqual([2, 2, 3]);
    // A piece's model (a ladder's Map and Ladder): its asset, `<archive>:<model>`; a pack's or a bad one refused.
    const p = planForgeLayout(planForgeLayout(emptyLayout({ kind: 'blank', library: 'floor' }), 'piece.place', { asset: 'MP73:ladder35', at: [0, 0, 0] }, []), 'placement.set', { ref: 'piece:0', field: 'model', value: 'MP82:ladder_guardtower1' }, []);
    expect(p.pieces[0]!.asset).toBe('MP82:ladder_guardtower1');
    expect(() => planForgeLayout(p, 'placement.set', { ref: 'piece:0', field: 'model', value: 'nope' }, [])).toThrow(/model/);
    expect(() => planForgeLayout(p, 'placement.set', { ref: 'piece:0', field: 'name', value: 'x' }, [])).toThrow(/piece/);
    const t = planForgeLayout(planForgeLayout(emptyLayout({ kind: 'blank', library: 'floor' }), 'turret.place', { at: [0, 0, 0] }, []), 'placement.set', { ref: 'turret:0', field: 'model', value: 'MP62:mp62MGLturret ' }, []);
    expect([t.turrets![0]!.source, t.turrets![0]!.name]).toEqual(['MP62', 'mp62MGLturret ']);   // the disc's spelling, its space kept
  });
  it('a turret is placed in any game type, Crossroads\' RMG by default, its model and lock set', () => {
    let l = planForgeLayout(emptyLayout({ kind: 'blank', library: 'floor' }), 'turret.place', { at: [1, 0, 2], yaw: 0.5 }, []);
    expect(l.turrets).toEqual([{ source: 'MP72', name: 'mp72_turret01', at: [1, 0, 2], yaw: 0.5 }]);
    l = planForgeLayout(l, 'placement.set', { ref: 'turret:0', field: 'model', value: 'MP72:mp72_turret02' }, []);
    expect(l.turrets![0]!.name).toBe('mp72_turret02');
    expect(() => planForgeLayout(l, 'placement.set', { ref: 'turret:0', field: 'model', value: 'bad' }, [])).toThrow(/model/);
  });
  it('a tactical point and a spectator view are placed in any game type, named Charlie and View1, their fields set', () => {
    let l = emptyLayout({ kind: 'blank', library: 'floor' });
    l = planForgeLayout(l, 'point.place', { at: [1, 0, 2] }, []);
    l = planForgeLayout(l, 'view.place', { at: [0, 50, 0], yaw: 90, pitch: -10 }, []);
    expect(l.tacPoints).toEqual([{ name: 'Charlie', kind: 1, at: [1, 0, 2] }]);
    expect(l.scenicViews).toEqual([{ name: 'View1', at: [0, 50, 0], yaw: 90, pitch: -10 }]);
    l = planForgeLayout(l, 'placement.set', { ref: 'point:0', field: 'name', value: 'Delta' }, []);
    l = planForgeLayout(l, 'placement.set', { ref: 'view:0', field: 'pitch', value: -30 }, []);
    expect([l.tacPoints![0]!.name, l.scenicViews![0]!.pitch]).toEqual(['Delta', -30]);
    expect(() => planForgeLayout(l, 'placement.set', { ref: 'point:0', field: 'kind', value: 40 }, [])).toThrow(/kind/);
  });
  it('an extraction zone is placed only on an Extraction layout, named Safety, then Safety2', () => {
    const blank = emptyLayout({ kind: 'blank', library: 'floor' });
    expect(() => planForgeLayout(blank, 'extraction.place', { at: [1, 0, 2] }, [])).toThrow(/Escort or Extraction/);
    expect(planForgeLayout(planForgeLayout(blank, 'type.set', { type: 3 }, []), 'extraction.place', { at: [0, 0, 0] }, []).extractionZones![0]!.name).toBe('Safety');
    let l = planForgeLayout(blank, 'type.set', { type: 4 }, []);
    l = planForgeLayout(l, 'extraction.place', { at: [1, 0, 2] }, []);
    l = planForgeLayout(l, 'extraction.place', { at: [50, 0, 2], size: [30, 40] }, []);
    expect(l.extractionZones).toEqual([{ name: 'Safety', at: [1, 0, 2], size: [100, 100] }, { name: 'Safety2', at: [50, 0, 2], size: [30, 40] }]);
  });
  it('a hostage is placed only on an Escort or Extraction layout', () => {
    const blank = emptyLayout({ kind: 'blank', library: 'floor' });
    expect(() => planForgeLayout(blank, 'hostage.place', { at: [1, 0, 2] }, [])).toThrow(/Escort or Extraction/);
    const extraction = planForgeLayout(blank, 'type.set', { type: 4 }, []);
    expect(planForgeLayout(extraction, 'hostage.place', { at: [1, 0, 2], yaw: 0 }, []).hostages).toEqual([{ p: [1, 0, 2], yaw: 0, name: 'Hostage1' }]);   // named as the disc names them
  });
  it('a bomb marker is placed only on a Demolition layout; any other type, or none, is refused', () => {
    const blank = emptyLayout({ kind: 'blank', library: 'floor' });
    expect(() => planForgeLayout(blank, 'bomb.place', { kind: 'start', at: [1, 0, 2] }, [])).toThrow(/Demolition/);
    const other = planForgeLayout(blank, 'type.set', { type: 5 }, []);
    expect(() => planForgeLayout(other, 'bomb.place', { kind: 'seal', at: [0, 0, 0] }, [])).toThrow(/Demolition/);
    const demolition = planForgeLayout(blank, 'type.set', { type: 2 }, []);
    expect(planForgeLayout(demolition, 'bomb.place', { kind: 'start', at: [1, 0, 2] }, []).objectives).toMatchObject({ gameType: 2, bomb: { start: [1, 0, 2] } });
  });
  it("Breach places the bomb start and the SEALs' site, as the page does; its Terrorists' site and Escort are refused", () => {
    const blank = emptyLayout({ kind: 'blank', library: 'floor' });
    const breach = planForgeLayout(blank, 'type.set', { type: 1 }, []);
    const started = planForgeLayout(breach, 'bomb.place', { kind: 'start', at: [1, 0, 2] }, []);
    expect(started.objectives).toMatchObject({ gameType: 1, bomb: { start: [1, 0, 2] } });
    expect(planForgeLayout(started, 'bomb.place', { kind: 'seal', at: [3, 0, 4] }, []).objectives?.bomb?.sites.map((s) => [s.team, s.at])).toEqual([[0, [3, 0, 4]]]);
    const code = (f: () => unknown): string | undefined => { try { f(); } catch (e) { return (e as { code?: string }).code; } return undefined; };
    expect(code(() => planForgeLayout(breach, 'bomb.place', { kind: 'terrorist', at: [0, 0, 0] }, []))).toBe('GAME_TYPE');
    expect(() => planForgeLayout(breach, 'bomb.place', { kind: 'terrorist', at: [0, 0, 0] }, [])).toThrow("The Terrorists' site plays no part in Breach; set the game type to Demolition to place it");
    const escort = planForgeLayout(blank, 'type.set', { type: 3 }, []);
    expect(code(() => planForgeLayout(escort, 'bomb.place', { kind: 'start', at: [0, 0, 0] }, []))).toBe('GAME_TYPE');
    const demolition = planForgeLayout(blank, 'type.set', { type: 2 }, []);
    expect(planForgeLayout(demolition, 'bomb.place', { kind: 'terrorist', at: [5, 0, 5] }, []).objectives?.bomb?.sites.map((s) => s.team)).toEqual([1]);
  });
  it('five edits and five undos restore the initial exact bytes and selection', () => {
    let layout = emptyLayout({ kind: 'blank', library: 'floor' });
    const initial = serializeLayout(layout);
    const history = new History(encodeHistoryStep(initial, []));
    for (let i = 0; i < 5; i++) {
      layout = planForgeLayout(layout, 'spawn.place', { team: 'A', at: [i, 0, 0] }, []);
      recordEdit(history, serializeLayout(layout), [], [`spawn:${i}`]);
    }
    for (let i = 0; i < 5; i++) layout = JSON.parse(decodeHistoryStep(history.undo()!).text);
    expect(serializeLayout(layout)).toBe(initial);
    expect(decodeHistoryStep(history.current()).picked).toEqual([]);
    expect(history.canRedo()).toBe(true);
  });
  it('validates the complete recipe before staging and keeps the original on invalid import', () => {
    const layout = emptyLayout({ kind: 'blank', library: 'floor' });
    expect(() => planForgeLayout(layout, 'layout.import', { layout: { v: 2, pieces: [] } }, [])).toThrow();
    expect(layout.pieces).toEqual([]);
  });
  it('refuses locked and missing refs atomically', () => {
    let layout = emptyLayout({ kind: 'blank', library: 'floor' });
    layout = planForgeLayout(layout, 'spawn.place', { team: 'A', at: [1, 2, 3] }, []);
    layout = planForgeLayout(layout, 'piece.lock', { refs: ['spawn:0'] }, []);
    expect(() => planForgeLayout(layout, 'piece.move', { refs: ['spawn:0'], delta: [4, 0, 0] }, [])).toThrow(/locked/);
    expect(() => planForgeLayout(layout, 'piece.delete', { refs: ['spawn:9'] }, [])).toThrow(/reference/);
    expect(layout.spawns[0]!.p).toEqual([1, 2, 3]);
  });
  it('FX-9: placement.set sets the pitch, roll and scale of a piece, rounded and clamped as the Inspector, kept by the record', () => {
    let l = planForgeLayout(emptyLayout({ kind: 'blank', library: 'floor' }), 'piece.place', { asset: 'MP2:crate', at: [10, 2, -5], yaw: Math.PI / 2 }, []);
    l = planForgeLayout(l, 'placement.set', { ref: 'piece:0', field: 'pitch', value: 15 }, []);
    l = planForgeLayout(l, 'placement.set', { ref: 'piece:0', field: 'roll', value: -30.4 }, []);
    l = planForgeLayout(l, 'placement.set', { ref: 'piece:0', field: 'scale', value: [2, 1.004, 0.5] }, []);
    const m = l.pieces[0]!.m;
    expect([m[12], m[13], m[14]], 'its place kept').toEqual([10, 2, -5]);
    let record = recordOfLayout(l, 'Tilted');
    expect(record.pieces[0]!.slice(0, 5)).toEqual([0, 10, 2, -5, 90]);
    expect(record.poses).toEqual([[0, 15, 330, 2, 1, 0.5]]);
    // Saved and reopened: the same pose, the same record.
    expect(recordOfLayout(layoutOfRecord(record), 'Tilted').poses).toEqual([[0, 15, 330, 2, 1, 0.5]]);
    // One number scales all three axes; one past the bounds is held at them; a pitch past 90 is held at 90 (the roll
    // then in the yaw, the record's one form at the gimbal).
    l = planForgeLayout(l, 'placement.set', { ref: 'piece:0', field: 'scale', value: 9 }, []);
    expect(recordOfLayout(l, 'Tilted').poses).toEqual([[0, 15, 330, 4, 4, 4]]);
    l = planForgeLayout(l, 'placement.set', { ref: 'piece:0', field: 'scale', value: 0.01 }, []);
    expect(recordOfLayout(l, 'Tilted').poses).toEqual([[0, 15, 330, 0.1, 0.1, 0.1]]);
    l = planForgeLayout(l, 'placement.set', { ref: 'piece:0', field: 'pitch', value: 120 }, []);
    record = recordOfLayout(l, 'Tilted');
    expect(record.poses).toEqual([[0, 90, 0, 0.1, 0.1, 0.1]]);
    expect(record.pieces[0]![4]).toBe(120);                                          // 90 less a roll of -30
    // A bad value is refused, the layout untouched.
    for (const [field, value] of [['scale', 0], ['scale', -1], ['scale', [1, 2]], ['scale', 'big'], ['pitch', 'up'], ['roll', 'left']] as const) {
      expect(() => planForgeLayout(l, 'placement.set', { ref: 'piece:0', field, value }, []), `${field} ${String(value)}`).toThrow(new RegExp(`^${field} must be`));
    }
  });

  it('FX-9: placement.set refuses the pitch, roll or scale of a marker by name, reason then remedy; the pitch of a view is its camera', () => {
    let l = planForgeLayout(emptyLayout({ kind: 'blank', library: 'floor' }), 'spawn.place', { team: 'A', at: [0, 0, 0] }, []);
    l = planForgeLayout(l, 'respawn.place', { team: 'B', at: [5, 0, 0] }, []);
    l = planForgeLayout(l, 'view.place', { at: [0, 10, 0], yaw: 0, pitch: 0 }, []);
    for (const ref of ['spawn:0', 'respawn:0']) {
      for (const field of ['pitch', 'roll', 'scale']) {
        let thrown: unknown = null;
        try { planForgeLayout(l, 'placement.set', { ref, field, value: 2 }, []); } catch (e) { thrown = e; }
        expect(thrown, `${ref} ${field}`).toMatchObject({ code: 'UNSUPPORTED' });
        expect((thrown as Error).message).toBe(`${field}: ${ref} is a marker, which turns about the vertical at its own size: turn it with piece.rotate, or tilt and scale a piece`);
      }
    }
    l = planForgeLayout(l, 'placement.set', { ref: 'view:0', field: 'pitch', value: -30 }, []);
    expect(l.scenicViews![0]!.pitch).toBe(-30);
    expect(() => planForgeLayout(l, 'placement.set', { ref: 'view:0', field: 'roll', value: 5 }, [])).toThrow(/view:0 is a marker/);
  });

  it('FX-9 (T10): placement.set refuses the pitch, roll or scale of a pack piece by name, the layout untouched', () => {
    const l = { ...emptyLayout({ kind: 'blank', library: 'floor' }),
      pieces: [{ asset: contentAssetKey(REF), m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 5, 1], content: REF }] };
    for (const field of ['pitch', 'roll', 'scale']) {
      let thrown: unknown = null;
      try { planForgeLayout(l, 'placement.set', { ref: 'piece:0', field, value: 2 }, []); } catch (e) { thrown = e; }
      expect(thrown, field).toMatchObject({ code: 'UNSUPPORTED' });
      expect((thrown as Error).message).toBe(`${field}: piece:0 is a pack piece, which turns about the vertical at its own size: tilt or scale a disc prop instead`);
    }
    expect(l.pieces[0]!.m).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 5, 1]);
  });

  it('turns a group about its centre and makes one exact layout edit', () => {
    let l = emptyLayout({ kind: 'blank', library: 'floor' });
    l = planForgeLayout(l, 'spawn.place', { team: 'A', at: [-1, 0, 0] }, []);
    l = planForgeLayout(l, 'spawn.place', { team: 'B', at: [1, 0, 0] }, []);
    l = planForgeLayout(l, 'selection.rotate', { yaw: Math.PI }, ['spawn:0', 'spawn:1']);
    expect(l.spawns[0]!.p[0]).toBeCloseTo(1);
    expect(l.spawns[1]!.p[0]).toBeCloseTo(-1);
  });
  it('validates every batch member atomically and rejects refs after destructive reindexing', () => {
    const initial = emptyLayout({ kind: 'blank', library: 'floor' });
    expect(() => planForgeLayout(initial, 'layout.batch', { edits: [
      { operation: 'spawn.place', args: { team: 'A', at: [1, 2, 3] } },
      { operation: 'settings.set', args: { settings: { players: 99 } } },
    ] }, [])).toThrow();
    expect(initial.spawns).toEqual([]);
    const added = planForgeLayout(initial, 'spawn.place', { team: 'A', at: [0, 0, 0] }, []);
    expect(() => planForgeLayout(added, 'layout.batch', { edits: [
      { operation: 'piece.delete', args: { refs: ['spawn:0'] } },
      { operation: 'piece.move', args: { refs: ['spawn:0'], delta: [1, 0, 0] } },
    ] }, [])).toThrow(/reuse revision refs/);
  });
  it('refuses duplicate piece, spawn and NPC references before deleting any locked neighbour', () => {
    const l = emptyLayout({ kind: 'blank', library: 'floor' });
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    l.pieces = [{ asset: 'MP2:crate', m: [...identity] }, { asset: 'MP2:crate', m: [...identity], locked: true }];
    l.spawns = [{ team: 'A', p: [0, 0, 0], yaw: 0 }, { team: 'B', p: [1, 0, 0], yaw: 0, locked: true }];
    l.npcs = [{ side: 'seal', type: 0, p: [0, 0, 0], yaw: 0 }, { side: 'terrorist', type: 0, p: [1, 0, 0], yaw: 0, locked: true }];
    const before = serializeLayout(l);
    for (const kind of ['piece', 'spawn', 'npc']) {
      const args = { refs: [`${kind}:0`, `${kind}:0`] };
      expect(() => planForgeLayout(l, 'piece.delete', args, [])).toThrow(/unique|duplicate/);
      expect(() => planForgeLayout(l, 'layout.batch', { edits: [{ operation: 'piece.delete', args }] }, [])).toThrow(/unique|duplicate/);
      expect(serializeLayout(l)).toBe(before);
    }
  });
});

/**
 * The Forge review of 2026-12-22, row 20 (a browser adaptation, the agent's own delete; no save format changes). A
 * layout names its rows by their PLACE in a list: a damage trigger's prop (`triggers[].piece`), a switch's prop and its
 * gate, a program's targets (a piece, a gate, a barrier), the Outliner's tree and order (`piece:3`, `door:0`). The agent's
 * delete took rows out of the lists and left every such number as it was, so each one after the hole named the NEXT
 * object: delete the crate at 0 and the fuel tank's trigger sat on the wall. The person's own delete is safe (the page
 * works from the objects themselves). Every number after a removed row moves down with its row, and a link to the removed
 * row itself is dropped as the page's own delete drops it: a trigger or a switch linked to nothing, a step that showed,
 * hid, faded or ran it gone, a sound or an effect at no object.
 */
describe('row 20: an agent\'s delete keeps every link on the object it named', () => {
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const at = (x: number): number[] => { const m = [...identity]; m[12] = x; return m; };
  /** Three props (a crate, a fuel tank, a wall), two gates, two spawns; a trigger on the tank, a switch on the wall opening the second gate, a program hiding the wall. */
  const yard = (): ReturnType<typeof emptyLayout> => {
    const l = emptyLayout({ kind: 'blank', library: 'floor' });
    l.pieces = [{ asset: 'MP2:crate', m: at(0) }, { asset: 'MP2:tank', m: at(100) }, { asset: 'MP2:wall', m: at(200) }];
    l.spawns = [{ team: 'A', p: [0, 0, 0], yaw: 0 }, { team: 'B', p: [50, 0, 0], yaw: 0 }];
    return l;
  };
  const linked = (): ReturnType<typeof emptyLayout> => {
    const l = yard();
    l.triggers = [{ piece: 1, health: 10, armor: 0, shield: 0 }];
    l.mapScript = { steps: [{ do: 'wait', seconds: 1 }, { do: 'hide', target: { piece: 2 } }], sequences: [{ name: 'later', steps: [{ do: 'show', target: { piece: 2 } }, { do: 'sound', name: 'door_open', at: { piece: 1 } }] }] };
    l.tree = [['piece:2', 'piece:1'], ['spawn:1', 'piece:2']];
    l.order = ['piece:0', 'piece:1', 'piece:2', 'spawn:0', 'spawn:1'];
    return l;
  };

  it('deleting the first prop moves every later number down with its row: the trigger, the program, the tree and the order', () => {
    const l = planForgeLayout(linked(), 'piece.delete', { refs: ['piece:0'] }, []);
    expect(l.pieces.map((p) => p.asset)).toEqual(['MP2:tank', 'MP2:wall']);
    expect(l.triggers).toEqual([{ piece: 0, health: 10, armor: 0, shield: 0 }]);                    // still on the fuel tank
    expect(l.mapScript!.steps).toEqual([{ do: 'wait', seconds: 1 }, { do: 'hide', target: { piece: 1 } }]);   // still the wall
    expect(l.mapScript!.sequences![0]!.steps).toEqual([{ do: 'show', target: { piece: 1 } }, { do: 'sound', name: 'door_open', at: { piece: 0 } }]);
    expect(l.tree).toEqual([['piece:1', 'piece:0'], ['spawn:1', 'piece:1']]);
    expect(l.order).toEqual(['piece:0', 'piece:1', 'spawn:0', 'spawn:1']);
  });

  it('deleting a spawn renumbers the spawns after it in the tree and the order, and leaves the props\' numbers alone', () => {
    const l = planForgeLayout(linked(), 'piece.delete', { refs: ['spawn:0'] }, []);
    expect(l.spawns.map((s) => s.team)).toEqual(['B']);
    expect(l.tree).toEqual([['piece:2', 'piece:1'], ['spawn:0', 'piece:2']]);
    expect(l.order).toEqual(['piece:0', 'piece:1', 'piece:2', 'spawn:0']);
    expect(l.triggers![0]!.piece).toBe(1);
  });

  it('a deleted parent\'s child moves up to the nearest parent that stays, as the page\'s own delete moves it', () => {
    // The second reader's point at 1f677044e6: the child went to the TOP, where the page's own delete (`removeRoot`)
    // moves it up to the deleted row's own parent -- so an agent that deleted a wall took its lamp out of its folder.
    const l = yard();
    l.tree = [['piece:1', 'piece:0'], ['piece:2', 'piece:1']];                                      // crate > tank > wall
    l.order = ['piece:0', 'piece:1', 'piece:2', 'spawn:0', 'spawn:1'];
    const out = planForgeLayout(l, 'piece.delete', { refs: ['piece:1'] }, []);
    expect(out.tree).toEqual([['piece:1', 'piece:0']]);                                              // the wall, now piece:1, under the crate
    expect(out.order).toEqual(['piece:0', 'piece:1', 'spawn:0', 'spawn:1']);
  });

  it('a folder holds a wall that holds a lamp; the wall deleted: the lamp stays in the folder', () => {
    const l = yard();
    l.folders = [{ name: 'Hut' }];
    l.tree = [['piece:1', 'folder:0'], ['piece:2', 'piece:1']];                                      // Hut > tank > wall
    const out = planForgeLayout(l, 'piece.delete', { refs: ['piece:1'] }, []);
    expect(out.tree).toEqual([['piece:1', 'folder:0']]);
    expect(out.folders).toEqual([{ name: 'Hut' }]);
  });

  it('a parent and its own parent deleted in one call: the child moves up past both, to the folder or to the top', () => {
    const inFolder = yard();
    inFolder.folders = [{ name: 'Hut' }];
    inFolder.tree = [['piece:0', 'folder:0'], ['piece:1', 'piece:0'], ['piece:2', 'piece:1']];      // Hut > crate > tank > wall
    expect(planForgeLayout(inFolder, 'piece.delete', { refs: ['piece:1', 'piece:0'] }, []).tree).toEqual([['piece:0', 'folder:0']]);
    const bare = yard();
    bare.tree = [['piece:1', 'piece:0'], ['piece:2', 'piece:1']];
    expect(planForgeLayout(bare, 'piece.delete', { refs: ['piece:0', 'piece:1'] }, []).tree ?? []).toEqual([]);
  });

  it('a link to the deleted row itself is dropped, as the page\'s own delete drops it: the trigger unlinked, the step gone, the sound at no object', () => {
    const tank = planForgeLayout(linked(), 'piece.delete', { refs: ['piece:1'] }, []);
    expect(tank.pieces.map((p) => p.asset)).toEqual(['MP2:crate', 'MP2:wall']);
    expect(tank.triggers).toEqual([{ health: 10, armor: 0, shield: 0 }]);                             // linked to nothing: it does nothing
    expect(tank.mapScript!.steps).toEqual([{ do: 'wait', seconds: 1 }, { do: 'hide', target: { piece: 1 } }]);
    expect(tank.mapScript!.sequences![0]!.steps).toEqual([{ do: 'show', target: { piece: 1 } }, { do: 'sound', name: 'door_open' }]);
    expect(tank.tree).toEqual([['spawn:1', 'piece:1']]);
    const wall = planForgeLayout(linked(), 'piece.delete', { refs: ['piece:2'] }, []);
    expect(wall.triggers![0]!.piece).toBe(1);
    expect(wall.mapScript!.steps).toEqual([{ do: 'wait', seconds: 1 }]);                               // the step that hid the wall is gone
    expect(wall.mapScript!.sequences![0]!.steps).toEqual([{ do: 'sound', name: 'door_open', at: { piece: 1 } }]);
    expect(wall.tree, 'the spawn that stood under the wall moves up to the tank, the wall\'s own parent').toEqual([['spawn:1', 'piece:1']]);
    expect(wall.order).toEqual(['piece:0', 'piece:1', 'spawn:0', 'spawn:1']);
  });

  it('a gate\'s switch follows its gate: the gate before it deleted, the number moves down; its own gate deleted, it opens none', () => {
    const l = yard();
    l.gates = [{ source: 'MP6', name: 'gate_a', at: [0, 0, 50], yaw: 0 }, { source: 'MP6', name: 'gate_b', at: [100, 0, 50], yaw: 0 }];
    l.switches = [{ gate: 1, at: [90, 0, 40], yaw: 0 }];
    l.mapScript = { steps: [{ do: 'wait', seconds: 1 }, { do: 'hide', target: { gate: 1 } }] };
    const first = planForgeLayout(l, 'piece.delete', { refs: ['gate:0'] }, []);
    expect(first.gates!.map((g) => g.name)).toEqual(['gate_b']);
    expect(first.switches![0]!.gate).toBe(0);
    expect(first.mapScript!.steps[1]).toEqual({ do: 'hide', target: { gate: 0 } });
    const own = planForgeLayout(l, 'piece.delete', { refs: ['gate:1'] }, []);
    expect(own.switches![0]!.gate).toBeUndefined();
    expect(own.mapScript!.steps).toEqual([{ do: 'wait', seconds: 1 }]);
  });

  it('two rows deleted at once, out of order: each later number moves down by the rows gone before it', () => {
    const l = yard();
    l.pieces.push({ asset: 'MP2:barrel', m: at(300) }, { asset: 'MP2:sign', m: at(400) });
    l.triggers = [{ piece: 4, health: 0, armor: 0, shield: 0 }, { piece: 1, health: 5, armor: 0, shield: 0 }];
    l.order = ['piece:4', 'piece:3', 'piece:2', 'piece:1', 'piece:0'];
    const out = planForgeLayout(l, 'piece.delete', { refs: ['piece:3', 'piece:0'] }, []);
    expect(out.pieces.map((p) => p.asset)).toEqual(['MP2:tank', 'MP2:wall', 'MP2:sign']);
    expect(out.triggers!.map((t) => t.piece)).toEqual([2, 0]);                                        // the sign, the tank
    expect(out.order).toEqual(['piece:2', 'piece:1', 'piece:0']);
  });
});

/**
 * FX-11a slice 4 (FX.R4; the pack format 0.2 spec section 5: "the agent gets the same act as `forge.export`"; a browser
 * adaptation with no original): the agent's pack export runs `exportForgePack` for the open layout and answers the file
 * list's paths and sizes and the pack reference -- never the bytes -- with the export's own refusals, each code named.
 */
describe('FX-11a: forge.export, the agent twin of the pack export', () => {
  it('is named forge.export', () => {
    expect(FORGE_EXPORT_COMMAND).toBe('forge.export');
  });

  it('answers the paths, sizes, name and reference of the export, and no bytes', async () => {
    const answer = await exportForgeCommand(discYard(), { id: 'yard.map', version: '1.0.0', team: 'Yard_Builder' });
    const direct = await exportForgePack({ layout: discYard(), id: 'yard.map', version: '1.0.0', team: 'Yard_Builder' });
    if (!direct.ok) throw new Error('refused');
    expect(answer.files).toEqual(direct.files.map((f) => ({ path: f.path, size: f.bytes.length })));
    expect([answer.name, answer.ref, answer.size]).toEqual([direct.name, direct.ref, direct.zip.length]);
    expect(Object.keys(answer).sort()).toEqual(['files', 'name', 'ref', 'size']);
    expect(JSON.stringify(answer).length).toBeLessThan(2048);
  });

  it('exports a layout with a rules draft, and one that requires another pack under its own team', async () => {
    const rules = await exportForgeCommand(await rulesYard(), { id: 'vault.map', version: '1.0.0' });
    expect(rules.files.map((f) => f.path)).toContain('rules/mode.json');
    const dep = await exportForgeCommand(dependentYard(), { id: 'yard.map', version: '1.0.0', teams: { [DEPENDENCY.id]: DEPENDENCY_TEAM } });
    expect(dep.ref.id).toBe('yard.map');
  });

  it('refuses as the export refuses: REFUSED, its message naming each code', async () => {
    await expect(exportForgeCommand(discYard(), { id: 'yard.map', version: '1.0.0', team: 'Yard_Builder', forStore: true }))
      .rejects.toMatchObject({ code: 'REFUSED', message: expect.stringContaining('forge.export.LICENCE_MISSING') });
    await expect(exportForgeCommand(discYard(), { id: 'yard.map', version: '1.0.0', forStore: true, license: 'MIT' }))
      .rejects.toMatchObject({ code: 'REFUSED', message: expect.stringContaining('forge.export.TEAM_MISSING') });
    await expect(exportForgeCommand(dependentYard(), { id: 'yard.map', version: '1.0.0' }))
      .rejects.toMatchObject({ code: 'REFUSED', message: expect.stringContaining('store.DEPENDENCY_TEAM_UNKNOWN') });
    const bad = discYard();
    bad.pieces.push({ asset: 'not an asset', m: bad.pieces[0]!.m.slice() });
    await expect(exportForgeCommand(bad, { id: 'yard.map', version: '1.0.0' }))
      .rejects.toMatchObject({ code: 'REFUSED', message: expect.stringContaining('forge.export.NOT_SAVEABLE') });
  });

  it('refuses arguments it does not take: INVALID_ARGUMENT, before any export', async () => {
    for (const args of [
      {}, { id: 'yard.map' }, { id: 7, version: '1.0.0' }, { id: 'yard.map', version: '1.0.0', colour: 'red' },
      { id: 'yard.map', version: '1.0.0', authors: 'Me' }, { id: 'yard.map', version: '1.0.0', authors: [1] },
      { id: 'yard.map', version: '1.0.0', teams: { 'fuse.crates': 3 } }, { id: 'yard.map', version: '1.0.0', forStore: 'yes' },
    ]) {
      await expect(exportForgeCommand(discYard(), args as Record<string, unknown>), JSON.stringify(args)).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    }
  });
});
