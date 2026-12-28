import { mapDisplayName } from '@s2u/archive/mapNames';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { availableMissionRows, playListNumbers, type ArmoryLoadoutProfile } from '@s2u/ui';
import type { ArmoryData } from '../../../src/armoryData';
import { uiOf } from '../../../src/armoryState';
import { fetchCreateGameOffer } from '../../../src/createGameHost';
import { fetchGameLobbyService } from '../../../src/gameLobbyHost';
import type { DiscAssets } from '../../../src/modern/discAssets';
import type { LauncherSnapshot, LauncherState } from '../../../src/modern/launcherState';
import { LOADOUT_LOCK_WORDS, LOADOUT_ROUND_WORDS, liveLoadouts, pressTarget, type LiveLoadouts } from '../../../src/console/adapters/loadouts';
import { armoryContextOf, chooseItem, columnsOf, LOADOUT_MISSIONS, missionRowsOf, openEditor, recordOf, slotChoices } from '../../../src/console/loadoutModel';
import type { LoadoutEditorView, LoadoutListView } from '../../../src/console/state';
// The server's own rule on a stored record (SVC-24; its tests `packages/central/test/loadouts.test.ts`): a pure function.
import { checkLoadout } from '../../../../central/src/loadoutHttp';
import { missionData, valves } from '../loadout/fixture';
import { BASE, flush, json, launcherWith, mapsCalls, release, served, server, session, TABLE, type Launcher, type Session } from '../loadout/rig';

/**
 * CX-LOADOUTS (the console launcher plan; OT.R60 (c)): the console's Armory loadouts, DOM-free (`src/console/adapters/
 * loadouts.ts`), ported rule for rule from the retired modern Loadouts section (`src/modern/loadout/index.ts`, MU-13f,
 * MU2-4, MU2-8, MU2-10, MU2-12, MU-F2a): the account's records read on demand -- a list opened, signed in and the disc in,
 * never at the making (OT.R14); CREATE GAME's rows over the server's offer (NB-7, OT.R50, OT.R58), never waited on, read
 * once per session; a record for a map the server does not offer kept and shown, never sent; the mission's world through
 * the disc's facade; the ARMORY's rules through `src/console/loadoutModel.ts`; the save through the original page's
 * transport, its refusals in words; the round's lock. The cases are the section's own (named against each in the
 * retirement's commit), held here on the adapter's views.
 */
const ROOT = resolve(import.meta.dirname, '../../../src/console');
const readMission = vi.fn(async (mission: string): Promise<ArmoryData | null> => missionData(mission));
let made: LiveLoadouts[] = [];
let notify = vi.fn();
beforeEach(() => { readMission.mockClear(); readMission.mockImplementation(async (m: string) => missionData(m)); made = []; notify = vi.fn(); });
afterEach(() => { for (const a of made) a.dispose(); });

function make(s: Session, l: LauncherState, f: typeof fetch, o: { readMission?: ((m: string) => Promise<ArmoryData | null>) | null } = {}): LiveLoadouts {
  const a = liveLoadouts(notify, { session: s, launcher: l, base: BASE, fetchFn: f, ...(o.readMission === null ? {} : { readMission: o.readMission ?? readMission }) });
  made.push(a);
  return a;
}
const okList = (a: LiveLoadouts): Extract<LoadoutListView, { kind: 'ok' }> => {
  const v = a.list();
  if (v.kind !== 'ok') throw new Error(`the list is ${v.kind}`);
  return v;
};
const missions = (a: LiveLoadouts): [string, string][] => okList(a).rows.filter((r) => r.state !== 'unoffered').map((r) => [r.mission, r.name]);
const okEditor = (a: LiveLoadouts): Extract<LoadoutEditorView, { kind: 'ok' }> => {
  const v = a.editor();
  if (v.kind !== 'ok') throw new Error(`the editor is ${v.kind}${'words' in v ? `: ${v.words}` : ''}`);
  return v;
};
/** The editor's row `r` (0 the type, 1-5 the slots): the value it holds. */
const held = (a: LiveLoadouts, r: number): string => { const x = okEditor(a).rows[r]!; return x.values[x.at]!; };
const puts = (calls: { init: RequestInit }[]): { mission: string; side: string; profile: ArmoryLoadoutProfile }[] =>
  calls.filter((c) => c.init.method === 'PUT').map((c) => JSON.parse(String(c.init.body)));
/** A list open on `side`, its records read, and the editor open on `mission`, its world read. */
async function editing(a: LiveLoadouts, mission: string, side: 'seal' | 'terrorist' = 'seal'): Promise<void> {
  a.open(side);
  await flush();
  a.edit(mission);
  await flush();
}

