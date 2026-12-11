/**
 * LATER 2047's fold (R554, the controller: "A PLAYER NEVER LOSES A LOADED DISC TO A GLANCE AT THE LEADERBOARD"): what the
 * launcher page holds that a navigation away would lose -- state kept in memory only, which neither a reload nor the
 * way back (`/online`, loaded from scratch) restores. `../../src/console/state` `pageHold` names it (null: nothing), so a
 * same-tab act (the Leaderboard row) opens a new tab instead. A browser adaptation with no original (product track).
 */
import { describe, expect, it } from 'vitest';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { createState, pageHold, pageHoldsUnsaved, type Adapters, type KeptDisc } from '../../src/console/state';
import type { DiscShareAdapter, HostView, ReceiverView, SenderView } from '../../src/discShareView';

function live(over: { disc?: 'ready' | 'reading' | 'empty' | 'error'; kept?: KeptDisc | null; extracting?: boolean } = {}) {
  const A = sampleAdapters() as Adapters;
  (A as { data: Adapters['data'] }).data = 'live';
  const d = over.disc ?? 'empty';
  A.disc = { ...A.disc, state: () => d, kept: () => over.kept ?? null, extracting: () => over.extracting ?? false };
  const S = createState(A);
  return { A, S };
}
const WHOLE: KeptDisc = { bytes: 1, backend: 'opfs', whole: true };
const PART: KeptDisc = { bytes: 1, backend: 'opfs', whole: false };

function share(o: { receiver?: ReceiverView; sender?: SenderView | null; host?: HostView }): DiscShareAdapter {
  return {
    receiver: () => o.receiver ?? { phase: 'idle' }, request() {}, cancel() {}, sender: () => o.sender ?? null,
    approve() {}, decline() {}, openSend() {}, choose: () => false, onChange: () => () => {},
    ...(o.host ? { host: () => o.host! } : {}),
  };
}

