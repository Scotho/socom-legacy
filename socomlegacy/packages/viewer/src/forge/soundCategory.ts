import type { SoundBankKind } from '../soundData';

/**
 * The asset browser's Sounds category (the Forge's owner (crispy, OT.R112), 2026-12-01: "sound, similar to textures has
 * their map sounds, character sounds, etc all merge into one. split it like textures"; a browser adaptation, FG.R2): where
 * the disc keeps the sound.
 *
 * - `ambience`, `effects`, `voice`: a map's three banks in `RUN/SOUNDS/BNKSTORE.ZAR`, `<map>_am`, `<map>_fx` and
 *   `<map>_vc` (`../soundData` `SOUND_BANK_KINDS`; the load `FUN_00344450`, decomp 242785).
 * - `music`, `lines`: a name no bank holds that the streams play (`RUN/SOUNDS/VAGSTORE.ZAR`, research 124) -- a `MUS_`
 *   cue, a `^` spoken line.
 * - `weapons`: the guns' (`ZWEAPON`, `../soundData` `weaponSoundCatalog`).
 * - `other`: a name only the map's scripts play that is none of those.
 */
export const SOUND_CATEGORIES = ['ambience', 'effects', 'voice', 'music', 'lines', 'weapons', 'other'] as const;
export type SoundCategory = (typeof SOUND_CATEGORIES)[number];

export const SOUND_CATEGORY_WORDS: Readonly<Record<SoundCategory, string>> = {
  ambience: 'Ambience', effects: 'Effects', voice: 'Voices', music: 'Music', lines: 'Spoken lines', weapons: 'Weapons', other: 'Other',
};

const OF_BANK: Readonly<Record<SoundBankKind, SoundCategory>> = { am: 'ambience', fx: 'effects', vc: 'voice' };

/** A sound's category: its bank's (`bank`, where a map's bank holds it), else its stream's by its name, else other. */
export function soundCategoryOf(name: string, bank?: SoundBankKind): SoundCategory {
  if (bank) return OF_BANK[bank];
  const n = name.trim();
  if (/^MUS_/i.test(n)) return 'music';
  if (n.startsWith('^')) return 'lines';
  return 'other';
}