describe('the reads: on demand, signed in and the disc in only (OT.R14)', () => {
  it('nothing is asked at the making, signed in with the disc in: the records and the offer are read once a list opens', async () => {
    const srv = server();
    const l = launcherWith();
    const a = make(session(), l, srv.fetchFn);
    await flush();
    expect(srv.calls).toEqual([]);
    expect(l.names).not.toHaveBeenCalled();
    expect(readMission).not.toHaveBeenCalled();
    a.open('seal');
    await flush();
    expect(srv.calls.map((c) => [c.url, c.init.method ?? 'GET']).sort()).toEqual([[`${BASE}/lobby/loadout`, 'GET'], [`${BASE}/maps`, 'GET']]);
    expect(new Headers(srv.calls.find((c) => c.url.endsWith('/lobby/loadout'))!.init.headers).get('authorization')).toBe('Bearer tk');
    expect(readMission).not.toHaveBeenCalled();                       // the world is read when an editor opens
    a.edit('MP2');
    await flush();
    expect(readMission).toHaveBeenCalledWith('MP2');
  });

  it('signed out: the list locked for sign-in, in its words; nothing asked of the server or the disc', async () => {
    const srv = server();
    const l = launcherWith();
    const a = make(session('signed-out'), l, srv.fetchFn);
    a.open('seal');
    await flush();
    expect(a.list()).toEqual({ kind: 'locked', lock: 'sign-in', ...LOADOUT_LOCK_WORDS['sign-in'] });
    expect(LOADOUT_LOCK_WORDS['sign-in'].title).toMatch(/sign in/i);
    expect(a.editor().kind).toBe('locked');
    expect(srv.calls).toEqual([]);
    expect(l.names).not.toHaveBeenCalled();
    expect(readMission).not.toHaveBeenCalled();
  });

  it('without the disc: locked for the disc, reads nothing; the disc in, the open list reads', async () => {
    const srv = server();
    const l = launcherWith('empty');
    const a = make(session(), l, srv.fetchFn);
    a.open('seal');
    await flush();
    expect(a.list()).toEqual({ kind: 'locked', lock: 'disc', ...LOADOUT_LOCK_WORDS.disc });
    expect(LOADOUT_LOCK_WORDS.disc.line).toMatch(/insert the disc/i);
    expect(srv.calls).toEqual([]);
    l.set('ready');
    await flush();
    expect(a.list().kind).toBe('ok');
    expect(mapsCalls(srv.calls)).toHaveLength(1);
    expect(notify).toHaveBeenCalled();
  });

  it('signed out with the disc in, then signed in while the list is open: one /maps then, none before', async () => {
    const srv = server({ maps: served('MP2') });
    const s = session('signed-out'), l = launcherWith('empty');
    const a = make(s, l, srv.fetchFn);
    a.open('seal');
    await flush();
    l.set('ready');
    await flush();
    expect(srv.calls).toEqual([]);
    s.set('signed-in');
    await flush();
    expect(mapsCalls(srv.calls)).toHaveLength(1);
  });

  it('a list left: a new session asks nothing until a list opens again', async () => {
    const srv = server();
    const s = session();
    const a = make(s, launcherWith(), srv.fetchFn);
    a.open('seal');
    await flush();
    a.sync(false);
    s.set('signed-out'); await flush(); s.set('signed-in'); await flush();
    expect(mapsCalls(srv.calls)).toHaveLength(1);
    a.open('terrorist');
    await flush();
    expect(mapsCalls(srv.calls)).toHaveLength(2);
  });
});