describe('pageHold: what a navigation off the launcher page would lose', () => {
  it('nothing: an empty disc, a disc kept whole in this browser, a refused one', () => {
    expect(pageHold(live().S, live().A)).toBeNull();
    const kept = live({ disc: 'ready', kept: WHOLE });
    expect(pageHold(kept.S, kept.A)).toBeNull();
    const refused = live({ disc: 'error' });
    expect(pageHold(refused.S, refused.A)).toBeNull();
    expect(pageHoldsUnsaved(kept.S, kept.A)).toBe(false);
  });

  it('the sample adapters\' disc is SAMPLE DATA, ready again at every load: nothing to lose', () => {
    const A = sampleAdapters();
    expect(A.disc.state()).toBe('ready');
    expect(pageHold(createState(A), A)).toBeNull();
  });

  it('(a) a disc chosen but not kept: ready from the disc (no extraction, or one not whole), being read, or being extracted', () => {
    for (const t of [live({ disc: 'ready' }), live({ disc: 'ready', kept: PART }), live({ disc: 'reading' }), live({ disc: 'reading', kept: WHOLE }), live({ disc: 'ready', kept: WHOLE, extracting: true })]) {
      expect(pageHold(t.S, t.A)).toBe('disc');
      expect(pageHoldsUnsaved(t.S, t.A)).toBe(true);
    }
  });

  it('(b) a launch target picked in Browse rooms (memory only: `lobbySelection`), by the state or the rooms adapter', () => {
    const t = live();
    t.S.rooms.selected = 'room:1';
    expect(pageHold(t.S, t.A)).toBe('target');
    const u = live();
    u.A.rooms.selected = () => 'game:2';
    expect(pageHold(u.S, u.A)).toBe('target');
  });

  it('(c) an invite waiting on the page\'s address (/online/lobby/<id>, or main/online with an invite)', () => {
    const t = live();
    t.A.invite = { waiting: () => '', attach: () => ({ check() {}, detach() {} }), pending: () => true };
    expect(pageHold(t.S, t.A)).toBe('invite');
    t.A.invite.pending = () => false;
    expect(pageHold(t.S, t.A)).toBeNull();
  });

  it('(d) a disc share under way: a request or a copy received, a send asked or running, a hosted share open', () => {
    for (const phase of ['requesting', 'waiting', 'paired', 'copying'] as const) {
      const t = live();
      t.A.discShare = share({ receiver: { phase } });
      expect(pageHold(t.S, t.A), phase).toBe('share');
    }
    for (const phase of ['asked', 'sending'] as const) {
      const t = live();
      t.A.discShare = share({ sender: { phase, code: 'ABCDEF' } });
      expect(pageHold(t.S, t.A), phase).toBe('share');
    }
    for (const phase of ['opening', 'open'] as const) {
      const t = live();
      t.A.discShare = share({ host: { phase, pending: [] } });
      expect(pageHold(t.S, t.A), phase).toBe('share');
    }
    // LATER 2047's last fold (the fresh delta review's note 2): a pairing link's page waiting on its extraction
    // (`needs-extract`: the address carries ?discshare=<CODE>, which the way back drops) and the sender's code entry open.
    for (const phase of ['needs-extract', 'enter'] as const) {
      const t = live();
      t.A.discShare = share({ sender: { phase, code: phase === 'enter' ? '' : 'ABCDEF' } });
      expect(pageHold(t.S, t.A), phase).toBe('share');
    }
    for (const phase of ['done', 'failed', 'declined'] as const) {
      const t = live();
      t.A.discShare = share({ sender: { phase, code: 'ABCDEF' } });
      expect(pageHold(t.S, t.A), phase).toBeNull();
    }
    // note 3: a host idle, failed or needing its extraction, with a request waiting or a copy under way (`hostBusy`).
    const asked = { id: 'r1', code: 'ABCDEF', since: 0, state: 'asked' } as const;
    const active = { id: 'r2', code: 'GHJKMN', bytes: 1, total: 2 };
    for (const phase of ['idle', 'failed', 'needs-extract'] as const) {
      for (const host of [{ phase, pending: [asked] }, { phase, pending: [], active }] as HostView[]) {
        const t = live();
        t.A.discShare = share({ host });
        expect(pageHold(t.S, t.A), `${phase} ${host.active ? 'active' : 'pending'}`).toBe('share');
      }
    }
    for (const r of ['idle', 'done', 'failed', 'declined'] as const) {
      const t = live();
      t.A.discShare = share({ receiver: { phase: r }, sender: { phase: 'done', code: 'ABCDEF' }, host: { phase: 'idle', pending: [] } });
      expect(pageHold(t.S, t.A), r).toBeNull();
    }
  });

  it('an unsaved loadout (the `beforeunload` guard\'s own rule, `../history` `loadoutUnsaved`): no browser prompt is met', () => {
    const t = live();
    t.S.screen = 'loadout';
    let dirty = true;
    t.A.loadouts = { editor: () => ({ kind: 'ok', dirty }) } as unknown as NonNullable<Adapters['loadouts']>;
    expect(pageHold(t.S, t.A)).toBe('loadout');
    dirty = false;
    expect(pageHold(t.S, t.A)).toBeNull();
  });

  it('a sign-in half typed or being answered; a START under way; a MODS import or removal running', () => {
    const t = live();
    t.S.overlay = 'signin';
    t.S.si.text = 'pa';
    expect(pageHold(t.S, t.A)).toBe('signin');
    t.S.si.text = '';
    t.S.si.busy = true;
    expect(pageHold(t.S, t.A)).toBe('signin');
    const s = live();
    s.S.start = 'arming';
    expect(pageHold(s.S, s.A)).toBe('launch');
    const m = live();
    m.A.mods = { view: () => ({ busy: { words: 'Importing', progress: 0.5 } }) } as unknown as NonNullable<Adapters['mods']>;
    expect(pageHold(m.S, m.A)).toBe('mods');
  });

  // The Codex review's FAIL at e3b83af242 (high): a signed-in session the next load cannot sign in again -- Remember me
  // unticked, or a browser that remembers nothing -- is closed at `pagehide` (`../../src/modern/session` `pageSession`),
  // and only the load's quick sign-in restores one (`../../src/console/adapters/session` `quickPersona`). The adapter
  // answers `restores()`; the live end-to-end pin is `./persist.test.ts`.
  it('(e) a signed-in session the next load cannot restore: \'session\'; one it restores, a signed-out one, the sample\'s: nothing', () => {
    const at = (signedIn: boolean, restores?: boolean) => {
      const t = live();
      t.A.session = { ...t.A.session, signedIn: () => signedIn, ...(restores === undefined ? {} : { restores: () => restores }) };
      return pageHold(t.S, t.A);
    };
    expect(at(true, false)).toBe('session');                         // (a) Remember me unticked; (b) nothing remembered
    expect(at(true, true)).toBeNull();                               // (c) the persona the next load signs in again
    expect(at(false, false)).toBeNull();                             // (d) signed out
    expect(at(true)).toBeNull();                                     // the sample adapters' session: SAMPLE DATA
  });
});
