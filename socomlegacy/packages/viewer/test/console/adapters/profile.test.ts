// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CardSlots, Libmc, MP_NAME_KEY, PersonaCard, type PersonaRecord } from '@s2u/card';
import type { Rgba } from '@s2u/gs';
import { ELIGIBLE_RANKS, ladderMedal } from '@s2u/ui';
import { decodePngAsync } from '../../../src/png';
import { personaSignedIn } from '../../../src/console/adapters/profile';
// The server's PLAYER INFO layer and codec (pure modules): what the account route serves, fed through the adapter.
import { playerInfoLines } from '../../../../central/src/statsRecord';
import { defaultAccountStats } from '../../../../match/src/stats/accountStats';
import { decodeAccountStats, encodeAccountStats } from '../../../../central/src/stats/accountStatsCodec';
import type { DiscAssets } from '../../../src/modern/discAssets';
import type { LauncherSnapshot, LauncherState } from '../../../src/modern/launcherState';
import type { ModernSession, SessionSnapshot, SessionState } from '../../../src/modern/session';
import { createSession } from '../../../src/modern/session';
import { fetchAccountService } from '../../../src/connectHost';
import { pageSettings } from '../../../src/pageStore';
import { forgetMarks, markForget } from '../../../src/rememberForget';
import { cardProfileEdits, type NewPersona, type PersonaKey, type ProfileCardEdits } from '../../../src/modern/profile/cardEdits';
import { UniverseRefusal } from '../../../src/console/universe';
import { SERVER_UNAVAILABLE } from '../../../src/modern/lobbies/data';
import {
  PROFILE_RANKS, PERSONA_WORDS, RECORD_UNREAD_WORDS, cleanMatchName, liveProfile, personaId, type LiveProfile, type ProfileDeps,
} from '../../../src/console/adapters/profile';
import { OVERLAY_LOCK_WORDS, type PersonaEditorView, type PersonaListView, type PersonaLock, type RecordStanding, type ServiceRecordView } from '../../../src/console/state';

/**
 * CX-PERSONA (the console launcher plan; OT.R60 (c)): the console's Persona and Service record, DOM-free
 * (`src/console/adapters/profile.ts`), ported rule for rule from the retired modern Profile section
 * (`src/modern/profile/index.ts`, `personas.ts`, `phrases.ts`; MU-4, MU-12b, MU-13c, MU-13e, MU2-3, MU2-7): signed out
 * the card's personas as the persona form reads them; signed in `POST /modern/account` (an empty JSON body) and `GET
 * /lobby/loadout` with the bearer, and the rank from the ladder's position answer, never waited on; the edits through
 * the card package's own write paths (`cardEdits.ts`) and `Settings`; the refusals in the section's words, a 401 ending
 * the session; in the overlay the game's persona read, and the edits locked while the game holds the account or a round
 * runs. The cases are the section's own (named against each in the retirement's commit). Generated values only.
 */
const BASE = 'https://lobby.test';
/** LATER 2355: fetch's credentials mode of the forget and of a remembered sign-in, named (as `src/connectHost.ts`'s `WITH_COOKIES`). */
const INCLUDE = 'include' as const;
const gen = (stem: string): string => `${stem}${Math.random().toString(36).slice(2, 8)}`;
const flush = async (): Promise<void> => { for (let i = 0; i < 10; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };

type Fake = ModernSession & { go(name: string | null, ticket?: string | null): void; signOut: ReturnType<typeof vi.fn> };
function fakeSession(name: string | null = null, ticket: string | null = null): Fake {
  let n = name; let t = ticket; const subs = new Set<(s: SessionSnapshot) => void>();
  const tell = (): void => { for (const cb of [...subs]) cb({ state: n === null ? 'signed-out' : 'signed-in', account: n === null ? null : { name: n }, error: null }); };
  return {
    state: () => (n === null ? 'signed-out' : 'signed-in'), account: () => (n === null ? null : { name: n }), ticket: () => t,
    error: () => null, remembers: () => false,
    onChange: (cb) => { subs.add(cb); return () => subs.delete(cb); },
    signIn: async () => ({ ok: true }), create: async () => ({ ok: true }), signOut: vi.fn(async () => {}), close: () => {},
    go(next, tk = null) { n = next; t = tk; tell(); },
  };
}
type Launcher = LauncherState & { set(d: LauncherSnapshot['disc']): void };
function fakeLauncher(disc: LauncherSnapshot['disc'] = 'empty', assets: DiscAssets | null = null): Launcher {
  let now = disc; const subs = new Set<(s: LauncherSnapshot) => void>();
  return {
    disc: () => now, isoInserted: () => now === 'ready', filename: () => null,
    assets: () => (now === 'ready' || now === 'in-game' ? assets : null),
    onChange: (cb) => { subs.add(cb); return () => subs.delete(cb); },
    set(d) { now = d; for (const cb of [...subs]) cb({ disc: d, isoInserted: d === 'ready', filename: null }); },
  };
}
const record = (name: string, over: Partial<PersonaRecord> = {}): PersonaRecord => ({
  HOST: 'lobby.test', NAME: name, TOWN: '', GENDER: 0, PORT: 10075, PASSWORD: { length: 0 }, SAVEPASSWORD: 0,
  PROFILES: { PROFILE_CHECKSUM: new Array<number>(16).fill(0), PROFILE_INFO: [] }, ...over,
});
interface Edits { edits: ProfileCardEdits; spies: Record<'setTaunt' | 'setMessage' | 'createPersona' | 'setPersonaTown' | 'setPersonaGender' | 'deletePersona', ReturnType<typeof vi.fn>>; state: { taunts: (string | null)[]; messages: (string | null)[]; personas: PersonaRecord[] }; refused: { now: string } }
function fakeEdits(init: Partial<Edits['state']> = {}): Edits {
  const state: Edits['state'] = { taunts: [null, null, null, null, null], messages: [null, null, null, null, null], personas: [], ...init };
  const refused = { now: '' };
  const spies = {
    setTaunt: vi.fn((i: number, t: string) => { state.taunts[i] = t; return true; }),
    setMessage: vi.fn((i: number, t: string) => { state.messages[i] = t; return true; }),
    createPersona: vi.fn((p: NewPersona) => { state.personas.push(record(p.name, { HOST: p.host, PORT: p.port, TOWN: p.town, GENDER: p.gender })); return true; }),
    setPersonaTown: vi.fn((k: PersonaKey, town: string) => { state.personas = state.personas.map((p) => (p.NAME === k.name ? { ...p, TOWN: town } : p)); return true; }),
    setPersonaGender: vi.fn((k: PersonaKey, g: 0 | 1) => { state.personas = state.personas.map((p) => (p.NAME === k.name ? { ...p, GENDER: g } : p)); return true; }),
    deletePersona: vi.fn((k: PersonaKey) => { state.personas = state.personas.filter((p) => p.NAME !== k.name); return true; }),
  };
  const edits: ProfileCardEdits = {
    atSlot: () => edits, usable: () => true, slot: () => 1, personas: () => [...state.personas], taunts: () => [...state.taunts], messages: () => [...state.messages],
    ...spies, refusal: () => refused.now,
  };
  return { edits, spies, state, refused };
}
const settingsOf = (init: string | null = null) => {
  const store = new Map<string, string>(); if (init !== null) store.set(MP_NAME_KEY, init);
  const set = vi.fn((k: string, v: string) => { store.set(k, v); return { ok: true as const } as { ok: boolean }; });
  return { get: (k: string) => store.get(k) ?? null, set, store };
};
type Answer = () => Response | Promise<Response>;
const json = (v: unknown, status = 200): Answer => () => new Response(JSON.stringify(v), { status });
function router(routes: Record<string, Answer>): { fetchFn: typeof fetch; calls: { url: string; init: RequestInit }[] } {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push({ url: String(input), init });
    const h = routes[String(input).replace(BASE, '')];
    return h ? h() : new Response('{}', { status: 404 });
  }) as typeof fetch;
  return { fetchFn, calls };
}
const ACCOUNT = (over: Record<string, unknown> = {}) => ({
  displayName: 'Hawk', mpName: 'Hawk',
  serviceRecord: { clan: { name: 'Delta' }, friends: 3, ignored: 1, ladderPosted: true, stats: { posted: false, rows: [] } },
  loadouts: { route: '/lobby/loadout', missions: 2 }, ...over,
});
const LOADOUTS = { loadouts: [
  { mission: 'MP2', seal: { charSet: 1, items: [3, 4, 5, 6, 7], valid: true }, terrorist: null },
  { mission: 'MP5', seal: { charSet: 2, items: [1, 1, 1, 1, 1], valid: false }, terrorist: { charSet: 5, items: [2, 2, 2, 2, 2], valid: true } },
] };
const position = (ladderPosition: number, totalRankings: number, status = 0): Answer => json({ status, ladderPosition, totalRankings });
const signedIn = (rank: Answer = position(3, 40), over: Record<string, Answer> = {}) =>
  router({ '/modern/account': json(ACCOUNT()), '/lobby/loadout': json(LOADOUTS), '/lobby/ladder-position': rank, ...over });

