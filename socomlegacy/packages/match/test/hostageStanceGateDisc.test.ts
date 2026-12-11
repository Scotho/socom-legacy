import { describe, expect, it } from 'vitest';
import { parseRdr, rdrGet, Zar, type RdrNode } from '@s2u/archive';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { ESCORTEE_ANIM_SET_READING, STANCE_GATE_ACTIONS_READING, STANCE_GATE_SETS_READING } from '../src/hostageStanceGate';

/**
 * HOSTAGE-START-POSE (research 238 s9; simulation track, reading, pending review): `STANCE_GATE_SETS_READING` against
 * the disc. `RUN/READERC.ZAR` `animset.rdr`, through `@s2u/archive`'s `Zar` and `parseRdr` over the tracked fixture
 * (the read `roomPickups.test.ts` NU-5 makes): each transcribed set's `include` list, its `anim_set_anims` count, and
 * which of the gate's three actions (0x12 `Crouch`, 0x54 `Pistol crouch`, 0x1a `Prone`) its own entries name. Dev-disc
 * evidence on fixture data; skipped without the fixture.
 */

const READERC = fixture('RUN/READERC.ZAR');

interface DiscSet { readonly include: string[]; readonly types: string[] }

/** The sets as the disc holds them, by `anim_set_name`, in file order. */
function discSets(bytes: Uint8Array): Map<string, DiscSet> {
  const zar = Zar.parse(bytes);
  const flat = (n: RdrNode): RdrNode[] => (Array.isArray(n) && n.length === 1 && Array.isArray(n[0]) ? flat(n[0]) : n as RdrNode[]);
  const strings = (v: RdrNode | undefined): string[] => (v === undefined ? [] : typeof v === 'string' ? [v] : v.map(String));
  const out = new Map<string, DiscSet>();
  for (const set of flat(parseRdr(zar.data(zar.find('animset.rdr')!)))) {
    const anims = rdrGet(set, 'anim_set_anims');
    // `rdrGet` unwraps a one-element value list: a set of one entry comes back as that entry's record.
    const rows = anims === undefined ? [] : Array.isArray(anims) && anims.every(Array.isArray) ? anims : [anims];
    out.set(String(rdrGet(set, 'anim_set_name')), {
      include: strings(rdrGet(set, 'include')),
      types: rows.map((a) => String(rdrGet(a, 'type_name'))),
    });
  }
  return out;
}

describe.skipIf(!READERC)(`HOSTAGE-START-POSE: STANCE_GATE_SETS_READING against animset.rdr${READERC ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  const disc = READERC ? discSets(READERC) : new Map<string, DiscSet>();
  const three = Object.values(STANCE_GATE_ACTIONS_READING);

  it('the file holds 18 sets; the transcription covers seven of them', () => {
    expect(disc.size).toBe(18);
    for (const name of Object.keys(STANCE_GATE_SETS_READING)) expect(disc.has(name), name).toBe(true);
  });

  it('each transcribed set: its include list, its entry count, and the three actions its own entries name', () => {
    for (const [name, set] of Object.entries(STANCE_GATE_SETS_READING)) {
      const d = disc.get(name)!;
      expect(set.include.map((i) => i.name), `${name} include`).toEqual(d.include);
      expect(set.entries, `${name} entries`).toBe(d.types.length);
      expect(three.filter((t) => set.types.includes(t)), `${name} actions`).toEqual(three.filter((t) => d.types.includes(t)));
    }
  });

  it("the escortee's set (No_weapon) is transcribed whole: its ten entries in the file's order", () => {
    expect(ESCORTEE_ANIM_SET_READING.types).toEqual(disc.get('No_weapon anim set')!.types);
  });
});
