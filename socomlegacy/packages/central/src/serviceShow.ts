import type { ServiceData } from './serviceStore';

/**
 * SVC-04's acceptance instrument (research 131 §4): "each operation's DB effect equals Horizon's -Show diff for the
 * same ONL-32 step, ids normalised". Both sides are brought to one view -- what our store and our Horizon's simulated
 * database (`server/seed-simulated-db.ps1 -Show`, the decrypted `DbSimulated` document) both keep -- their ids
 * renumbered by first appearance, and an operation's effect is the list of paths that changed between two views.
 *
 * Left out on purpose: the password hash (R7 keeps argon2id/scrypt, Horizon an unsalted SHA-256: MAS.cs:403), the
 * ladder (the client posts the plain 15-int form, which Horizon does not handle: research 97 §3, §4), the remember
 * tokens (ours alone), times, counters, app ids, machine ids and Horizon's wide stats. A disbanded clan leaves the view,
 * as Horizon's simulated DeleteClan removes it (DbController.cs:1588).
 */

export interface ShowAccount { id: number; name: string; friends: number[]; ignored: number[]; clanId: number | null; stats: string }
export interface ShowInvitation { id: number; targetId: number; message: string; status: number; responseMessage: string }
export interface ShowClan {
  id: number; name: string; leaderId: number; memberIds: number[]; stats: string;
  invitations: ShowInvitation[]; messages: { id: number; text: string }[];
}
export interface ShowView { accounts: ShowAccount[]; clans: ShowClan[] }

/** Our store's view. */
export function showOfStore(data: ServiceData): ShowView {
  return {
    accounts: data.accounts.map((a) => ({
      id: a.id, name: a.name, friends: [...a.friends], ignored: [...a.ignored], clanId: a.clanId, stats: a.stats,
    })),
    clans: data.clans.filter((c) => !c.disbanded).map((c) => ({
      id: c.id, name: c.name, leaderId: c.leaderId, memberIds: [...c.memberIds], stats: c.stats,
      invitations: c.invitations.map((i) => ({
        id: i.id, targetId: i.targetId, message: i.message, status: i.status, responseMessage: i.responseMessage,
      })),
      messages: c.messages.map((m) => ({ id: m.id, text: m.text })),
    })),
  };
}

type Json = Record<string, unknown>;
const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const num = (v: unknown): number => (typeof v === 'number' ? v : NaN);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * Horizon's view, from the parsed -Show print: `DbSimulated` (Accounts, Clans; DbSimulated.cs:16-17) with its
 * AccountDTO (`Friends`, `Ignored` as AccountRelationDTO, `ClanId`, `MediusStats`; Models/AccountDTO.cs) and ClanDTO
 * (`ClanLeaderAccount` and `ClanMemberAccounts` as embedded AccountDTOs, `ClanMemberInvitations`, `ClanMessages`,
 * `ClanMediusStats`, `IsDisbanded`; Models/ClanDTO.cs). A null text is the empty string.
 */
export function showOfHorizon(show: unknown): ShowView {
  const db = (show ?? {}) as Json;
  return {
    accounts: list(db['Accounts']).map((a) => ({
      id: num(a['AccountId']),
      name: str(a['AccountName']),
      friends: list(a['Friends']).map((f) => num(f['AccountId'])),
      ignored: list(a['Ignored']).map((f) => num(f['AccountId'])),
      clanId: typeof a['ClanId'] === 'number' ? a['ClanId'] : null,
      stats: str(a['MediusStats']),
    })),
    clans: list(db['Clans']).filter((c) => c['IsDisbanded'] !== true).map((c) => ({
      id: num(c['ClanId']),
      name: str(c['ClanName']),
      leaderId: num((c['ClanLeaderAccount'] as Json | null)?.['AccountId']),
      memberIds: list(c['ClanMemberAccounts']).map((m) => num(m['AccountId'])),
      stats: str(c['ClanMediusStats']),
      invitations: list(c['ClanMemberInvitations']).map((i) => ({
        id: num(i['InvitationId']), targetId: num(i['TargetAccountId']), message: str(i['Message']),
        status: num(i['ResponseStatus']), responseMessage: str(i['ResponseMessage']),
      })),
      messages: list(c['ClanMessages']).map((m) => ({ id: num(m['Id']), text: str(m['Message']) })),
    })),
  };
}

/** Renumbers every kind of id from 1 by its first appearance (accounts, clans in order; invitations and messages in
 *  clan order) and rewrites every reference, so two stores' counters never differ a comparison. */
export function normaliseIds(view: ShowView): ShowView {
  const renumber = (ids: number[]): Map<number, number> => {
    const map = new Map<number, number>();
    for (const id of ids) if (!map.has(id)) map.set(id, map.size + 1);
    return map;
  };
  const acc = renumber(view.accounts.map((a) => a.id));
  const clan = renumber(view.clans.map((c) => c.id));
  const inv = renumber(view.clans.flatMap((c) => c.invitations.map((i) => i.id)));
  const msg = renumber(view.clans.flatMap((c) => c.messages.map((m) => m.id)));
  // An id with no record (a dangling reference) maps to 0, so it shows in a comparison instead of passing.
  const a = (id: number): number => acc.get(id) ?? 0;
  const c = (id: number | null): number | null => (id === null ? null : clan.get(id) ?? 0);
  return {
    accounts: view.accounts.map((x) => ({ ...x, id: a(x.id), friends: x.friends.map(a), ignored: x.ignored.map(a), clanId: c(x.clanId) })),
    clans: view.clans.map((x) => ({
      ...x,
      id: c(x.id) ?? 0,
      leaderId: a(x.leaderId),
      memberIds: x.memberIds.map(a),
      invitations: x.invitations.map((i) => ({ ...i, id: inv.get(i.id) ?? 0, targetId: a(i.targetId) })),
      messages: x.messages.map((m) => ({ ...m, id: msg.get(m.id) ?? 0 })),
    })),
  };
}

export interface ShowChange { path: string; before: unknown; after: unknown }

/**
 * An operation's effect: every path whose value differs between two views, in a fixed order. Accounts and clans are
 * keyed by id (`accounts/<id>/<field>`, `clans/<id>/<field>`, a whole record when it appears or goes); any other value
 * is compared whole.
 */
export function diffShow(before: ShowView, after: ShowView): ShowChange[] {
  const out: ShowChange[] = [];
  const same = (x: unknown, y: unknown): boolean => JSON.stringify(x) === JSON.stringify(y);
  const table = <T extends { id: number }>(name: string, xs: T[], ys: T[]): void => {
    const was = new Map(xs.map((x) => [x.id, x]));
    const now = new Map(ys.map((y) => [y.id, y]));
    const ids = [...new Set([...was.keys(), ...now.keys()])].sort((p, q) => p - q);
    for (const id of ids) {
      const x = was.get(id);
      const y = now.get(id);
      if (!x || !y) {
        out.push({ path: `${name}/${id}`, before: x, after: y });
        continue;
      }
      for (const key of Object.keys(y) as (keyof T & string)[]) {
        if (!same(x[key], y[key])) out.push({ path: `${name}/${id}/${key}`, before: x[key], after: y[key] });
      }
    }
  };
  table('accounts', before.accounts, after.accounts);
  table('clans', before.clans, after.clans);
  return out;
}