let made: LiveProfile[] = [];
let notify = vi.fn();
beforeEach(() => { made = []; notify = vi.fn(); });
afterEach(() => { for (const a of made) a.dispose(); });
function make(o: ProfileDeps & { session: ModernSession }): LiveProfile {
  const a = liveProfile(notify, { launcher: fakeLauncher(), base: BASE, edits: fakeEdits().edits, settings: settingsOf(), readHost: async () => ({ host: 'lobby.test', port: 10075 }), ...o });
  made.push(a);
  return a;
}
const okList = (a: LiveProfile): Extract<PersonaListView, { kind: 'ok' }> => {
  const v = a.personas();
  if (v.kind !== 'ok') throw new Error(`the list is ${v.kind}`);
  return v;
};
const okEditor = (a: LiveProfile, id: string): Extract<PersonaEditorView, { kind: 'ok' }> => {
  const v = a.editor(id);
  if (v.kind !== 'ok') throw new Error(`the editor is ${v.kind}`);
  return v;
};
type Shown = Extract<ServiceRecordView, { kind: 'signed-in' }>;
const shown = (a: LiveProfile): Shown => {
  const v = a.record();
  if (v.kind !== 'signed-in') throw new Error(`the record is ${v.kind}`);
  return v;
};
const okRecord = (a: LiveProfile): Extract<Shown['record'], { kind: 'ok' }> => {
  const r = shown(a).record;
  if (r.kind !== 'ok') throw new Error(`the record is ${r.kind}${'words' in r ? `: ${r.words}` : ''}`);
  return r;
};
const ID = (name: string, host = 'lobby.test', port = 10075): string => personaId(record(name, { HOST: host, PORT: port }));

const memory = () => {
  const m = new Map<string, string>();
  const storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, String(v)); }, removeItem: (k: string) => { m.delete(k); } };
  return new CardSlots(() => storage as unknown as Storage, () => undefined, { now: () => 5_000 });
};

describe('signed out: the card\'s personas, as the persona form reads them (PersonaCard.load, slot 1 then slot 2)', () => {
  it('pins the editor to the selected card for every read and write and restores default reads on the next open', async () => {
    const slots = memory();
    const defaults = cardProfileEdits(slots);
    const a = make({ session: fakeSession(), edits: defaults });
    const p = { name: 'Hawk', gender: 0 as const, town: 'Portland' };
    expect(defaults.createPersona({ ...p, host: 'lobby.test', port: 10075 })).toBe(true);
    a.open('persona', 2);
    await flush();
    expect(okList(a)).toMatchObject({ rows: [], slotLine: 'Memory card 2' });
    expect(a.create(p).ok).toBe(true);
    expect(a.setTown(ID('Hawk'), 'Halifax').ok).toBe(true);
    expect(a.setGender(ID('Hawk'), 1).ok).toBe(true);
    expect(a.setPhrase('messages', 0, 'Hold here').ok).toBe(true);
    expect(okEditor(a, ID('Hawk'))).toMatchObject({ slotLine: 'Memory card 2', town: 'Halifax', gender: 1 });
    expect(defaults.slot()).toBe(1);
    expect(defaults.messages()[0]).toBeNull();
    a.open('persona');
    expect(okList(a).slotLine).toBe('Memory card 1');
    expect(okEditor(a, ID('Hawk'))).toMatchObject({ town: 'Portland', gender: 0 });
    a.open('persona', 2);
    expect(okEditor(a, ID('Hawk')).phrases[5]?.value).toBe('Hold here');
    expect(a.remove(ID('Hawk')).ok).toBe(true);
    expect(okList(a).rows).toEqual([]);
    a.open('persona', 1);
    expect(okList(a).rows.map(row => row.name)).toEqual(['Hawk']);
  });

  it('never falls through to card 2 when explicitly saving to an empty card 1', async () => {
    const slots = memory();
    const a = make({ session: fakeSession(), edits: cardProfileEdits(slots) });
    a.open('persona', 2);
    await flush();
    expect(a.create({ name: 'North', town: '', gender: 0 }).ok).toBe(true);
    a.open('persona');
    expect(okList(a).slotLine).toBe('Memory card 2');
    a.open('persona', 1);
    expect(okList(a).rows).toEqual([]);
    expect(a.create({ name: 'South', town: '', gender: 0 }).ok).toBe(true);
    a.open('persona', 2);
    expect(okList(a).rows.map(row => row.name)).toEqual(['North']);
    a.open('persona');
    expect(okList(a).rows.map(row => row.name)).toEqual(['South']);
  });

  it('lists each persona by its name and host, the slot it is read from, and asks the server nothing', async () => {
    const slots = memory();
    // Only slot 2 holds the file: the form's read takes slot 1's, else slot 2's (`PERSONA_LOAD_ADAPTATION`).
    const card = new PersonaCard(new Libmc(slots, { log: () => {}, now: () => 9_000 }), 1);
    card.load();
    card.setLogins([{ host: 'lobby.test', port: 10075, name: 'Hawk', town: '', gender: 0, savePassword: false, password: null }, { host: 'other.test', port: 9, name: 'Viper', town: '', gender: 1, savePassword: false, password: null }]);
    expect(card.save()).toBeGreaterThanOrEqual(0);
    const r = router({});
    const a = make({ session: fakeSession(), fetchFn: r.fetchFn, edits: cardProfileEdits(slots) });
    a.open('persona');
    a.open('record');
    await flush();
    const v = okList(a);
    expect(v.rows.map((p) => [p.name, p.host, p.signedIn])).toEqual([['Hawk', 'lobby.test', false], ['Viper', 'other.test', false]]);
    expect(v.slotLine).toBe('Memory card 2');
    expect(a.record()).toEqual({ kind: 'signed-out', line: PERSONA_WORDS.signedOutRecord });
    expect(r.calls).toEqual([]);
  });

  it('an empty card says so; an unusable card says it cannot be read, and offers no edit', () => {
    const a = make({ session: fakeSession() });
    expect(okList(a).empty).toBe('No profiles saved on this card');
    const broken = fakeEdits();
    const b = make({ session: fakeSession(), edits: { ...broken.edits, usable: () => false } });
    expect(b.personas()).toEqual({ kind: 'unreadable', line: 'The memory card cannot be read here (its save file did not read), so nothing is listed or changed.' });
    expect(b.setTown(ID('Hawk'), 'Austin').ok).toBe(false);
    expect(b.setPhrase('taunts', 0, 'Over here').ok).toBe(false);
    expect(broken.spies.setPersonaTown).not.toHaveBeenCalled();
    expect(broken.spies.setTaunt).not.toHaveBeenCalled();
  });
});