describe('the missions: CREATE GAME\'s rows over the server\'s offer (NB-7, OT.R50, OT.R58)', () => {
  it('served: the rows CREATE GAME lists over the offer, missionlist.rdr\'s order and names, read by fetchCreateGameOffer\'s own request', async () => {
    const srv = server({ maps: served('MP2', 'MP6', 'MP10', 'MP82', 'MP72', 'MP99') });
    const a = make(session(), launcherWith(), srv.fetchFn);
    a.open('seal');
    await flush();
    expect(missions(a)).toEqual([['MP72', 'Crossroads'], ['MP2', 'Frostfire'], ['MP6', 'Desert Glory']]);   // DF-14: MP6 offered
    const offer = [2, 6, 72];
    expect(missions(a).map(([m]) => m)).toEqual(playListNumbers({ type: 'array', value: availableMissionRows(TABLE, { respawn: false, offered: (n) => offer.includes(n) }) }).map((n) => `MP${n}`));
    const asked = mapsCalls(srv.calls);
    expect(asked).toHaveLength(1);
    const want: RequestInit[] = [];
    await fetchCreateGameOffer(BASE, (async (_u: RequestInfo | URL, i: RequestInit = {}) => { want.push(i); return new Response('{}'); }) as typeof fetch);
    const { signal: s1, ...mine } = asked[0]!.init;
    const { signal: s2, ...theirs } = want[0]!;
    expect(mine).toEqual(theirs);
    expect([s1 instanceof AbortSignal, s2 instanceof AbortSignal]).toEqual([true, true]);
  });

  it('a server before the served rule (an answer without `offer`): the compiled list over the table in CREATE GAME\'s order -- VIGILANCE, THE MIXER, FOXHUNT, FISH HOOK, CROSSROADS, FROSTFIRE, DESERT GLORY, NIGHT STALKER (R41: THE MIXER, FOXHUNT)', async () => {
    const a = make(session(), launcherWith(), server({ maps: release('MP2', 'MP10', 'MP82') }).fetchFn);
    a.open('seal');
    await flush();
    expect(missions(a)).toEqual([
      ['MP51', 'Vigilance'], ['MP52', 'The Mixer'], ['MP53', 'Foxhunt'], ['MP71', 'Fish Hook'], ['MP72', 'Crossroads'], ['MP2', 'Frostfire'],
      ['MP6', 'Desert Glory'], ['MP7', 'Night Stalker'],
    ]);
    expect(okList(a).rows.map((r) => r.state)).toEqual(['default', 'default', 'default', 'default', 'default', 'default', 'default', 'default']);
  });

  it('a /maps that fails -- 500, 404, no answer, not JSON, another offer, a bad stem: the compiled four', async () => {
    for (const maps of [
      () => new Response('{}', { status: 500 }), () => new Response('', { status: 404 }), () => Promise.reject(new TypeError('offline')),
      () => new Response('<html>', { status: 200 }), json({ maps: ['MP2'], offer: 'every' }), json({ maps: ['../RUN'], offer: 'served' }),
    ]) {
      const a = make(session(), launcherWith(), server({ maps }).fetchFn);
      a.open('seal');
      await flush();
      expect(missions(a).map(([m]) => m)).toEqual(['MP51', 'MP52', 'MP53', 'MP71', 'MP72', 'MP2', 'MP6', 'MP7']);
      a.edit('MP51');
      await flush();
      expect(a.editor().kind).toBe('ok');
    }
  });

  it('re-read when the server changes (a new session) and followed; a disc change alone asks nothing again', async () => {
    const srv = server({ maps: served('MP2', 'MP10', 'MP7') });
    const s = session(), l = launcherWith();
    const a = make(s, l, srv.fetchFn);
    a.open('seal');
    await flush();
    expect(missions(a).map(([m]) => m)).toEqual(['MP2', 'MP7']);
    l.set('empty'); l.set('ready');
    await flush();
    expect(mapsCalls(srv.calls)).toHaveLength(1);
    expect(missions(a).map(([m]) => m)).toEqual(['MP2', 'MP7']);
    srv.set({ maps: release('MP2') });
    s.set('signed-out'); await flush();
    s.set('signed-in'); await flush();
    expect(mapsCalls(srv.calls)).toHaveLength(2);
    expect(missions(a).map(([m]) => m)).toEqual(['MP51', 'MP52', 'MP53', 'MP71', 'MP72', 'MP2', 'MP6', 'MP7']);
  });

  it('the editor\'s mission is kept where the new list holds it; where it does not, the editor is gone', async () => {
    const srv = server({ maps: served('MP2', 'MP7', 'MP51') });
    const s = session();
    const a = make(s, launcherWith(), srv.fetchFn);
    await editing(a, 'MP2');
    srv.set({ maps: served('MP7', 'MP2') });
    s.set('signed-out'); await flush(); s.set('signed-in'); await flush();
    expect(okEditor(a).mission).toBe('MP2');
    srv.set({ maps: served('MP7', 'MP10') });
    s.set('signed-out'); await flush(); s.set('signed-in'); await flush();
    expect(a.editor()).toEqual({ kind: 'gone' });
  });

  it('the offer is never waited on: a /maps held open lists the four and the records; its late answer relists', async () => {
    let answer!: (r: Response) => void;
    const srv = server({ maps: () => new Promise<Response>((r) => { answer = r; }), records: [{ mission: 'MP51', seal: { charSet: 3, items: [1, 75, 36, 37, 35], valid: true }, terrorist: null }] });
    const a = make(session(), launcherWith(), srv.fetchFn);
    a.open('seal');
    await flush();
    expect(okList(a).rows.map((r) => [r.mission, r.state])).toEqual([['MP51', 'saved'], ['MP52', 'default'], ['MP53', 'default'], ['MP71', 'default'], ['MP72', 'default'], ['MP2', 'default'], ['MP6', 'default'], ['MP7', 'default']]);
    a.edit('MP51');
    await flush();
    expect(okEditor(a).held).toMatch(/stored on the server: type 3/i);
    answer(await served('MP7', 'MP82', 'MP72')());
    await flush();
    expect(missions(a)).toEqual([['MP72', 'Crossroads'], ['MP7', 'Night Stalker']]);
    expect(mapsCalls(srv.calls)).toHaveLength(1);
  });

  it('an offer still out when the session ends is not drawn into the next session', async () => {
    const out: ((r: Response) => void)[] = [];
    const srv = server({ maps: () => new Promise<Response>((r) => { out.push(r); }) });
    const s = session();
    const a = make(s, launcherWith(), srv.fetchFn);
    a.open('seal');
    await flush();
    s.set('signed-out'); await flush();
    srv.set({ maps: release('MP2') });
    s.set('signed-in'); await flush();
    out[0]!(await served('MP82')());
    await flush();
    expect(missions(a).map(([m]) => m)).toEqual(['MP51', 'MP52', 'MP53', 'MP71', 'MP72', 'MP2', 'MP6', 'MP7']);
  });

  it('served with no map: says the server offers none, and no mission opens', async () => {
    const a = make(session(), launcherWith(), server({ maps: served() }).fetchFn);
    a.open('seal');
    await flush();
    expect(okList(a).rows).toEqual([]);
    expect(okList(a).empty).toMatch(/offers no map/i);
    a.edit('MP2');
    await flush();
    expect(a.editor()).toEqual({ kind: 'gone' });
    expect(readMission).not.toHaveBeenCalled();
  });

  it('a reader with no mission table (or one that will not read): the offer\'s maps by stem, as LOADOUT_MISSIONS lists the four', async () => {
    const a = make(session(), launcherWith('ready', { missions: null }), server().fetchFn);
    a.open('seal');
    await flush();
    expect(missions(a)).toEqual(LOADOUT_MISSIONS.map((m) => [m, mapDisplayName(m)]));   // MN-1 F1: named, never the stem
    const b = make(session(), launcherWith('ready', { missions: () => Promise.reject(new Error('no READERC')) }), server({ maps: served('MP72', 'MP82', 'MP10', 'MP2') }).fetchFn);
    b.open('seal');
    await flush();
    expect(missions(b)).toEqual([['MP2', 'Frostfire'], ['MP72', 'Crossroads']]);
    expect(missionRowsOf(null, null).map((r) => r.mission)).toEqual([...LOADOUT_MISSIONS]);
  });

  it('every record sent passes the server\'s own rule under the offer it followed (checkLoadout, SVC-24)', async () => {
    const srv = server({ maps: served('MP2', 'MP82', 'MP72') });
    const a = make(session(), launcherWith(), srv.fetchFn);
    for (const side of ['seal', 'terrorist'] as const) {
      await editing(a, 'MP72', side);
      await a.save();
      a.close();
    }
    const sent = puts(srv.calls);
    expect(sent.map((p) => [p.mission, p.side])).toEqual([['MP72', 'seal'], ['MP72', 'terrorist']]);
    for (const p of sent) expect(checkLoadout(p, [], () => ['MP2', 'MP82', 'MP72']), JSON.stringify(p)).not.toBeNull();
    expect(checkLoadout({ ...sent[0]!, mission: 'MP82' }, [], () => ['MP2', 'MP82', 'MP72'])).toBeNull();
  });
});

