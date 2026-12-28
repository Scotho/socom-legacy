// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseRdr, parseZdb, Zar, zdbMember } from '@s2u/archive';
import { decodeEffectProgram, parseAnimSets, throwableRecord, type EffectOp } from '@s2u/scene';

/**
 * Sandstorm piece 1 and 3 (lane MAPS, 2026-12-19; research 174 section 11): a census of every `FIRE_WEAPON` (57) on the
 * dev disc, so the decode of the whole command and the room's flying scene round change no map's round unseen.
 * Read through the repository's readers alone: each `RUN/*.ZDB`'s `MZANIM.ZAR` and `CZANIM.ZAR` (`parseAnimSets`,
 * `decodeEffectProgram`) and `RUN/ZWEAPON.ZAR`'s `zweapon.rdr` (`throwableRecord`, the weapon by its name, case aside).
 *
 * It holds one fact the room's flying branch stands on (match `src/room.ts` `sceneRound`): which disc commands name a
 * weapon whose record has a `Muzzle_Velocity` -- the only ones that fly. The command's own fields are `FUN_0025ccb0`'s
 * (D:L107186-107326): the weapon's name index at +6, the ammunition's at +5, the node at +8, the direction node at +9
 * and vector at +0x20, the flag at +10, the two floats at +0xc / +0x10.
 *
 * Off the dev disc (`SOCOM_DISC`, else `<SOCOM_PC_ROOT>/game/disc`), skipped -- and said so in the suite's title.
 */
const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? join(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => !!d && existsSync(join(d, 'RUN', 'ZWEAPON.ZAR')) && readdirSync(join(d, 'RUN')).some((f) => /\.ZDB$/i.test(f)));

type Fire = Extract<EffectOp, { op: 'fireWeapon' }>;
interface Row { map: string; member: string; anim: string; weapon: string; ammo: string; node: number; f1: number; f2: number; extra: string; speed: number | null; ownAmmo: string | null; ownIgnoresDI: boolean | null; op: Fire }

function census(disc: string): Row[] {
  const zweapon = Zar.parse(new Uint8Array(readFileSync(join(disc, 'RUN', 'ZWEAPON.ZAR'))));
  const rdr = zweapon.root.children.find((k) => k.name.toLowerCase() === 'zweapon.rdr')!;
  const script = parseRdr(zweapon.data(rdr));
  const names = new Map<string, string>();
  /** The weapon's own record (its first `AMMO_TYPES` round), the command's name tried as written, then in capitals. */
  const own = (weapon: string): { speed: number; ammo: string; ignoresDI: boolean } | null => {
    for (const cased of [weapon, weapon.toUpperCase(), names.get(weapon.toLowerCase()) ?? weapon]) {
      try { const r = throwableRecord(script, cased); return { speed: r.muzzleVelocity, ammo: r.ammo, ignoresDI: r.ignoreExplosionDI === true }; } catch { /* the next spelling */ }
    }
    return null;
  };
  const rows: Row[] = [];
  for (const file of readdirSync(join(disc, 'RUN')).filter((f) => /\.ZDB$/i.test(f)).sort()) {
    const bytes = new Uint8Array(readFileSync(join(disc, 'RUN', file)));
    const toc = parseZdb(bytes);
    for (const member of ['MZANIM.ZAR', 'CZANIM.ZAR']) {
      let anims;
      try { anims = parseAnimSets(Zar.parse(zdbMember(bytes, toc, member))).sets.flatMap((s) => s.anims); } catch { continue; }
      for (const anim of anims) {
        let program;
        try { program = decodeEffectProgram(anim); } catch { continue; }
        for (const s of program.sequences) for (const op of s.ops) {
          if (op.op !== 'fireWeapon') continue;
          const f = op as Fire & { directionNode?: number; direction?: number[]; ignoreExplosionDI?: true };
          const extra = `dirNode ${f.directionNode ?? '?'} dir ${f.direction ? f.direction.map((v) => +v.toFixed(4)).join(',') : '?'}${f.ignoreExplosionDI ? ' ignoreDI' : ''}${f.offset ? ` off ${f.offset.join(',')}` : ''}${f.atContext ? ' ctx' : ''}`;
          rows.push({ map: file.replace(/\.ZDB$/i, ''), member, anim: anim.name, weapon: f.weapon, ammo: f.ammo, node: f.node, f1: f.f1, f2: f.f2, extra, speed: own(f.weapon)?.speed ?? null, ownAmmo: own(f.weapon)?.ammo ?? null, ownIgnoresDI: own(f.weapon)?.ignoresDI ?? null, op: f });
        }
      }
    }
  }
  return rows;
}