describe('signed in: the routes, with the bearer, read when the Service record is opened (OT.R14)', () => {
  it('nothing at the making; opened: POST /modern/account (empty JSON body), GET /lobby/loadout, POST /lobby/ladder-position', async () => {
    const r = signedIn();
    const ticket = gen('t');
    const a = make({ session: fakeSession('Hawk', ticket), fetchFn: r.fetchFn });
    await flush();
    expect(r.calls).toEqual([]);
    a.open('record');
    expect(shown(a).record.kind).toBe('loading');
    await flush();
    // LUI-14: beside them, once a page open, the account places (with the bearer) and the public player routes (without)
    const signed = r.calls.filter((c) => !c.url.startsWith(`${BASE}/api/stats/`));
    expect(signed.map((c) => c.url).sort()).toEqual([`${BASE}/api/ladder/mine`, `${BASE}/lobby/ladder-position`, `${BASE}/lobby/loadout`, `${BASE}/modern/account`]);
    expect(r.calls.filter((c) => c.url.startsWith(`${BASE}/api/stats/`)).map((c) => c.url).sort()).toEqual([`${BASE}/api/stats/player/Hawk`, `${BASE}/api/stats/player/Hawk/maps`, `${BASE}/api/stats/player/Hawk/weapons`]);
    for (const c of r.calls.filter((x) => x.url.startsWith(`${BASE}/api/stats/`))) {
      expect((c.init.headers as Record<string, string> | undefined)?.['authorization']).toBeUndefined();
      expect([c.init.credentials, c.init.cache]).toEqual(['omit', 'no-store']);
    }
    for (const c of signed) {
      expect((c.init.headers as Record<string, string>)['authorization']).toBe(`Bearer ${ticket}`);
      expect([c.init.credentials, c.init.cache]).toEqual(['omit', 'no-store']);
    }
    const by = Object.fromEntries(r.calls.map((c) => [c.url.replace(BASE, ''), c.init]));
    // POST, not GET: a same-origin GET carries no Origin and the route's Origin check needs one (the MU-3 review's ruling).
    expect([by['/modern/account']!.method, by['/modern/account']!.body, (by['/modern/account']!.headers as Record<string, string>)['content-type']]).toEqual(['POST', '{}', 'application/json']);
    expect(by['/lobby/loadout']!.method ?? 'GET').toBe('GET');
    expect(JSON.parse(String(by['/lobby/ladder-position']!.body))).toEqual({ ladderStatIndex: 0, sortOrder: 1 });
    const rec = okRecord(a);
    expect(shown(a).name).toBe('Hawk');
    expect([rec.clan, rec.friends, rec.ignored, rec.ladder]).toEqual(['Delta', 3, 1, 'Posted']);
    expect(shown(a).loadouts).toEqual({ kind: 'ok', missions: [{ mission: 'MP2', seal: 'Set', terrorist: 'Not set' }, { mission: 'MP5', seal: 'Saved', terrorist: 'Set' }] });
    expect(notify).toHaveBeenCalled();
  });

  it('PLAYER INFO\'s rows as the server formats them, in order, as given; "No matches recorded yet" over a record never posted', async () => {
    const rows = [{ label: 'Delta Force (Leader)', value: '' }, { label: 'LADDER POSITION:', value: '12' }, { label: '<b>x</b>', value: '<img src=x onerror=1>' }];
    const a = make({ session: fakeSession('Hawk', gen('t')), fetchFn: signedIn(position(3, 40), { '/modern/account': json(ACCOUNT({ serviceRecord: { clan: null, friends: 0, ignored: 0, ladderPosted: false, stats: { posted: true, rows } } })) }).fetchFn });
    a.open('record');
    await flush();
    expect(okRecord(a).rows).toEqual(rows);
    expect(okRecord(a).note).toBeNull();
    expect([okRecord(a).clan, okRecord(a).ladder]).toEqual(['None', 'Not posted']);
    const never = make({ session: fakeSession('Hawk', gen('t')), fetchFn: signedIn(position(3, 40), { '/modern/account': json(ACCOUNT({ serviceRecord: { clan: null, friends: 0, ignored: 0, ladderPosted: false, stats: { posted: false, rows: [{ label: 'SCORE:', value: '1000' }] } } })) }).fetchFn });
    never.open('record');
    await flush();
    expect(okRecord(never).note).toEqual({ text: 'No matches recorded yet', adaptation: false });
    expect(okRecord(never).rows).toEqual([{ label: 'SCORE:', value: '1000' }]);
    const unreadable = make({ session: fakeSession('Hawk', gen('t')), fetchFn: signedIn(position(3, 40), { '/modern/account': json(ACCOUNT({ serviceRecord: { clan: null, friends: 0, ignored: 0, ladderPosted: false, stats: { posted: false, unreadable: true, rows: [] } } })) }).fetchFn });
    unreadable.open('record');
    await flush();
    expect(okRecord(unreadable).note).toEqual({ text: 'This record\'s version can\'t be read', adaptation: true });
  });

  it('PLAYER INFO as research 155 formats it, through the codec and the server\'s layer (FUN_002f0020): handed on cell for cell', async () => {
    const stats = decodeAccountStats(encodeAccountStats({
      ...defaultAccountStats(), hitPercent: 42, secondsPlayed: 3725, deaths: 65535, games: 7, bonusObjectives: 3, rating: 997, ladderPosition: 12,
      roundsWon: 5, roundsLost: 2, kills: 10, headShots: 4, hometown: 'Norfolk', description: 'Hi', clanName: 'Delta', clanLeader: 1,
    }));
    const { list1, description, list2 } = playerInfoLines(stats, { online: false });
    const rows = [...list1, ...description, ...list2].filter(([label]) => !label.startsWith('NOT CURRENTLY LOGGED IN')).map(([label, value]) => ({ label, value }));
    const a = make({ session: fakeSession('Hawk', gen('t')), fetchFn: signedIn(position(3, 40), { '/modern/account': json(ACCOUNT({ serviceRecord: { clan: { name: 'Delta' }, friends: 0, ignored: 0, ladderPosted: true, stats: { posted: true, rows } } })) }).fetchFn });
    a.open('record');
    await flush();
    expect(okRecord(a).rows.map((r) => [r.label, r.value])).toEqual([
      ['Delta (Leader)', ' '], ['LADDER POSITION:', '12'], ['SCORE:', '997'], ['TOTAL # OF GAMES:', '7'], ['ROUNDS WON:', '5'], ['ROUNDS LOST:', '2'],
      ['HOMETOWN:', 'Norfolk'], ['DESCRIPTION:\n', 'Hi'],
      ['KILLS:', '10'], ['DEATHS:', '65535'], ['SUICIDES:', '0'], ['BOMBS PLANTED:', '0'], ['BOMBS DEFUSED:', '0'], ['HOSTAGES RESCUED:', '0'],
      ['VIPs RESCUED:', '0'], ['VIPs KILLED:', '0'], ['BONUS OBJECTIVES:', '3'], ['HIT PERCENTAGE:', '42 %'], ['HEAD SHOTS:', '4'],
      ['TOTAL PLAYING TIME:', '1 : 02'],
    ]);
  });

  it('signing out drops the record at once, and a reply that lands after is not taken; signing in again reads again', async () => {
    let release!: () => void;
    const gate = new Promise<void>((res) => { release = res; });
    const r = signedIn(position(3, 40), { '/modern/account': async () => { await gate; return json(ACCOUNT())(); } });
    const s = fakeSession('Hawk', gen('t'));
    const a = make({ session: s, fetchFn: r.fetchFn });
    a.open('record');
    s.go(null);
    release();
    await flush();
    expect(a.record().kind).toBe('signed-out');
    s.go('Hawk', gen('t'));
    await flush();
    expect(okRecord(a).friends).toBe(3);
  });
});

describe('the rank: the ladder position\'s medal (FUN_002eb010, FUN_002eaee0 via ladderMedal), never waited on', () => {
  it('the medal of position and total, named by PLAYER RANKING\'s legend; the record never waits for it', async () => {
    let answer!: (r: Response | PromiseLike<Response>) => void;
    const held = new Promise<Response>((res) => { answer = res; });
    const a = make({ session: fakeSession('Hawk', gen('t')), fetchFn: signedIn(() => held).fetchFn });
    a.open('record');
    await flush();
    expect(okRecord(a).friends).toBe(3);
    expect(shown(a).rank).toBeNull();
    answer(position(30, 40)());
    await flush();
    const m = ladderMedal(30, 40);
    expect(shown(a).rank).toMatchObject({ medal: m, ...PROFILE_RANKS[m as 1 | 2 | 3 | 4 | 5] });
  });

  it.each([[1, 1, 'ADMIRAL'], [11, 12, 'ENSIGN'], [11, 100, 'LT. COMMANDER'], [28, 100, 'LIEUTENANT'], [50, 1000, 'CAPTAIN']] as const)(
    'position %i of %i is %s', async (pos, total, word) => {
      const a = make({ session: fakeSession('Hawk', gen('t')), fetchFn: signedIn(position(pos, total)).fetchFn });
      a.open('record');
      await flush();
      expect(shown(a).rank?.rank).toBe(word);
    });

  it('medal 0 -- a total of 0, a refused answer, an HTTP 500, no answer, a malformed one -- is no rank; the record still shows', async () => {
    for (const answer of [position(0, 0), position(5, 40, -1), () => new Response('{}', { status: 500 }), () => Promise.reject(new TypeError('x')), json({ status: 0 })]) {
      const a = make({ session: fakeSession('Hawk', gen('t')), fetchFn: signedIn(answer).fetchFn });
      a.open('record');
      await flush();
      expect(shown(a).rank).toBeNull();
      expect(okRecord(a).friends).toBe(3);
    }
  });

  it('a failed rank read on Try again keeps the rank already read (FUN_002eb010 writes nothing on a failed answer)', async () => {
    const ranks: Answer[] = [position(3, 40), () => new Response('{}', { status: 500 }), position(5, 40, -1), () => Promise.reject(new TypeError('x'))];
    let n = 0;
    const a = make({ session: fakeSession('Hawk', gen('t')), fetchFn: signedIn(() => ranks[Math.min(n++, ranks.length - 1)]!()).fetchFn });
    a.open('record');
    await flush();
    expect(shown(a).rank?.rank).toBe('ADMIRAL');
    for (let i = 0; i < 3; i++) { a.retry(); await flush(); expect(shown(a).rank?.rank).toBe('ADMIRAL'); }
  });

  it('the mark: the design\'s star with no disc in; with the disc (ready or in-game) nothing until the disc\'s medal picture reads, then it', async () => {
    const pic = (n: number): Rgba => ({ width: 2, height: 2, data: new Uint8ClampedArray(2 * 2 * 4).fill(n) });
    let answer: (m: ReadonlyMap<number, Rgba>) => void = () => {};
    const read = vi.fn(() => new Promise<ReadonlyMap<number, Rgba>>((r) => { answer = r; }));
    const l = fakeLauncher('empty', { readValveDefaults: async () => [], readItemNames: async () => new Map(), readMedalPictures: read });
    const a = make({ session: fakeSession('Hawk', gen('t')), fetchFn: signedIn(position(3, 40)).fetchFn, launcher: l });
    a.open('record');
    await flush();
    expect(shown(a).rank).toMatchObject({ medal: 5, mark: 'star', picture: null });
    l.set('ready');
    expect(shown(a).rank).toMatchObject({ mark: 'none', picture: null });
    expect(read).toHaveBeenCalledTimes(1);
    answer(new Map([[1, pic(1)], [5, pic(5)]]));
    await flush();
    const r = shown(a).rank!;
    expect(r.mark).toBe('medal');
    expect(r.picture).toMatch(/^data:image\/png;base64,/);
    const bytes = Uint8Array.from(atob(r.picture!.slice(r.picture!.indexOf(',') + 1)), (c) => c.charCodeAt(0));
    const back = await decodePngAsync(bytes);
    expect([back.width, back.height, back.data[0], back.data[15]]).toEqual([2, 2, 5, 5]);   // medal 5's picture, not another's
    l.set('in-game');
    expect(shown(a).rank?.mark).toBe('medal');
    expect(read).toHaveBeenCalledTimes(1);                                                 // one read per image
    l.set('empty');
    expect(shown(a).rank?.mark).toBe('star');
  });

  it('a failed picture read, or none for the medal: the slot stays empty, never another medal\'s picture or the star', async () => {
    const fail = fakeLauncher('ready', { readValveDefaults: async () => [], readItemNames: async () => new Map(), readMedalPictures: async () => { throw new Error('missing'); } });
    const a = make({ session: fakeSession('Hawk', gen('t')), fetchFn: signedIn(position(3, 40)).fetchFn, launcher: fail });
    a.open('record');
    await flush();
    expect(shown(a).rank).toMatchObject({ mark: 'none', picture: null });
    const only = fakeLauncher('ready', { readValveDefaults: async () => [], readItemNames: async () => new Map(), readMedalPictures: async () => new Map([[1, { width: 1, height: 1, data: new Uint8ClampedArray(4) }]]) });
    const b = make({ session: fakeSession('Hawk', gen('t')), fetchFn: signedIn(position(3, 40)).fetchFn, launcher: only });
    b.open('record');
    await flush();
    expect(shown(b).rank).toMatchObject({ mark: 'none', picture: null });
  });

  it('the five ranks are the legend\'s captions and bands, by medal; 1-4 the room list\'s ELIGIBLE RANKS words', () => {
    expect(Object.entries(PROFILE_RANKS).map(([m, r]) => `${m} ${r.rank} ${r.band}`)).toEqual([
      '1 ENSIGN LOWEST 15%', '2 LIEUTENANT NEXT 30-85%', '3 LT. COMMANDER NEXT 5-30%', '4 CAPTAIN TOP 5%', '5 ADMIRAL TOP 10 PLAYERS',
    ]);
    for (const e of ELIGIBLE_RANKS) expect(PROFILE_RANKS[e.icon].rank).toBe(e.rank);
  });
});

