import { describe, expect, it } from 'vitest';
import { CARD_SLOT_KEYS, CardSlots, Libmc, MC_RESULT, type CardStorage } from '../src/index';

/**
 * HS-213: `Libmc.atOnce` (`@s2u/ui` CARD_SAVE_STORED_ONCE_ADAPTATION, a browser adaptation) -- several libmc commands on
 * one card run on a memory copy and stored as one write; refused, the stored card is as it was. Generated values only.
 */
class MemoryStorage implements CardStorage {
  readonly data = new Map<string, string>();
  sets = 0;
  refuse = false;
  getItem(key: string): string | null { return this.data.get(key) ?? null; }
  setItem(key: string, value: string): void {
    this.sets++;
    if (this.refuse) throw new DOMException('full', 'QuotaExceededError');
    this.data.set(key, value);
  }
}
const CREATE = 0x202;
function setup() {
  const storage = new MemoryStorage();
  const heard: string[] = [];
  const slots = new CardSlots(() => storage, (e) => heard.push(e.kind), { now: () => 1_000 });
  const mc = new Libmc(slots, { log: () => undefined, now: () => 1_000 });
  expect(mc.mkdir(0, 0, 'SAVE')).toBe(MC_RESULT.Succeed);
  expect(mc.chdir(0, 0, 'SAVE').result).toBe(MC_RESULT.Succeed);
  const put = (name: string, data: unknown): void => { mc.delete(0, 0, name); const fd = mc.open(0, 0, name, CREATE); mc.write(fd, 100, data); mc.close(fd); };
  const get = (name: string): unknown => { const f = slots.slot(1).readFile(`SAVE/${name}`); return f.ok ? f.value.data : f.failure.kind; };
  put('A', 'old');
  storage.sets = 0;
  return { storage, heard, slots, mc, put, get };
}

describe('HS-213: Libmc.atOnce', () => {
  it('the commands are answered as ever, in the current folder; one write, the revision one past; later commands go on from it', () => {
    const s = setup();
    const rev = s.slots.slot(1).info().rev as number;
    expect(s.mc.atOnce(0, () => { s.put('A', 'new'); s.put('B', 'b'); expect(s.get('A')).toBe('old'); expect(s.mc.getDir(0, 0, 'B', 1).result).toBe(1); })).toBe(true);
    expect([s.storage.sets, s.slots.slot(1).info().rev, s.get('A'), s.get('B')]).toEqual([1, rev + 1, 'new', 'b']);
    s.put('A', 'later');                                                        // no ChangedCard: this object knows its own save
    expect(s.get('A')).toBe('later');
  });
  it('a refused write: false, the stored text byte for byte as it was, the refusal reported once; the next command is no changed card', () => {
    const s = setup();
    const before = s.storage.getItem(CARD_SLOT_KEYS[0]);
    s.storage.refuse = true;
    expect(s.mc.atOnce(0, () => { s.put('A', 'new'); })).toBe(false);
    expect([s.storage.getItem(CARD_SLOT_KEYS[0]), s.heard]).toEqual([before, ['quota']]);
    s.storage.refuse = false;
    expect(s.mc.delete(0, 0, 'A')).toBe(MC_RESULT.Succeed);
  });
  it('a body that throws stores nothing', () => {
    const s = setup();
    expect(() => s.mc.atOnce(0, () => { s.put('A', 'new'); throw new Error('no'); })).toThrow('no');
    expect([s.storage.sets, s.get('A')]).toEqual([0, 'old']);
  });
  it('another tab\'s save this object has not read: ChangedCard inside, as outside, and that save is kept', () => {
    const s = setup();
    const other = s.slots.slot(1);
    expect(other.writeFile('SAVE/A', 100, 'theirs', other.info().rev).ok).toBe(true);
    let first = 0;
    s.mc.atOnce(0, () => { first = s.mc.delete(0, 0, 'A'); });
    expect([first, s.get('A')]).toEqual([MC_RESULT.ChangedCard, 'theirs']);
  });
  it('another tab\'s save between the first command and the store: false, and that save is kept', () => {
    const s = setup();
    const theirs = s.slots.slot(1);
    expect(s.mc.atOnce(0, () => { s.put('A', 'new'); expect(theirs.writeFile('SAVE/A', 100, 'theirs', theirs.info().rev).ok).toBe(true); })).toBe(false);
    expect(s.get('A')).toBe('theirs');
  });
  it('no card, a damaged record, a port that is none: nothing stored, and no refusal', () => {
    const s = setup();
    s.slots.slot(1).remove(s.slots.slot(1).info().rev);
    s.storage.data.set(CARD_SLOT_KEYS[1], 'not a record');
    s.storage.sets = 0;
    let ran = 0;
    for (const port of [0, 1, 2]) expect(s.mc.atOnce(port, () => { ran++; s.mc.delete(port, 0, 'A'); })).toBe(true);
    expect([ran, s.storage.sets, s.storage.getItem(CARD_SLOT_KEYS[1])]).toEqual([3, 0, 'not a record']);
  });
});
