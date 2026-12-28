import { FONT_SPECIAL_01, FONT_TEXT_01 } from './hudFont';

/** Shared shader selector. Pass through other artwork, filter lettering (1) or controller symbols (2). */
export function crispAtlas(name: string): 0 | 1 | 2 {
  return name === FONT_TEXT_01.texture ? 1 : name === FONT_SPECIAL_01.texture ? 2 : 0;
}