describe('refusals in the section\'s words; a 401 ends the session', () => {
  it('401: "Your session ended", the session signed out once -- the rank\'s 401 too, once with the record\'s', async () => {
    const s = fakeSession('Hawk', gen('t'));
    const all401: Answer = () => new Response('{}', { status: 401 });
    const a = make({ session: s, fetchFn: router({ '/modern/account': all401, '/lobby/loadout': all401, '/lobby/ladder-position': all401 }).fetchFn });
    a.open('record');
    await flush();
    expect(s.signOut).toHaveBeenCalledTimes(1);
    const s2 = fakeSession('Hawk', gen('t'));
    const b = make({ session: s2, fetchFn: signedIn(all401).fetchFn });
    b.open('record');
    await flush();
    expect(s2.signOut).toHaveBeenCalledTimes(1);
    const s3 = fakeSession('Hawk', gen('t'));
    const c = make({ session: s3, fetchFn: signedIn(position(3, 40), { '/modern/account': all401 }).fetchFn });
    c.open('record');
    await flush();
    expect(shown(c).record).toEqual({ kind: 'failed', words: 'Your session ended. Sign in again' });
  });

  it('403 keeps the session; 500 / 503 the one unavailable word; no answer the offline word; a malformed answer said; Try again recovers', async () => {
    const cases: [Answer, string][] = [
      [() => new Response('{}', { status: 403 }), 'The server refused this request'],
      [() => new Response('{}', { status: 500 }), 'Server unavailable.'], [() => new Response('{}', { status: 503 }), 'Server unavailable.'],
      [() => Promise.reject(new TypeError('x')), 'Offline.'], [json({ displayName: 3 }), 'Unexpected answer from the server'],
    ];
    for (const [answer, words] of cases) {
      const s = fakeSession('Hawk', gen('t'));
      const a = make({ session: s, fetchFn: signedIn(position(3, 40), { '/modern/account': answer }).fetchFn });
      a.open('record');
      await flush();
      expect(shown(a).record).toEqual({ kind: 'failed', words });
      expect(s.signOut).not.toHaveBeenCalled();
    }
    let ok = false;
    const a = make({ session: fakeSession('Hawk', gen('t')), fetchFn: signedIn(position(3, 40), { '/modern/account': () => (ok ? json(ACCOUNT())() : new Response('{}', { status: 503 })) }).fetchFn });
    a.open('record');
    await flush();
    ok = true;
    a.retry();
    await flush();
    expect(okRecord(a).clan).toBe('Delta');
  });

  it('the loadouts\' read refused is said beside a record that reads', async () => {
    const a = make({ session: fakeSession('Hawk', gen('t')), fetchFn: signedIn(position(3, 40), { '/lobby/loadout': () => new Response('{}', { status: 500 }) }).fetchFn });
    a.open('record');
    await flush();
    expect(okRecord(a).friends).toBe(3);
    expect(shown(a).loadouts).toEqual({ kind: 'failed', words: 'Server unavailable.' });
  });
});

