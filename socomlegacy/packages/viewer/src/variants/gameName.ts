import { isMapVariant, mapVariant, variantName } from '@s2u/archive';

/**
 * DAY-NAME (product track: a browser adaptation, display only; DAY.R1): the name a game's line shows -- the variant's
 * (`variantName`, `ABANDONED (DAY)`) when the game was told one, else the map's own `name`. A pair off the table, or no
 * variant, is the map's name. Read by `../matchMount` `gameLines` (the welcome's variant) and `../main` `show` (the test
 * room's switch mark); the mode lookup (`../mapOrder` `rankOf`) is never given this name, it keeps the parent's.
 */
export function variantGameName(name: string, stem: string, variant: string | null | undefined): string {
  if (!isMapVariant(variant)) return name;
  // OT.R251: the fan map's credited title is wider than the line (154 of 118 at the board's scale); its compact word
  // (`FROSTROADS`, the short form GAME DETAILS' two columns print) is the line's name. The lists keep the credit.
  if (variant === 'xmas') return mapVariant(stem, variant)?.word ?? name;
  return variantName(stem, variant) ?? name;
}