describe.skipIf(!DISC)(`every FIRE_WEAPON on the dev disc${DISC ? '' : ' (SKIPPED: no dev disc)'}`, () => {
  it('prints the census; the only commands whose weapon flies are the campaign tank mortar and Sandstorm RPG', () => {
    const rows = census(DISC!);
    const groups = new Map<string, { maps: Set<string>; n: number }>();
    for (const r of rows) {
      const key = `${r.member} ${r.anim}: ${r.weapon} / ${r.ammo} node ${r.node} f1 ${r.f1} f2 ${r.f2} ${r.extra} speed ${r.speed}`;
      const g = groups.get(key) ?? { maps: new Set<string>(), n: 0 };
      g.maps.add(r.map); g.n++;
      groups.set(key, g);
    }
    console.log(['FIRECENSUS', `commands ${rows.length}, groups ${groups.size}`, ...[...groups].map(([k, g]) => `FIRECENSUS ${k} | x${g.n} on ${[...g.maps].join(' ')}`)].join('\n'));
    expect(rows.length).toBeGreaterThan(0);
    const weapons = [...new Set(rows.map((r) => `${r.weapon.toLowerCase()}=${r.speed}`))].sort();
    console.log(`FIRECENSUS weapons ${weapons.join(' ')}`);
    // Pinned from the run of 2026-12-19 (agent/next 6926966030 + this file; the US dev disc): six weapons, two that move.
    expect(weapons).toEqual(['artillery shell=1500', 'c4=0', 'exploding_fuel=0', 'mpbomb=0', 'rpg=400', 'satchel explosion=0']);
    // Every command whose weapon has a muzzle velocity: the campaign's tank mortar (M71, M72: not multiplayer maps) and
    // Sandstorm's two helicopter firepoints. On every other multiplayer map a scene round stands where it is fired.
    const flies = rows.filter((r) => r.speed !== 0).map((r) => `${r.map} ${r.anim} ${r.weapon} node ${r.node}`).sort();
    expect(flies).toEqual([
      'M71 tank_morter ARTILLERY SHELL node -6', 'M72 tank_morter ARTILLERY SHELL node -6',
      'MP73 airstrike RPG node 4', 'MP73 airstrike RPG node 5',
    ]);
    expect(rows.filter((r) => /^MP\d+$/.test(r.map) && r.speed !== 0).every((r) => r.map === 'MP73')).toBe(true);
  });

  it('every command names its weapon\'s own ammunition, so a round kept on the weapon\'s default record is the pair the command names', () => {
    // `FUN_0025ccb0` looks the weapon (+6) and the ammunition (+5) up apart (D:L107197-107203; scene `sceneRoundOf`); the
    // room's stationary round still takes the weapon's own record (`Room.thrown`). On this disc the two never part.
    const parted = census(DISC!).filter((r) => r.ownAmmo === null || r.ownAmmo.toLowerCase() !== r.ammo.toLowerCase())
      .map((r) => `${r.map} ${r.anim} ${r.weapon} / ${r.ammo} (own ${r.ownAmmo})`);
    expect(parted).toEqual([]);
  });

  it('the commands that force IgnoreExplosionDI (+10 bit 0), and whether their weapon\'s own record already carries it', () => {
    // `FUN_0025ccb0` D:L107318-107320 forces the round's IgnoreExplosionDI when the command's +10 bit 0 is set. The room's
    // STATIONARY round does not read the flag (it takes the weapon's own record): where the record lacks it, a blast the
    // original lets through cover is stopped by cover in the port. Printed and pinned so the gap is seen (the fresh
    // review's F3); no multiplayer map on the release list is among them.
    const forced = census(DISC!).filter((r) => r.op.ignoreExplosionDI).map((r) => `${r.map} ${r.anim} ${r.weapon} node ${r.node} own record ${r.ownIgnoresDI ? 'carries it' : 'lacks it'}`).sort();
    console.log(`FIRECENSUS forced IgnoreExplosionDI:\n${forced.join('\n')}`);
    // Pinned from the run of 2026-12-19: MP82 Guidance's strike alone, and its record lacks the flag.
    expect(forced).toEqual([
      'MP82 knockdown_everything exploding_fuel node 2 own record lacks it',
      'MP82 knockdown_everything exploding_fuel node 3 own record lacks it',
    ]);
  });

  it('MP73\'s two rocket commands whole: RPG / RPG Ammo from firepoints 4 and 5, each its own direction node, no fuse override, no flag', () => {
    const rockets = census(DISC!).filter((r) => r.map === 'MP73' && r.anim === 'airstrike').map((r) => r.op);
    expect(rockets.map((o) => [o.weapon, o.ammo, o.node, o.directionNode, o.f1, o.f2, o.offset, o.atContext, o.ignoreExplosionDI]))
      .toEqual([['RPG', 'RPG Ammo', 4, 4, -1, -1, undefined, undefined, undefined], ['RPG', 'RPG Ammo', 5, 5, -1, -1, undefined, undefined, undefined]]);
    // The vector at +0x20 as stored (f32s): the same but for x's sign; not a unit vector (the direction node's turn
    // normalises it, `FUN_00269170` D:L114345-114361).
    const [left, right] = rockets.map((o) => o.direction!);
    expect(left).toEqual([Math.fround(0.008047805167734623), Math.fround(-0.07777778059244156), Math.fround(-0.922187089920044)]);
    expect(right).toEqual([-left![0]!, left![1], left![2]]);
    expect(Math.hypot(...left!)).toBeCloseTo(0.9254961799689413, 12);
  });
});