describe('a record for a map the server does not offer: kept, shown as such, never dropped or sent', () => {
  const kept: ArmoryLoadoutProfile = { charSet: 2, items: [1, 75, 36, 37, 35], valid: true };
  it('release: MP82\'s record is listed "not offered" by its name, never opened; a save of an offered mission keeps it and never names it', async () => {
    const srv = server({ maps: release('MP2'), records: [{ mission: 'MP82', seal: kept, terrorist: null }, { mission: 'MP2', seal: null, terrorist: null }] });
    const a = make(session(), launcherWith(), srv.fetchFn);
    a.open('seal');
    await flush();
    expect(missions(a).map(([m]) => m)).not.toContain('MP82');
    expect(okList(a).rows.filter((r) => r.state === 'unoffered')).toEqual([{ mission: 'MP82', name: 'Guidance', state: 'unoffered' }]);
    a.edit('MP82');
    await flush();
    expect(a.editor()).toEqual({ kind: 'gone' });
    a.edit('MP51');
    await flush();
    await a.save();
    expect(puts(srv.calls).map((p) => p.mission)).toEqual(['MP51']);
    expect(okList(a).rows.filter((r) => r.state === 'unoffered').map((r) => r.mission)).toEqual(['MP82']);
    expect(srv.calls.every((c) => !String(c.init.body ?? '').includes('MP82'))).toBe(true);
  });

  it('served (OT.R58): a record for a map the server plays but outside the offer (MP10) is not offered, never dropped or sent', async () => {
    const srv = server({ maps: served('MP2', 'MP10', 'MP72'), records: [{ mission: 'MP10', seal: kept, terrorist: null }, { mission: 'MP2', seal: null, terrorist: null }] });
    const a = make(session(), launcherWith(), srv.fetchFn);
    await editing(a, 'MP72');
    expect(missions(a)).toEqual([['MP72', 'Crossroads'], ['MP2', 'Frostfire']]);
    expect(okList(a).rows.filter((r) => r.state === 'unoffered')).toEqual([{ mission: 'MP10', name: 'Blood Lake', state: 'unoffered' }]);
    await a.save();
    expect(puts(srv.calls).map((p) => p.mission)).toEqual(['MP72']);
    expect(srv.calls.every((c) => !String(c.init.body ?? '').includes('"MP10"'))).toBe(true);
  });

  it('a side lists the records valid for it: MP82\'s SEAL record is not on the Terrorist list', async () => {
    const srv = server({ maps: release('MP2'), records: [{ mission: 'MP82', seal: kept, terrorist: null }] });
    const a = make(session(), launcherWith(), srv.fetchFn);
    a.open('terrorist');
    await flush();
    expect(okList(a).rows.filter((r) => r.state === 'unoffered')).toEqual([]);
  });
});