describe('the edits: through cardEdits\' checks and the card package\'s Settings (MU.R2)', () => {
  it('the match name: MP_NAME_KEY, printable ASCII, whitespace collapsed, 1-30; an empty one and a refused write said, nothing claimed', () => {
    expect(cleanMatchName('  Neéw   Name  ')).toBe('New Name');
    expect(cleanMatchName('x'.repeat(40))).toHaveLength(30);
    const settings = settingsOf('Old');
    const onMatchName = vi.fn();
    const a = make({ session: fakeSession(), settings, onMatchName });
    expect(a.matchName()).toBe('Old');
    expect(a.setMatchName('   ')).toEqual({ ok: false, words: 'Enter a name: printable characters only' });
    expect(settings.set).not.toHaveBeenCalled();
    settings.set.mockImplementationOnce(() => ({ ok: false }));
    expect(a.setMatchName('Fresh')).toEqual({ ok: false, words: 'Name not saved: this browser refused the write' });
    expect(a.matchName()).toBe('Old');
    expect(onMatchName).not.toHaveBeenCalled();
    expect(a.setMatchName('  Neéw   Name  ').ok).toBe(true);
    expect(settings.set).toHaveBeenLastCalledWith(MP_NAME_KEY, 'New Name');
    expect(a.matchName()).toBe('New Name');
    expect(onMatchName).toHaveBeenCalledWith('New Name');                // the page's own #mp-name kept in step
  });

  it('a persona\'s home town: townProblem\'s 20 characters, empty allowed, by the record\'s key; the card\'s refusal said', () => {
    const f = fakeEdits({ personas: [record('Hawk'), record('Viper', { TOWN: 'Reno' })] });
    const onCardWrite = vi.fn();
    const a = make({ session: fakeSession(), edits: f.edits, onCardWrite });
    expect(okEditor(a, ID('Viper')).town).toBe('Reno');
    expect(a.setTown(ID('Viper'), 'x'.repeat(21))).toEqual({ ok: false, words: 'A home town is 20 characters at most' });
    expect(f.spies.setPersonaTown).not.toHaveBeenCalled();
    expect(a.setTown(ID('Viper'), 'Austin').ok).toBe(true);
    expect(f.spies.setPersonaTown).toHaveBeenCalledWith({ host: 'lobby.test', port: 10075, name: 'Viper' }, 'Austin');
    expect(okEditor(a, ID('Viper')).town).toBe('Austin');
    expect(onCardWrite).toHaveBeenCalledTimes(1);
    expect(a.setTown(ID('Viper'), '').ok).toBe(true);
    f.spies.setPersonaTown.mockImplementationOnce(() => false);
    f.refused.now = 'The memory card is full';
    expect(a.setTown(ID('Viper'), 'Boise')).toEqual({ ok: false, words: 'Home town not saved: The memory card is full' });
    f.spies.setPersonaTown.mockImplementationOnce(() => false);
    f.refused.now = '';
    expect(a.setTown(ID('Viper'), 'Boise')).toEqual({ ok: false, words: 'Home town not saved: the memory card refused the write' });
  });

  it('a persona\'s gender: Male 0 / Female 1 (PLAYERGENDER), by the record\'s key', () => {
    const f = fakeEdits({ personas: [record('Hawk')] });
    const a = make({ session: fakeSession(), edits: f.edits });
    expect(okEditor(a, ID('Hawk')).gender).toBe(0);
    expect(a.setGender(ID('Hawk'), 1).ok).toBe(true);
    expect(f.spies.setPersonaGender).toHaveBeenCalledWith({ host: 'lobby.test', port: 10075, name: 'Hawk' }, 1);
    expect(okEditor(a, ID('Hawk')).gender).toBe(1);
    f.spies.setPersonaGender.mockImplementationOnce(() => false);
    expect(a.setGender(ID('Hawk'), 0)).toEqual({ ok: false, words: 'Gender not saved: the memory card refused the write' });
  });

  it('the phrases: the card\'s own text; a slot that holds the game\'s text is the disc\'s caption -- locked without the disc, never the key', async () => {
    const f = fakeEdits({ taunts: ['Mine', '_60763_MPTAUNTMSG2_MSG', null, null, null], messages: [null, null, null, null, 'Cover me'] });
    const read = vi.fn(async () => ({ '60763': 'Bring it', '60764': 'Over here' } as Readonly<Record<string, string>>));
    const l = fakeLauncher('empty');
    const a = make({ session: fakeSession(), edits: f.edits, launcher: l, readCaptions: read });
    f.state.personas.push(record('Hawk'));
    const rows = () => okEditor(a, ID('Hawk')).phrases;
    expect(rows().map((p) => [p.label, p.value, p.gated])).toEqual([
      ['Taunt 1', 'Mine', null], ['Taunt 2', 'Insert disc to see', 'locked'], ['Taunt 3', 'Insert disc to see', 'locked'], ['Taunt 4', 'Insert disc to see', 'locked'], ['Taunt 5', 'Insert disc to see', 'locked'],
      ['Message 1', 'Insert disc to see', 'locked'], ['Message 2', 'Insert disc to see', 'locked'], ['Message 3', 'Insert disc to see', 'locked'], ['Message 4', 'Insert disc to see', 'locked'], ['Message 5', 'Cover me', null],
    ]);
    expect(rows().every((p) => !/_\d+_/.test(p.value))).toBe(true);
    expect(read).not.toHaveBeenCalled();
    l.set('ready');
    expect(rows()[1]!.gated).toBe('reading');
    await flush();
    expect(rows().slice(0, 3).map((p) => [p.value, p.gated, p.own])).toEqual([['Mine', null, true], ['Bring it', null, false], ['Over here', null, false]]);
    expect(rows()[3]).toMatchObject({ value: 'Disc text unavailable', gated: 'unavailable' });   // the disc names none: never "Reading" for ever
    expect(read).toHaveBeenCalledTimes(1);
    // The seat's call (block 4 (2)): a running game's disc ('in-game') is the disc in, as the medal reads it -- the game's
    // own text shown, never "Insert disc to see".
    l.set('in-game');
    expect(rows()[1]!.gated).toBe('reading');                              // a new disc state: its captions asked again
    await flush();
    expect(rows().slice(1, 3).map((p) => [p.value, p.gated])).toEqual([['Bring it', null], ['Over here', null]]);
    l.set('empty');
    expect(rows()[1]!.gated).toBe('locked');
    expect(okEditor(a, ID('Hawk')).help.taunts).toBe('Sent to your enemies when you pick a custom taunt in a match. Shared by all profiles on this memory card.');
  });

  it('a phrase\'s edit: phraseProblem (45 characters, never empty), the slot\'s own write; the card\'s refusal said', () => {
    const f = fakeEdits();
    const a = make({ session: fakeSession(), edits: f.edits });
    expect(a.setPhrase('taunts', 0, '')).toEqual({ ok: false, words: 'Enter some text' });
    expect(a.setPhrase('taunts', 0, 'x'.repeat(46))).toEqual({ ok: false, words: 'At most 45 characters, no control characters' });
    expect(f.spies.setTaunt).not.toHaveBeenCalled();
    expect(a.setPhrase('taunts', 2, 'Over here').ok).toBe(true);
    expect(f.spies.setTaunt).toHaveBeenCalledWith(2, 'Over here');
    expect(a.setPhrase('messages', 4, 'Cover me').ok).toBe(true);
    expect(f.spies.setMessage).toHaveBeenCalledWith(4, 'Cover me');
    f.spies.setMessage.mockImplementationOnce(() => false);
    expect(a.setPhrase('messages', 0, 'x')).toEqual({ ok: false, words: 'Message not saved: the memory card refused the write' });
    f.spies.setTaunt.mockImplementationOnce(() => false);
    f.refused.now = 'This browser refused the write';
    expect(a.setPhrase('taunts', 0, 'x')).toEqual({ ok: false, words: 'Taunt not saved: This browser refused the write' });
  });

  it('a new persona: filed under the universe\'s first open entry, the name pruned; the name keyboard\'s rules refuse, nothing written', async () => {
    const f = fakeEdits({ personas: [record('Hawk'), record('Viper')] });
    const a = make({ session: fakeSession(), edits: f.edits });
    a.open('persona');
    await flush();
    expect(okList(a).create).toEqual({ kind: 'ready', host: 'lobby.test', port: 10075, line: 'Server: lobby.test:10075' });
    for (const [name, words] of [['   ', 'Enter a name'], ['x'.repeat(15), 'A name is 14 characters at most'], ['Say "hi"', 'A name cannot hold a double quote'], ['Hawk', 'That profile is already saved on this card']] as const) {
      expect(a.create({ name, town: '', gender: 0 }), name).toEqual({ ok: false, words });
    }
    expect(a.create({ name: 'Cobra', town: 'x'.repeat(21), gender: 0 })).toEqual({ ok: false, words: 'A home town is 20 characters at most' });
    expect(f.spies.createPersona).not.toHaveBeenCalled();
    const made1 = a.create({ name: '  Cobra  ', town: 'Reno', gender: 1 });
    expect(made1).toEqual({ ok: true, words: 'Cobra saved to card', id: ID('Cobra') });
    expect(f.spies.createPersona).toHaveBeenCalledWith({ name: 'Cobra', host: 'lobby.test', port: 10075, town: 'Reno', gender: 1 });
    expect(a.create({ name: 'Mamba', town: '', gender: 0 })).toEqual({ ok: false, words: '3 profiles saved for this server on this card' });
    expect(okList(a).create).toEqual({ kind: 'full', line: '3 profiles saved for this server on this card. Remove one to save another.' });
    f.spies.createPersona.mockImplementationOnce(() => false);
    f.state.personas = [];
    expect(a.create({ name: 'Mamba', town: '', gender: 0 })).toEqual({ ok: false, words: 'Profile not saved (the memory card refused the write)' });
  });

  it('a new persona waits while the universe is read, and is withheld with the reason when it cannot be; Try again reads it again', async () => {
    let answer!: (h: { host: string; port: number }) => void;
    const reads: (() => Promise<{ host: string; port: number }>)[] = [
      () => Promise.reject(Object.assign(new Error('universe query: HTTP 500'), {})), () => Promise.reject(new TypeError('x')),
      () => Promise.reject(new UniverseRefusal('No universe is open to connect to')), () => new Promise((r) => { answer = r; }),
    ];
    let n = 0;
    const noteDetail = vi.fn();
    const a = make({ session: fakeSession(), readHost: () => reads[n++]!(), noteDetail });
    expect(okList(a).create).toEqual({ kind: 'loading', line: 'Checking the server for this profile' });
    a.open('persona');
    await flush();
    expect(okList(a).create).toEqual({ kind: 'failed', line: 'Server unavailable.' });
    expect(noteDetail).toHaveBeenLastCalledWith({ state: 'unavailable', detail: 'universe query: HTTP 500' });
    expect(a.create({ name: 'Cobra', town: '', gender: 0 }).ok).toBe(false);
    a.retryHost();
    await flush();
    expect(okList(a).create).toEqual({ kind: 'failed', line: 'Offline.' });
    a.retryHost();
    await flush();
    expect(okList(a).create).toEqual({ kind: 'failed', line: 'No universe is open to connect to' });
    a.retryHost();
    expect(okList(a).create.kind).toBe('loading');
    answer({ host: '', port: 0 });
    await flush();
    expect(okList(a).create).toEqual({ kind: 'ready', host: '', port: 0, line: 'Server: this server' });
    expect(noteDetail).toHaveBeenLastCalledWith(null);
  });

  it('the default universe read is the page\'s service: POST /texts/universe with the original\'s query, the first open entry', async () => {
    const entry = (name: string, dns: string, port: number, universeStatus: number) => ({ status: 0, name, dns, port, description: '', universeStatus, userCount: 0, maxUsers: 0, billing: '', billingName: '', extendedInfo: '', endOfList: false });
    const calls: { url: string; body: unknown }[] = [];
    const fetchFn = (async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify({ universes: [entry('Red', 'red.test', 1, 0), entry('Open', 'open.test', 10075, 1)], news: [] }), { status: 200 });
    }) as typeof fetch;
    const a = liveProfile(notify, { session: fakeSession(), launcher: fakeLauncher(), base: BASE, fetchFn, edits: fakeEdits().edits, settings: settingsOf() });
    made.push(a);
    await flush();
    expect(calls).toEqual([]);                                            // nothing at the making
    a.open('persona');
    await flush();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toMatch(/\/texts\/universe$/);
    expect(calls[0]!.body).toEqual({ infoType: 3, characterEncoding: 2, language: 1 });
    expect(okList(a).create).toMatchObject({ kind: 'ready', host: 'open.test', port: 10075 });
  });

  it('Delete: the record removed by its key; an unknown one, and the card\'s refusal, said', async () => {
    const f = fakeEdits({ personas: [record('Hawk'), record('Viper')] });
    const onCardWrite = vi.fn();
    const forgot = router({ '/account/forget': () => new Response(null, { status: 204 }) });
    const a = make({ session: fakeSession(), edits: f.edits, onCardWrite, fetchFn: forgot.fetchFn, settings: settingsOf() });
    a.open('persona');
    await flush();
    // LATER 2355 (R3266): the lead says the sign-in goes too; the toast adds words only where it does not (the describe below).
    expect(PERSONA_WORDS.deleteLead('Hawk')).toBe('Remove Hawk from this memory card? This browser forgets its sign-in too. Your online profile stays available.');
    expect(a.remove(ID('Hawk'))).toEqual({ ok: true, words: 'Hawk removed from card' });
    expect(f.spies.deletePersona).toHaveBeenCalledWith({ host: 'lobby.test', port: 10075, name: 'Hawk' });
    expect(okList(a).rows.map((r) => r.name)).toEqual(['Viper']);
    expect(a.editor(ID('Hawk'))).toEqual({ kind: 'gone' });
    expect(onCardWrite).toHaveBeenCalledTimes(1);
    f.spies.deletePersona.mockImplementationOnce(() => false);
    expect(a.remove(ID('Viper'))).toEqual({ ok: false, words: 'Profile not removed (the memory card refused the write)' });
    expect(a.remove(ID('Nobody')).ok).toBe(false);
  });
});

/**
 * LATER 2355 (the main controller's R3266-R3268; a browser adaptation, GUARDED: sign-in and auth): Delete also forgets the
 * profile's remembered sign-in on this browser -- one `POST /account/forget` `{ name }`, the credentials included, for a
 * record of THIS page's server that no card slot still holds; never the ticket, never a sign-out. NOT SILENT: the name is
 * marked before the ask (`src/rememberForget.ts`), the 204 drops the mark, and a mark left is asked again at the next
 * contact -- the adapter's making (the launcher's next load), a session change, a Profile screen's opening -- never while a
 * sign-in is under way nor under the overlay's lock (R3268 (B)); a remembered sign-in of the name drops it (R3267).
 */