describe('the editor: the ARMORY\'s rules, through the model', () => {
  it('opens on the type\'s own kit with nothing stored: the type roller first, then the five slots, each the ARMORY\'s items by the disc\'s names', async () => {
    const a = make(session(), launcherWith(), server().fetchFn);
    await editing(a, 'MP2');
    const e = okEditor(a);
    expect(e.rows.map((r) => r.label)).toEqual(['Character type', 'Primary', 'Secondary', 'Equipment 1', 'Equipment 2', 'Equipment 3']);
    expect(e.head).toBe('MP2 · FROSTFIRE · SEALs');
    expect(e.name).toBe('Frostfire');
    expect(e.held).toMatch(/nothing stored for this mission and side/i);
    expect(e.rows[0]!.values).toEqual(['Type 1', 'Type 2', 'Type 3', 'Type 4']);
    expect(e.rows[0]!.at).toBe(0);
    const ctx = armoryContextOf(missionData('MP2'), 'seal')!;
    const s = openEditor(ctx, null);
    const NAMES = new Map([[1, 'M16A2'], [3, '<b>HK5</b>'], [18, 'M4A1'], [75, 'MK23'], [36, 'FRAG'], [37, 'HE'], [35, '2X AMMO'], [49, 'SMOKE']]);
    for (let r = 1; r <= 5; r++) {
      const c = slotChoices(ctx, s.kits[0]!, r);
      expect(e.rows[r]!.values, `row ${r}`).toEqual(c.options.map((ui) => NAMES.get(ui) ?? `#${ui}`));
      expect(e.rows[r]!.at, `row ${r}`).toBe(c.options.indexOf(c.current));
    }
    expect(e.rows[1]!.values).toContain('<b>HK5</b>');              // a string, drawn as text by the screen
    expect(held(a, 1)).toBe('M4A1');
    expect(e.dirty).toBe(false);
    expect(e.busy).toBe(false);
  });

  it('opens on the stored record of the mission and side', async () => {
    const a = make(session(), launcherWith(), server({ records: [{ mission: 'MP2', seal: { charSet: 3, items: [1, 75, 36, 37, 35], valid: true }, terrorist: null }] }).fetchFn);
    await editing(a, 'MP2');
    expect(held(a, 0)).toBe('Type 3');
    expect(held(a, 1)).toBe('M16A2');
    expect(okEditor(a).held).toMatch(/stored on the server: type 3/i);
    expect(okList(a).rows.find((r) => r.mission === 'MP2')!.state).toBe('saved');
  });

  it('a step on a slot is the model\'s choice of the next listed item: the kit and the record the ARMORY leaves; back again, nothing unsaved', async () => {
    const srv = server();
    const a = make(session(), launcherWith(), srv.fetchFn);
    await editing(a, 'MP2');
    const ctx = armoryContextOf(missionData('MP2'), 'seal')!;
    const s = openEditor(ctx, null);
    const c = slotChoices(ctx, s.kits[0]!, 1);
    const i = c.options.indexOf(c.current);
    const d = i < c.options.length - 1 ? 1 : -1;
    const before = okEditor(a).rows[1]!.values;
    expect(okEditor(a).rows[1]!.at).toBe(i);
    a.step(1, d);
    expect(held(a, 1)).toBe(before[i + d]);
    expect(okEditor(a).dirty).toBe(true);
    await a.save();
    expect(puts(srv.calls)[0]!.profile).toEqual(recordOf(ctx, chooseItem(ctx, s, 1, c.options[i + d]!)));
    expect(okEditor(a).dirty).toBe(false);
    a.step(1, d === 1 ? -1 : 1);
    expect(okEditor(a).dirty).toBe(true);
  });

  it('the type: a step goes to the next type the map opens; the fourth, closed on this map, is shown and never stopped on', async () => {
    const shut = new Map([...valves, ['InWhichAOP', 1]]);
    const a = make(session(), launcherWith(), server().fetchFn, { readMission: async (m) => missionData(m, shut) });
    await editing(a, 'MP2');
    const ctx = armoryContextOf(missionData('MP2', shut), 'seal')!;
    expect(okEditor(a).rows[0]!.values).toEqual(columnsOf(ctx).map((c) => (c.open ? `Type ${c.column + 1}` : `Type ${c.column + 1} · locked on this map`)));
    expect(okEditor(a).rows[0]!.open).toEqual([true, true, true, false]);
    a.step(0, 1); a.step(0, 1);
    expect(held(a, 0)).toBe('Type 3');
    a.step(0, 1);
    expect(held(a, 0)).toBe('Type 3');
    a.step(0, -1);
    expect(held(a, 0)).toBe('Type 2');
  });

  it('a skipped row (the slot a cost-2 item fills) and a locked slot (the side\'s C4 lock bit) are fixed, each said; a step moves neither', async () => {
    const a = make(session(), launcherWith(), server().fetchFn);
    await editing(a, 'MP2');
    // The LAW (cost 2) on row 3: one Left from the frag, round the row's scroll order, as the ARMORY's own press.
    const law = '#' + uiOf(145);
    expect(okEditor(a).rows[3]!.values).toContain(law);
    a.step(3, -1);
    expect(held(a, 3)).toBe(law);
    expect(okEditor(a).rows[4]!.fixed).toMatch(/taken by the item before it/i);
    const before = held(a, 4);
    a.step(4, 1);
    expect(held(a, 4)).toBe(before);
    const c4 = (m: string): ArmoryData => {
      const d = missionData(m);
      const characters = (d.roster as unknown as { characters: { side: string; index: number; loadout: number[] }[] }).characters
        .map((c) => (c.side === 'seal' && c.index === 0 ? { ...c, loadout: [54, 15, 121, 126, 151] } : c));
      return { ...d, roster: { ...d.roster!, characters } as unknown as ArmoryData['roster'] };
    };
    const b = make(session(), launcherWith(), server().fetchFn, { readMission: async (m) => c4(m) });
    await editing(b, 'MP2');
    expect(okEditor(b).rows[5]!.fixed).toMatch(/locked/i);
    expect(okEditor(b).rows[1]!.fixed).toBeNull();
    // Right on row 3 walks the row as the screen's Right does; the C4 it comes to (the lock bit set) holds the slot.
    const c = make(session(), launcherWith(), server().fetchFn);
    await editing(c, 'MP2');
    for (let n = 0; n < 3; n++) c.step(3, 1);
    expect(okEditor(c).rows[3]!.values).toEqual(['#' + uiOf(151)]);
    expect(okEditor(c).rows[3]!.fixed).toMatch(/locked/i);
  });

  it('a slot\'s Left / Right are the ARMORY row\'s own presses: the item one press shows, round the scroll order', async () => {
    const a = make(session(), launcherWith(), server().fetchFn);
    await editing(a, 'MP2');
    const ctx = armoryContextOf(missionData('MP2'), 'seal')!;
    for (const [d, way] of [[1, 'right'], [-1, 'left']] as const) {
      const s = openEditor(ctx, null);
      const c = slotChoices(ctx, s.kits[0]!, 3);
      const one = [...c.reach].find(([, r]) => r.presses.length === 1 && r.presses[0] === way)![0];
      a.close();
      a.edit('MP2');
      a.step(3, d);
      expect(held(a, 3), way).toBe(new Map([[36, 'FRAG'], [37, 'HE'], [35, '2X AMMO'], [49, 'SMOKE']]).get(one) ?? `#${one}`);
    }
  });

  it('the disc-gated names: a name the disc does not give is its number', async () => {
    const l = launcherWith();
    l.names.mockImplementation(async () => new Map());
    const a = make(session(), l, server().fetchFn);
    await editing(a, 'MP2');
    expect(okEditor(a).rows[1]!.values.every((v) => /^#\d+$/.test(v))).toBe(true);
  });

  it('a mission the disc will not give: said, nothing editable; the editor reads "Reading" until the world is in', async () => {
    let give!: (d: ArmoryData | null) => void;
    const a = make(session(), launcherWith(), server().fetchFn, { readMission: () => new Promise((r) => { give = r; }) });
    await editing(a, 'MP2');
    expect(a.editor()).toEqual({ kind: 'loading' });
    give(null);
    await flush();
    const v = a.editor();
    expect(v.kind).toBe('failed');
    expect(v.kind === 'failed' && v.words).toMatch(/The ARMORY of MP2 could not be read from the disc/);
    a.step(1, 1);
    expect(await a.save()).toBeNull();
  });
});

describe('the save, through the original page\'s transport, and the refusals said', () => {
  it('saves by the original page\'s PUT, byte for byte what fetchGameLobbyService sends; the stored record then shown', async () => {
    const srv = server();
    const a = make(session(), launcherWith(), srv.fetchFn);
    await editing(a, 'MP2');
    while (held(a, 1) !== 'M16A2') a.step(1, -1);
    const out = await a.save();
    expect(out).toEqual({ ok: true, words: 'Saved: Frostfire · SEALs' });
    const put = srv.calls.find((c) => c.init.method === 'PUT')!;
    const ctx = armoryContextOf(missionData('MP2'), 'seal')!;
    const record = recordOf(ctx, chooseItem(ctx, openEditor(ctx, null), 1, 1));
    const want: { url: string; init: RequestInit }[] = [];
    await fetchGameLobbyService(BASE, (async (u: RequestInfo | URL, i: RequestInit = {}) => { want.push({ url: String(u), init: i }); return new Response('{"status":0}'); }) as typeof fetch)
      .saveLoadout!('MP2', 'seal', record, 'tk');
    expect(put.url).toBe(want[0]!.url);
    expect(put.init).toEqual(want[0]!.init);
    expect(JSON.parse(String(put.init.body))).toEqual({ mission: 'MP2', side: 'seal', profile: { charSet: 1, items: [1, 75, 36, 37, 35], valid: true } });
    expect(okEditor(a).held).toMatch(/stored on the server: type 1/i);
    expect(okList(a).rows.find((r) => r.mission === 'MP2')!.state).toBe('saved');
  });

  it('the terrorists\' record is saved under their side', async () => {
    const srv = server();
    const a = make(session(), launcherWith(), srv.fetchFn);
    await editing(a, 'MP72', 'terrorist');
    expect(okEditor(a).head).toMatch(/Terrorists$/);
    await a.save();
    const body = puts(srv.calls)[0]!;
    expect([body.mission, body.side, body.profile.charSet]).toEqual(['MP72', 'terrorist', 5]);
  });

  it('a save out: busy, the rollers held and no second save; then the outcome', async () => {
    let answer!: (r: Response) => void;
    const srv = server({ put: () => new Promise<Response>((r) => { answer = r; }) });
    const a = make(session(), launcherWith(), srv.fetchFn);
    await editing(a, 'MP2');
    const out = a.save();
    expect(okEditor(a).busy).toBe(true);
    const before = held(a, 1);
    a.step(1, 1);
    expect(held(a, 1)).toBe(before);
    expect(a.save()).toBeNull();
    expect(a.defaults()).toBeNull();
    answer(new Response(JSON.stringify({ status: 0 })));
    expect(await out).toEqual({ ok: true, words: 'Saved: Frostfire · SEALs' });
    expect(okEditor(a).busy).toBe(false);
    expect(puts(srv.calls)).toHaveLength(1);
  });

  it('Defaults: the stored record\'s valid byte cleared (mode 7) and sent; with nothing stored, the type\'s own kit and nothing sent', async () => {
    const stored = { charSet: 1, items: [1, 75, 36, 37, 35], valid: true };
    const srv = server({ records: [{ mission: 'MP2', seal: stored, terrorist: null }] });
    const a = make(session(), launcherWith(), srv.fetchFn);
    await editing(a, 'MP2');
    expect(held(a, 1)).toBe('M16A2');
    expect(await a.defaults()).toEqual({ ok: true, words: 'Defaults: the stored loadout for Frostfire · SEALs is cleared' });
    expect(held(a, 1)).toBe('M4A1');
    expect(puts(srv.calls)).toEqual([{ mission: 'MP2', side: 'seal', profile: { ...stored, valid: false } }]);
    expect(okEditor(a).dirty).toBe(false);
    const srv2 = server();
    const b = make(session(), launcherWith(), srv2.fetchFn);
    await editing(b, 'MP2');
    b.step(1, -1);
    expect(await b.defaults()).toEqual({ ok: true, words: 'Defaults: the type\'s own kit' });
    expect(held(b, 1)).toBe('M4A1');
    expect(puts(srv2.calls)).toEqual([]);
  });

  it('the save refused: one wording per status, no number; no answer is Offline; nothing kept', async () => {
    const cases: [number | (() => Promise<Response>), RegExp][] = [
      [400, /refused this loadout/i], [409, /full/i], [413, /too large/i], [403, /^The server refused this request$/], [415, /refused/i],
      [429, /too many saves/i], [503, /busy/i], [500, /^Server unavailable\./], [() => Promise.reject(new TypeError('Failed to fetch')), /^Offline\./],
    ];
    for (const [put, words] of cases) {
      const s = session();
      const a = make(s, launcherWith(), server({ put }).fetchFn);
      await editing(a, 'MP2');
      const out = await a.save();
      expect(out?.ok, String(put)).toBe(false);
      expect(out?.words, String(put)).toMatch(words);
      expect(out?.words, String(put)).not.toMatch(/\(\d{3}\)|\b[45]\d\d\b/);
      expect(okEditor(a).held, String(put)).toMatch(/nothing stored/i);
      expect(s.signOut, String(put)).not.toHaveBeenCalled();
    }
  });

  it('a 401 on the save ends the session, in words', async () => {
    const s = session();
    const a = make(s, launcherWith(), server({ put: 401 }).fetchFn);
    await editing(a, 'MP2');
    expect(await a.save()).toEqual({ ok: false, words: 'Your session ended. Sign in again' });
    expect(s.signOut).toHaveBeenCalledTimes(1);
    expect(a.list().kind).toBe('locked');
  });

  it('the records\' read refused: one wording per cause, no status number, and Try again reads again (the offer too)', async () => {
    const cases: [() => Response | Promise<Response>, string][] = [
      [() => new Response('{}', { status: 500 }), 'Server unavailable.'], [() => new Response('{}', { status: 503 }), 'Server unavailable.'],
      [() => Promise.reject(new TypeError('Failed to fetch')), 'Offline.'], [json({ loadouts: 'no' }), 'Server unavailable.'],
      [() => new Response('{}', { status: 403 }), 'The server refused this request'],
    ];
    for (const [get, words] of cases) {
      const srv = server({ get });
      const a = make(session(), launcherWith(), srv.fetchFn);
      a.open('seal');
      await flush();
      expect(a.list()).toEqual({ kind: 'failed', words });
      srv.set({ get: json({ loadouts: [] }) });
      a.retry();
      await flush();
      expect(a.list().kind).toBe('ok');
      expect(mapsCalls(srv.calls)).toHaveLength(2);
    }
  });

  it('the records being read: the list and the editor say so', async () => {
    let answer!: (r: Response) => void;
    const a = make(session(), launcherWith(), server({ get: () => new Promise<Response>((r) => { answer = r; }) }).fetchFn);
    a.open('seal');
    await flush();
    expect(a.list()).toEqual({ kind: 'loading' });
    answer(new Response(JSON.stringify({ loadouts: [] })));
    await flush();
    expect(a.list().kind).toBe('ok');
  });

  it('session lost on the read (401): the session ends through its own signOut, and the list locks for sign-in', async () => {
    const s = session();
    const a = make(s, launcherWith(), server({ get: () => new Response('{}', { status: 401 }) }).fetchFn);
    a.open('seal');
    await flush();
    expect(s.signOut).toHaveBeenCalledTimes(1);
    expect(a.list()).toMatchObject({ kind: 'locked', lock: 'sign-in' });
  });

  it('signing out locks it again; dispose lets go', async () => {
    const s = session();
    const a = make(s, launcherWith(), server().fetchFn);
    await editing(a, 'MP2');
    s.set('signed-out');
    await flush();
    expect(a.editor()).toMatchObject({ kind: 'locked', lock: 'sign-in' });
    a.dispose();
    notify.mockClear();
    s.set('signed-in');
    await flush();
    expect(notify).not.toHaveBeenCalled();
  });
});

describe('the round under the overlay (MU2-10, MU2-12): locked, the reads in flight dropped, its end asks again', () => {
  it('a round runs: locked in the round\'s words; nothing read off the disc, nothing asked of the server', async () => {
    const srv = server();
    const l = launcherWith();
    const a = make(session(), l, srv.fetchFn);
    a.follow(() => true);
    a.open('seal');
    a.sync(true);
    await flush();
    expect(a.list()).toEqual({ kind: 'locked', lock: 'round', ...LOADOUT_LOCK_WORDS.round });
    expect(LOADOUT_LOCK_WORDS.round.line).toBe(LOADOUT_ROUND_WORDS);
    expect(LOADOUT_ROUND_WORDS).toBe('Editing a loadout needs the round to end: the ARMORY is read from the disc.');   // H218, the owner's word
    a.edit('MP2');
    await flush();
    expect(srv.calls).toEqual([]);
    expect(l.names).not.toHaveBeenCalled();
    expect(readMission).not.toHaveBeenCalled();
  });

  it('a round begins while the world is read: the read is dropped as it settles; at its end the mission is asked again and drawn', async () => {
    let running = false;
    const give: ((d: ArmoryData | null) => void)[] = [];
    const rm = vi.fn((): Promise<ArmoryData | null> => new Promise((r) => { give.push(r); }));
    const a = make(session(), launcherWith(), server().fetchFn, { readMission: rm });
    a.follow(() => running);
    a.sync(true);
    await editing(a, 'MP2');
    expect(rm).toHaveBeenCalledTimes(1);
    running = true;
    a.sync(true);
    expect(a.editor()).toMatchObject({ kind: 'locked', lock: 'round' });
    give[0]!(missionData('MP2'));
    await flush();
    a.edit('MP2');                                                    // asked again under the round: nothing read
    await flush();
    expect(rm).toHaveBeenCalledTimes(1);
    running = false;
    a.sync(true);
    await flush();
    expect(rm).toHaveBeenCalledTimes(2);
    expect(a.editor()).toEqual({ kind: 'loading' });                  // the dropped read never filled the editor
    give[1]!(missionData('MP2'));
    await flush();
    expect(okEditor(a).mission).toBe('MP2');
  });

  it('a round that ends before the records were read reads them, the list open', async () => {
    let running = true;
    const srv = server();
    const a = make(session(), launcherWith(), srv.fetchFn);
    a.follow(() => running);
    a.sync(true);
    a.open('seal');
    await flush();
    expect(srv.calls).toEqual([]);
    running = false;
    a.sync(true);
    await flush();
    expect(a.list().kind).toBe('ok');
  });
});

describe('a replaced disc image (MU-F2a, dot P2): the last inserted image\'s read stays authoritative', () => {
  interface Deferred { resolve(d: ArmoryData | null): void; reject(e: unknown): void }
  let reads: Deferred[];
  const rm = (): Promise<ArmoryData | null> => new Promise((resolve, reject) => { reads.push({ resolve, reject }); });
  const titled = (title: string): ArmoryData => { const d = missionData('MP2'); return { ...d, roster: { ...d.roster!, missionTitle: title } as ArmoryData['roster'] }; };
  /** A launcher whose disc stays in; `insert()` a replacement image. */
  function inserting(): LauncherState & { insert(): void } {
    const subs = new Set<(s: LauncherSnapshot) => void>();
    const assets: DiscAssets = { readValveDefaults: async () => [], readItemNames: async () => new Map([[1, 'M16A2']]) };
    return {
      disc: () => 'ready', isoInserted: () => true, filename: () => null, assets: () => assets,
      onChange: (cb) => { subs.add(cb); return () => subs.delete(cb); },
      insert() { for (const cb of [...subs]) cb({ disc: 'ready', isoInserted: true, filename: null }); },
    };
  }
  const head = (a: LiveLoadouts): string | null => { const v = a.editor(); return v.kind === 'ok' ? v.head : null; };
  beforeEach(() => { reads = []; });
  async function replaced(): Promise<{ a: LiveLoadouts; l: ReturnType<typeof inserting> }> {
    const l = inserting();
    const a = make(session(), l, server().fetchFn, { readMission: rm });
    await editing(a, 'MP2');
    expect(reads).toHaveLength(1);
    l.insert();
    await flush();
    expect(reads).toHaveLength(2);
    return { a, l };
  }

  it('old settles after new: the new image\'s data stays', async () => {
    const { a } = await replaced();
    reads[1]!.resolve(titled('NEW DISC')); await flush();
    expect(head(a)).toContain('NEW DISC');
    reads[0]!.resolve(titled('OLD DISC')); await flush();
    expect(head(a)).toContain('NEW DISC');
  });
  it('old settles before new: it is not published; the new image\'s data is', async () => {
    const { a } = await replaced();
    reads[0]!.resolve(titled('OLD DISC')); await flush();
    expect(a.editor()).toEqual({ kind: 'loading' });
    reads[1]!.resolve(titled('NEW DISC')); await flush();
    expect(head(a)).toContain('NEW DISC');
  });
  it('an old rejection after the new read: no null published over the new image\'s data', async () => {
    const { a } = await replaced();
    reads[1]!.resolve(titled('NEW DISC')); await flush();
    reads[0]!.reject(new Error('the old image is gone')); await flush();
    expect(head(a)).toContain('NEW DISC');
  });
  it('an old rejection before the new read: no null cached, so the new image is still read and shown', async () => {
    const { a } = await replaced();
    reads[0]!.reject(new Error('the old image is gone')); await flush();
    expect(a.editor().kind).toBe('loading');
    reads[1]!.resolve(titled('NEW DISC')); await flush();
    expect(head(a)).toContain('NEW DISC');
  });
  it('three images in a row: only the last inserted image\'s read is published, whatever the order', async () => {
    const { a, l } = await replaced();
    l.insert(); await flush();
    expect(reads).toHaveLength(3);
    reads[2]!.resolve(titled('THIRD'));
    reads[0]!.resolve(titled('FIRST'));
    reads[1]!.reject(new Error('second gone'));
    await flush();
    expect(head(a)).toContain('THIRD');
  });
});

describe('the mission\'s world through the disc\'s facade (MU2-8)', () => {
  it('no readMission given: the facade\'s readMissionArmory is asked for the mission opened', async () => {
    const launcher: Launcher = launcherWith();
    const armory = vi.fn(async (m: string): Promise<ArmoryData | null> => missionData(m));
    const withAssets = launcher as Launcher & { assets(): DiscAssets | null };
    const assets = withAssets.assets()!;
    vi.spyOn(withAssets, 'assets').mockReturnValue({ ...assets, readMissionArmory: armory });
    const a = make(session(), launcher, server().fetchFn, { readMission: null });
    await editing(a, 'MP51');
    expect(armory).toHaveBeenCalledWith('MP51');
    expect(a.editor().kind).toBe('ok');
  });
});

describe('the adapter\'s module: storage, keys and requests (MU.R2, OT.R29, MU.R6)', () => {
  const sources = ['adapters/loadouts.ts', 'loadoutModel.ts'].map((f) => [f, readFileSync(resolve(ROOT, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')] as const);
  it('no browser storage: the records are the account\'s, on the server (MU.R2; OT.R36)', () => {
    for (const [f, text] of sources) expect(text, f).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie|caches\.|pageStore|cardSave/);
  });
  it('no key listener and no DOM: the console\'s grammar drives it', () => {
    for (const [f, text] of sources) expect(text, f).not.toMatch(/keydown|keyup|keypress|KeyboardEvent|document\.|createElement|addEventListener/);
  });
  it('three routes, through the shared transports only; the disc through its facade, never the image itself', () => {
    const adapter = sources[0]![1];
    expect(adapter).toMatch(/fetchCreateGameOffer/);
    expect(adapter).toMatch(/fetchGameLobbyService/);
    expect(adapter).not.toMatch(/fetchFn\(`|fetch\(`|['"`]\/maps|\$\{base\}\/maps/);
    expect(adapter).not.toMatch(/openedDiscImage|armoryFromDisc|missionMapPath/);
    expect(sources[1]![1]).not.toMatch(/fetch\(/);
  });
});

/**
 * The batch review's F1: a slot of exactly two items -- Right and Left land on the same kit, so the model's search
 * (`slotChoices`, each kit kept once, its Right tried first) records it under Right only, and no all-Left run exists.
 * The roller's Left is then the row's own one press (`onePress`), taken when the model offers that item.
 */
describe('LOADOUT_ROLLER_PRESS_ADAPTATION: the press target, a two-item slot included (the batch review F1)', () => {
  const reach = (entries: [number, ('right' | 'left')[]][]) => new Map(entries.map(([ui, presses]) => [ui, { presses }]));
  it('the fewest presses of the asked direction alone, as before', () => {
    const r = reach([[5, ['right']], [7, ['right', 'right']], [9, ['left']]]);
    expect(pressTarget(r, 'right', () => null)).toBe(5);
    expect(pressTarget(r, 'left', () => null)).toBe(9);
  });
  it('two items: Left has no all-Left run, so the one press decides -- the other item', () => {
    const r = reach([[5, ['right']]]);                               // the one other item, recorded under Right only
    expect(pressTarget(r, 'left', () => 5)).toBe(5);
    expect(pressTarget(r, 'right', () => 5)).toBe(5);
  });
  it('the one press never offers an item the model does not list', () => {
    const r = reach([[5, ['right']]]);
    expect(pressTarget(r, 'left', () => 8)).toBeNull();            // 8: not in the row's options
    expect(pressTarget(r, 'left', () => null)).toBeNull();         // locked, or nothing else admitted
  });
});