describe('LATER 2355: Delete forgets the profile\'s remembered sign-in on this browser (R3266-R3268)', () => {
  const NO_CONTENT: Answer = () => new Response(null, { status: 204 });
  const forgets = (calls: { url: string; init: RequestInit }[]) => calls.filter((c) => c.url === `${BASE}/account/forget`);
  const opened = async (a: LiveProfile): Promise<LiveProfile> => { a.open('persona'); await flush(); return a; };
  beforeEach(() => { globalThis.localStorage.clear(); });
  afterEach(() => { globalThis.localStorage.clear(); });

  it('(a) a remembered profile not signed in: removed, then ONE forget of its name, the credentials included, no bearer; no mark left', async () => {
    const f = fakeEdits({ personas: [record('Hawk', { SAVEPASSWORD: 1 }), record('Viper')] });
    const r = router({ '/account/forget': NO_CONTENT });
    const settings = settingsOf();
    const a = await opened(make({ session: fakeSession(), edits: f.edits, fetchFn: r.fetchFn, settings }));
    expect(a.remove(ID('Hawk'))).toEqual({ ok: true, words: PERSONA_WORDS.removed('Hawk') });
    expect(f.spies.deletePersona).toHaveBeenCalledWith({ host: 'lobby.test', port: 10075, name: 'Hawk' });
    await flush();
    const [ask, ...more] = forgets(r.calls);
    expect(more).toEqual([]);
    expect(ask!.init).toMatchObject({ method: 'POST', credentials: INCLUDE, cache: 'no-store', body: JSON.stringify({ name: 'Hawk' }) });
    expect(ask!.init.headers).toEqual({ 'content-type': 'application/json' });
    expect(forgetMarks(settings)).toEqual([]);
  });

  it('(b) the signed-in profile: the same one forget; the session KEPT (R3266 (1)); its ticket never sent', async () => {
    const ticket = gen('t');
    const s = fakeSession('Hawk', ticket);
    const f = fakeEdits({ personas: [record('Hawk', { SAVEPASSWORD: 1 })] });
    const r = router({ '/account/forget': NO_CONTENT });
    const a = await opened(make({ session: s, edits: f.edits, fetchFn: r.fetchFn, settings: settingsOf() }));
    expect(okList(a).rows.map((x) => x.signedIn)).toEqual([true]);
    expect(a.remove(ID('Hawk'))).toEqual({ ok: true, words: PERSONA_WORDS.removed('Hawk') });
    await flush();
    expect(forgets(r.calls)).toHaveLength(1);
    expect(JSON.stringify(forgets(r.calls)[0]!.init)).not.toContain(ticket);
    expect(s.signOut).not.toHaveBeenCalled();
    expect(s.state()).toBe('signed-in');
  });

  it('(c) nothing asked: another server\'s record, the universe unread, a record the other card still holds, a card that refuses', async () => {
    const r = router({ '/account/forget': NO_CONTENT });
    // Another server's record: its cookie, if any, is that host's (`__Host-`), not this page's central's.
    const other = fakeEdits({ personas: [record('Cobra', { HOST: 'other.test', PORT: 1 })] });
    const a = await opened(make({ session: fakeSession(), edits: other.edits, fetchFn: r.fetchFn, settings: settingsOf() }));
    expect(a.remove(ID('Cobra', 'other.test', 1))).toEqual({ ok: true, words: PERSONA_WORDS.removed('Cobra') });
    // The universe unread: whose server the record is of is not known, and the words say so.
    const unread = fakeEdits({ personas: [record('Hawk')] });
    const b = make({ session: fakeSession(), edits: unread.edits, fetchFn: r.fetchFn, settings: settingsOf(), readHost: () => new Promise<never>(() => {}) });
    b.open('persona');
    expect(b.remove(ID('Hawk'))).toEqual({ ok: true, words: PERSONA_WORDS.unchecked('Hawk') });
    // The other card slot still holds the profile (in any case: central folds ASCII case), so it is still saved here.
    const slot2 = fakeEdits({ personas: [record('HAWK')] });
    const one = fakeEdits({ personas: [record('Hawk')] });
    const both: ProfileCardEdits = { ...one.edits, atSlot: (n) => (n === 2 ? slot2.edits : one.edits) };
    const c = await opened(make({ session: fakeSession(), edits: both, fetchFn: r.fetchFn, settings: settingsOf() }));
    expect(c.remove(ID('Hawk'))).toEqual({ ok: true, words: PERSONA_WORDS.otherCard('Hawk') });
    // The card refuses the write: nothing removed, nothing forgotten.
    const refusing = fakeEdits({ personas: [record('Viper')] });
    refusing.spies.deletePersona.mockImplementationOnce(() => false);
    const d = await opened(make({ session: fakeSession(), edits: refusing.edits, fetchFn: r.fetchFn, settings: settingsOf() }));
    expect(d.remove(ID('Viper')).ok).toBe(false);
    await flush();
    expect(forgets(r.calls)).toEqual([]);
  });

  it('(d) NOT SILENT: central unanswered at the delete keeps ONE mark; the next contact forgets with no second act; the 204 drops it', async () => {
    let up = false;
    const r = router({ '/account/forget': () => (up ? new Response(null, { status: 204 }) : Promise.reject(new TypeError('offline'))) });
    const settings = settingsOf();
    const s = fakeSession();
    const f = fakeEdits({ personas: [record('Hawk'), record('Viper')] });
    const a = await opened(make({ session: s, edits: f.edits, fetchFn: r.fetchFn, settings }));
    expect(a.remove(ID('Hawk')).words).toBe(PERSONA_WORDS.removed('Hawk'));
    await flush();
    expect(forgets(r.calls)).toHaveLength(1);
    expect(forgetMarks(settings)).toEqual(['Hawk']);
    // The next contact with central: here the session's change (a sign-in of another profile, Viper).
    up = true;
    s.go('Viper', gen('t'));
    await flush();
    expect(forgets(r.calls)).toHaveLength(2);
    expect(JSON.parse(String(forgets(r.calls)[1]!.init.body))).toEqual({ name: 'Hawk' });
    expect(forgetMarks(settings)).toEqual([]);
    s.go(null);
    await flush();
    expect(forgets(r.calls)).toHaveLength(2);                          // answered: nothing more is asked
  });

  it('(e) a mark left is asked at the next load (the adapter\'s making) and at a Profile screen\'s opening; only the 204 drops it; one ask a name at a time', async () => {
    const settings = settingsOf();
    markForget('Hawk', settings);
    let status = 500;
    const r = router({ '/account/forget': () => new Response(null, { status }) });
    const a = make({ session: fakeSession(), fetchFn: r.fetchFn, settings });
    await flush();
    expect(forgets(r.calls)).toHaveLength(1);                          // at the making
    expect(forgetMarks(settings)).toEqual(['Hawk']);                   // a 500 keeps it
    status = 204;
    a.open('record');                                                  // signed out: no record read, the mark asked
    await flush();
    expect(forgets(r.calls)).toHaveLength(2);
    expect(forgetMarks(settings)).toEqual([]);
    // While one ask of a name is unanswered, another contact asks nothing more for it.
    markForget('Viper', settings);
    let answer: (x: Response) => void = () => {};
    const held = router({ '/account/forget': () => new Promise<Response>((ok) => { answer = ok; }) });
    const b = make({ session: fakeSession(), fetchFn: held.fetchFn, settings });
    await flush();
    b.open('persona');
    b.open('record');
    await flush();
    expect(forgets(held.calls)).toHaveLength(1);
    answer(new Response(null, { status: 204 }));
    await flush();
    expect(forgetMarks(settings)).toEqual([]);
  });

  it('(f) R3268 (B): nothing asked while a sign-in is under way, nor under the overlay\'s lock; the next change asks', async () => {
    const settings = settingsOf();
    markForget('Hawk', settings);
    const r = router({ '/account/forget': NO_CONTENT });
    const s = fakeSession();
    let st: SessionState = 'signing-in';
    s.state = () => st;
    make({ session: s, fetchFn: r.fetchFn, settings });
    await flush();
    expect(forgets(r.calls)).toEqual([]);                              // made while a sign-in is under way
    s.go(null);
    await flush();
    expect(forgets(r.calls)).toEqual([]);                              // a change while it still is
    st = 'signed-out';
    s.go(null);
    await flush();
    expect(forgets(r.calls)).toHaveLength(1);
    // Under the overlay's lock (a game page, where the game's own LOGIN runs, or the game holding the account): nothing
    // until it lifts.
    markForget('Viper', settings);
    let lock: PersonaLock | null = 'game';
    const b = make({ session: fakeSession(), fetchFn: r.fetchFn, settings });
    b.follow(() => lock);
    await flush();
    b.open('persona');
    await flush();
    expect(forgets(r.calls)).toHaveLength(1);
    lock = null;
    b.open('persona');
    await flush();
    expect(forgets(r.calls)).toHaveLength(2);
    expect(forgetMarks(settings)).toEqual([]);
  });

  /** A fake central with one remember chain a name, and the browser's cookie jar beside it (the cookie HttpOnly). */
  function centralWithJar() {
    const chain = new Map<string, string>([['Hawk', 'old']]);
    const jar = new Map<string, string>([['Hawk', 'old']]);
    const asked: string[] = [];
    let up = false;
    let n = 0;
    const fetchFn = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const path = String(input).replace(BASE, '');
      const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
      asked.push(path);
      const name = String(body['name']);
      if (path === '/account/forget') {
        if (!up) throw new TypeError('offline');
        // central drops only the chain the presented cookie names, and clears that cookie
        if (init.credentials === 'include' && jar.has(name) && chain.get(name) === jar.get(name)) chain.delete(name);
        jar.delete(name);
        return new Response(null, { status: 204 });
      }
      if (path === '/account/login') {
        // a remembered password sign-in begins a new chain (the shown one goes); a plain one shows and sets nothing
        if (body['savePassword'] === true && init.credentials === 'include') { const t = `new-${++n}`; chain.set(name, t); jar.set(name, t); }
        return new Response(JSON.stringify({ status: 0, ticket: gen('t') }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;
    return { chain, jar, asked, fetchFn, open: () => { up = true; } };
  }

  it('(g) R3267: the delete\'s forget fails; the player remembers that name again; central then answers: the NEW chain stays', async () => {
    const c = centralWithJar();
    const s = fakeSession();
    const f = fakeEdits({ personas: [record('Hawk', { SAVEPASSWORD: 1 })] });
    const a = await opened(make({ session: s, edits: f.edits, fetchFn: c.fetchFn, settings: pageSettings }));
    expect(a.remove(ID('Hawk')).ok).toBe(true);
    await flush();
    expect(forgetMarks()).toEqual(['Hawk']);                           // central unreachable: the mark kept
    // The player signs Hawk in again with remember-me ticked (the remember service: SVC-03a step 1).
    const remember = fetchAccountService(BASE, c.fetchFn, undefined, undefined, { credentials: INCLUDE });
    expect((await remember.login({ name: 'Hawk', password: 'pw-1' })).status).toBe(0);
    expect(forgetMarks()).toEqual([]);                                 // the newer choice wins
    // Central answers again; every next contact: the session's change, a Profile screen, the next load.
    c.open();
    s.go('Hawk', gen('t'));
    a.open('persona');
    make({ session: fakeSession(), fetchFn: c.fetchFn, settings: pageSettings });
    await flush();
    expect(c.asked.filter((p) => p === '/account/forget')).toHaveLength(1);   // only the failed one
    expect([c.chain.get('Hawk'), c.jar.get('Hawk')]).toEqual(['new-1', 'new-1']);
  });

  it('(g\') its control: a PLAIN sign-in of the name keeps the mark (the old cookie never shown), and the next contact forgets the old chain', async () => {
    const c = centralWithJar();
    const s = fakeSession();
    const f = fakeEdits({ personas: [record('Hawk', { SAVEPASSWORD: 1 })] });
    const a = await opened(make({ session: s, edits: f.edits, fetchFn: c.fetchFn, settings: pageSettings }));
    expect(a.remove(ID('Hawk')).ok).toBe(true);
    await flush();
    expect((await fetchAccountService(BASE, c.fetchFn).login({ name: 'Hawk', password: 'pw-1' })).status).toBe(0);
    expect(forgetMarks()).toEqual(['Hawk']);
    c.open();
    s.go('Hawk', gen('t'));
    await flush();
    expect(c.chain.has('Hawk')).toBe(false);
    expect(c.jar.has('Hawk')).toBe(false);
    expect(forgetMarks()).toEqual([]);
  });

  it('(h) L2 (R3275): central down, Hawk signed in and deleted (a mark); Forget this device\'s logout fails: the mark stays, and is retried later', async () => {
    let up = true;
    const asked: string[] = [];
    const fetchFn = (async (input: RequestInfo | URL) => {
      const path = String(input).replace(BASE, '');
      asked.push(path);
      if (!up) throw new TypeError('offline');
      if (path === '/account/forget') return new Response(null, { status: 204 });
      return new Response(JSON.stringify(path === '/account/login' ? { status: 0, ticket: gen('t') } : { status: 0 }), { status: 200 });
    }) as typeof fetch;
    const s = createSession(fetchAccountService(BASE, fetchFn), {
      services: { forget: fetchAccountService(BASE, fetchFn, undefined, undefined, { forget: true }) }, every: () => () => {}, after: () => () => {},
    });
    expect((await s.signIn({ name: 'Hawk', password: 'pw-1' })).ok).toBe(true);
    s.accept?.();
    const f = fakeEdits({ personas: [record('Hawk', { SAVEPASSWORD: 1 })] });
    const a = await opened(make({ session: s, edits: f.edits, fetchFn, settings: pageSettings }));
    up = false;
    expect(a.remove(ID('Hawk')).ok).toBe(true);
    await flush();
    expect(forgetMarks()).toEqual(['Hawk']);
    await s.signOut({ forget: true });
    await flush();
    expect(asked.filter((p) => p === '/account/logout')).toHaveLength(1);
    expect(forgetMarks()).toEqual(['Hawk']);                           // its logout never answered: the mark stays
    up = true;
    a.open('persona');                                                 // the next contact
    await flush();
    expect(asked.at(-1)).toBe('/account/forget');
    expect(forgetMarks()).toEqual([]);
  });

  it('(i) L1 (R3275): a mark the browser refuses to store -- the delete still asks central for that name, directly', async () => {
    const r = router({ '/account/forget': NO_CONTENT });
    const refusing = { get: (): string | null => null, set: vi.fn(() => ({ ok: false })) };
    const f = fakeEdits({ personas: [record('Hawk')] });
    const a = await opened(make({ session: fakeSession(), edits: f.edits, fetchFn: r.fetchFn, settings: refusing }));
    expect(a.remove(ID('Hawk')).ok).toBe(true);
    await flush();
    expect(refusing.set).toHaveBeenCalled();
    expect(forgets(r.calls)).toHaveLength(1);
    expect(JSON.parse(String(forgets(r.calls)[0]!.init.body))).toEqual({ name: 'Hawk' });
  });
});

describe('in the overlay: the game\'s persona, read only; the edits locked while it holds the account or a round runs (OT.R60)', () => {
  it('the game\'s persona is the session\'s (overlaySession): its card row marked, a persona the card does not hold listed first', () => {
    const f = fakeEdits({ personas: [record('Hawk'), record('Viper')] });
    const a = make({ session: fakeSession('Viper', gen('t')), edits: f.edits });
    expect(okList(a).rows.map((r) => [r.name, r.signedIn])).toEqual([['Hawk', false], ['Viper', true]]);
    expect(okList(a).signedIn).toBe('Viper');
    const b = make({ session: fakeSession('Ghost', gen('t')), edits: f.edits });
    expect(okList(b).signedIn).toBe('Ghost');
    expect(okList(b).held).toBe(false);
  });

  for (const [lock, line] of [['card', OVERLAY_LOCK_WORDS.editCard], ['game', OVERLAY_LOCK_WORDS.editGame], ['round', OVERLAY_LOCK_WORDS.editRound]] as const) {
    it(`${lock}: every edit refused with its line, nothing written; the views say it`, () => {
      const f = fakeEdits({ personas: [record('Hawk')] });
      const settings = settingsOf('Old');
      const a = make({ session: fakeSession('Hawk', gen('t')), edits: f.edits, settings });
      let now: PersonaLock | null = lock;
      a.follow(() => now);
      const refused = { ok: false, words: line };
      expect(a.setMatchName('New')).toEqual(refused);
      expect(a.setTown(ID('Hawk'), 'Austin')).toEqual(refused);
      expect(a.setGender(ID('Hawk'), 1)).toEqual(refused);
      expect(a.setPhrase('taunts', 0, 'x')).toEqual(refused);
      expect(a.create({ name: 'Cobra', town: '', gender: 0 })).toEqual(refused);
      expect(a.remove(ID('Hawk'))).toEqual(refused);
      for (const s of Object.values(f.spies)) expect(s).not.toHaveBeenCalled();
      expect(settings.set).not.toHaveBeenCalled();
      expect(a.locked()).toBe(line);
      expect(okList(a).locked).toBe(line);
      expect(okEditor(a, ID('Hawk')).locked).toBe(line);
      now = null;                                                     // followed live: the lock lifts
      expect(a.locked()).toBeNull();
      expect(a.setTown(ID('Hawk'), 'Austin').ok).toBe(true);
    });
  }
});

describe('the module', () => {
  it('names no browser storage and no DOM: the card through cardEdits, the match name through the Settings handed in', () => {
    const src = readFileSync(resolve(import.meta.dirname, '../../../src/console/adapters/profile.ts'), 'utf8')
      .split('\n').map((l) => l.replace(/\/\/.*$/, '').replace(/^\s*\*.*$/, '').replace(/`[^`]*`/g, '')).join('\n');
    expect(src).not.toMatch(/\b(localStorage|sessionStorage|indexedDB|document|HTMLElement|querySelector)\b/);
    expect(src).toMatch(/from '\.\.\/\.\.\/modern\/profile\/cardEdits'/);
    expect(src).toMatch(/from '\.\.\/\.\.\/pageStore'/);
    // The card's own storage rules (MU.R2) are unchanged: the store is the card package's, written through cardEdits only.
    expect(src).not.toMatch(/\bsetLogins\b|\bsaveLogin\b|\bsetPart\b/);
  });
});

/**
 * CX-PERSONA's review F3: a card holding the signed-in name on two servers marks only the one this page's server is
 * (its host and port, once read); before the server is read, the name alone, as before.
 */
describe('personaSignedIn: the name and, once read, the server (CX-PERSONA review F3)', () => {
  const p = (NAME: string, HOST: string, PORT: number) => ({ NAME, HOST, PORT });
  it('the server read: the name on this server only', () => {
    const here = { host: 'lobby.example', port: 10070 };
    expect(personaSignedIn(p('ALPHA', 'lobby.example', 10070), 'ALPHA', here)).toBe(true);
    expect(personaSignedIn(p('ALPHA', 'lan.example', 10070), 'ALPHA', here)).toBe(false);
    expect(personaSignedIn(p('ALPHA', 'lobby.example', 10071), 'ALPHA', here)).toBe(false);
    expect(personaSignedIn(p('BRAVO', 'lobby.example', 10070), 'ALPHA', here)).toBe(false);
  });
  it('the server not read yet, or no one signed in', () => {
    expect(personaSignedIn(p('ALPHA', 'lan.example', 10070), 'ALPHA', null)).toBe(true);
    expect(personaSignedIn(p('ALPHA', 'lobby.example', 10070), null, { host: 'lobby.example', port: 10070 })).toBe(false);
  });
});

/**
 * LUI-14 (docs/plans/2026-12-09-launcher-submenus.md, "Service record"; a browser adaptation): beside the record, the
 * record page reads, once a page open and never per row, the account places on every board and period (central
 * `GET /api/ladder/mine`, LUI-13, with the bearer: a 401 or signed out is no places and no error) and the public player
 * routes the player page reads (`/api/stats/player/<name>`, `/weapons`, `/maps`, without the bearer). Board names are the
 * leaderboard ones, map names the public names table, never a code.
 */
describe('LUI-14: the record page standing, read once a page open', () => {
  const MINE = { at: 1, boards: { score: { all: { pos: 3, total: 40 }, week: null, day: { pos: 1, total: 2 } }, kd: { all: null, week: null, day: null } } };
  const CAREER = { name: 'Hawk', kills: 30, respawnKills: 7, kd: 1.5, hsPct: 25, rating: 1234, deaths: 20, games: 4 };
  const WEAPONS = { weapons: [{ weapon: 'M4A1', kills: 3 }, { weapon: 'M4A1', kills: 2 }, { weapon: '', kills: 1 }, { weapon: 'MK23', kills: 0 }] };
  const MAPS = { maps: [{ map: 'MP2', mapName: 'FROSTFIRE', matches: 2 }, { map: 'MP5', variant: 'day', mapName: null, matches: 4 }, { map: 'MP8', mapName: null, matches: 0 }] };
  /** The standing, asserted read (not null) once, and narrowed for the reads after it. */
  const standingOf = (p: LiveProfile): RecordStanding => {
    const s = p.standing?.() ?? null;
    expect(s, 'the standing is read').not.toBeNull();
    if (!s) throw new Error('the standing is null');
    return s;
  };
  const routes = (over: Record<string, Answer> = {}) => signedIn(position(3, 40), {
    '/api/ladder/mine': json(MINE), '/api/stats/player/Hawk': json(CAREER), '/api/stats/player/Hawk/weapons': json(WEAPONS), '/api/stats/player/Hawk/maps': json(MAPS), ...over,
  });

  it('the places by board in the leaderboard order and names, the figures marked as the leaderboard keeps them, the weapons summed, the maps named', async () => {
    const r = routes();
    const ticket = gen('t');
    const a = make({ session: fakeSession('Hawk', ticket), fetchFn: r.fetchFn });
    a.open('record');
    expect(standingOf(a)).toEqual({ positions: { kind: 'loading' }, career: { kind: 'loading' }, weapons: { kind: 'loading' }, maps: { kind: 'loading' } });
    await flush();
    const mine = r.calls.find((c) => c.url === `${BASE}/api/ladder/mine`)!;
    expect([mine.init.method ?? 'GET', (mine.init.headers as Record<string, string>)['authorization'], mine.init.credentials]).toEqual(['GET', `Bearer ${ticket}`, 'omit']);
    expect(standingOf(a)).toEqual({
      positions: { kind: 'ok', value: [
        { by: 'score', label: 'Score', all: { pos: 3, total: 40 }, week: null, day: { pos: 1, total: 2 } },
        { by: 'kd', label: 'K/D', all: null, week: null, day: null },
      ] },
      career: { kind: 'ok', value: { rating: 1234, figures: [{ label: 'K/D', value: '1.50' }, { label: 'Headshot %', value: '25.0%' }, { label: 'Respawn kills', value: '7' }] } },
      weapons: { kind: 'ok', value: [{ name: 'M4A1', kills: 5 }, { name: 'Unknown', kills: 1 }] },
      maps: { kind: 'ok', value: [{ name: 'Abandoned (Day)', matches: 4 }, { name: 'Frostfire', matches: 2 }] },
    });
  });

  it('W, L and W/L lead the figures where central serves them', async () => {
    const a = make({ session: fakeSession('Hawk', gen('t')), fetchFn: routes({ '/api/stats/player/Hawk': json({ ...CAREER, wins: 3, losses: 1, wl: 3 }) }).fetchFn });
    a.open('record');
    await flush();
    const c = standingOf(a).career;
    expect(c.kind === 'ok' ? c.value?.figures.map((f) => f.label) : null).toEqual(['Wins', 'Losses', 'W/L', 'K/D', 'Headshot %', 'Respawn kills']);
  });

  it('a 401 on the places is no places and no error, and ends no session; a 500 is the launcher refusal words', async () => {
    const s = fakeSession('Hawk', gen('t'));
    const a = make({ session: s, fetchFn: routes({ '/api/ladder/mine': () => new Response(null, { status: 401 }) }).fetchFn });
    a.open('record');
    await flush();
    expect(standingOf(a).positions).toEqual({ kind: 'none' });
    expect(s.signOut).not.toHaveBeenCalled();
    const b = make({ session: fakeSession('Hawk', gen('t')), fetchFn: routes({ '/api/ladder/mine': () => new Response('{}', { status: 500 }), '/api/stats/player/Hawk/weapons': () => new Response('{}', { status: 500 }) }).fetchFn });
    b.open('record');
    await flush();
    const p = standingOf(b).positions;
    expect(p.kind).toBe('failed');
    expect(p.kind === 'failed' ? p.words : '').toBe(`${SERVER_UNAVAILABLE}.`);
    expect(standingOf(b).weapons.kind).toBe('failed');
  });

  it('no public record yet (404) is none, not a failure; an answer of another shape is a failure', async () => {
    const a = make({ session: fakeSession('Hawk', gen('t')), fetchFn: routes({ '/api/stats/player/Hawk': () => new Response('{}', { status: 404 }), '/api/ladder/mine': json({ boards: { score: { all: { pos: -1, total: 2 } } } }) }).fetchFn });
    a.open('record');
    await flush();
    expect(standingOf(a).career).toEqual({ kind: 'ok', value: null });
    expect(standingOf(a).positions.kind).toBe('failed');
  });

  it('one read a page open: opened again it asks nothing; Refresh asks once more; signed out it is null and asks nothing', async () => {
    const r = routes();
    const s = fakeSession('Hawk', gen('t'));
    const a = make({ session: s, fetchFn: r.fetchFn });
    const mines = (): number => r.calls.filter((c) => c.url === `${BASE}/api/ladder/mine`).length;
    a.open('record');
    await flush();
    a.open('record');
    await flush();
    expect(mines()).toBe(1);
    a.retry();
    await flush();
    expect(mines()).toBe(2);
    const out = router({});
    const b = make({ session: fakeSession(), fetchFn: out.fetchFn });
    b.open('record');
    await flush();
    expect(b.standing?.() ?? null).toBeNull();
    expect(out.calls).toEqual([]);
  });

  // The review finding A: signed in with no name to ask the public routes by, nothing was asked, so nothing may read as
  // an empty record (no Not on the leaderboard yet, no No kills yet): those three are unknown, the could-not-read words.
  it('signed in with no name: the three public reads are unknown (refused, its words), never an empty record; nothing asked', async () => {
    const r = routes();
    const a = make({ session: fakeSession('', gen('t')), fetchFn: r.fetchFn });
    a.open('record');
    await flush();
    const st = standingOf(a);
    for (const read of [st.career, st.weapons, st.maps]) expect(read).toEqual({ kind: 'failed', words: RECORD_UNREAD_WORDS });
    expect(r.calls.filter((c) => c.url.includes('/api/stats/'))).toEqual([]);
    expect(st.positions.kind).toBe('ok');                                  // the places are the bearer own: still asked
  });

  // The review finding B: a place past its total, or a total of 0, is not a place (no 5 of 3): the board reads unknown.
  for (const [name, place] of [['past its total', { pos: 5, total: 3 }], ['a total of 0', { pos: 1, total: 0 }], ['below 1', { pos: 0, total: 3 }]] as const) {
    it(`a place ${name} is refused as an answer of another shape`, async () => {
      const a = make({ session: fakeSession('Hawk', gen('t')), fetchFn: routes({ '/api/ladder/mine': json({ boards: { score: { all: place, week: null, day: null } } }) }).fetchFn });
      a.open('record');
      await flush();
      expect(standingOf(a).positions.kind).toBe('failed');
    });
  }

  // The review race: a read that lands after a sign-out, or after the account switched, draws nothing.
  it('a late answer after a sign-out or an account switch is not taken', async () => {
    const gate = { release: (): void => { throw new Error('no late answer is waiting'); } };
    const late = (): Promise<Response> => new Promise((ok) => { gate.release = () => { ok(json(MINE)() as Response); }; });
    let first = true;
    const other = { at: 2, boards: { kills: { all: { pos: 9, total: 9 }, week: null, day: null } } };
    const s = fakeSession('Hawk', gen('t'));
    const a = make({ session: s, fetchFn: routes({ '/api/ladder/mine': () => { if (first) { first = false; return late(); } return json(other)(); } }).fetchFn });
    a.open('record');
    await flush();
    expect(standingOf(a).positions.kind).toBe('loading');
    s.go('Viper', gen('t'));                                              // the account switched: read again for it
    await flush();
    gate.release();
    await flush();
    expect(standingOf(a).positions).toEqual({ kind: 'ok', value: [{ by: 'kills', label: 'Kills', all: { pos: 9, total: 9 }, week: null, day: null }] });
    first = true;
    const t = fakeSession('Hawk', gen('t'));
    const b = make({ session: t, fetchFn: routes({ '/api/ladder/mine': () => { if (first) { first = false; return late(); } return json(other)(); } }).fetchFn });
    b.open('record');
    await flush();
    t.go(null);                                                           // signed out before the answer
    gate.release();
    await flush();
    expect(b.standing?.() ?? null).toBeNull();
    t.go('Hawk', gen('t'));                                               // in again: a fresh read, not the old answer
    await flush();
    const p = standingOf(b).positions;
    expect(p.kind === 'ok' ? p.value.map((x) => x.by) : p.kind).toEqual(['kills']);
  });
});
