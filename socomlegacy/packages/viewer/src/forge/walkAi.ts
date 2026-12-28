import type { AiMaps } from '@s2u/scene';
import type { GroundData } from '../mover';
import { withGroundHeights } from './floorAi';

/**
 * BODY-SHADE (`../bodyShade`; research 200 section 9): the AI maps the Forge's own walk shades its body from -- the ACTIVE
 * LAYOUT's, never those of the archive that only lent the SEAL (a mission's base takes a multiplayer map's body).
 * - A disc map's base: its own AI maps with the layout's painted soil (`painted`, the page's `paintedAiNow`); soil is not
 *   shade, so the shade is the disc's. Pieces placed on the map cast none into the grid: the AI tool's shade is baked, and the
 *   Forge bakes none.
 * - A blank floor: the Forge's own grid (`./floorAi`, a browser adaptation) stood on the layout's hull. It carries NO SHADE
 *   in any cell -- none is invented -- so the walk there is at full light everywhere, as before.
 * - An authored map's base (`../packs/content/map`): the AI maps the map itself brings, if any, as they are (its
 *   navigation, which has no shade to give: `contentMapAi`; full light).
 * - No base, or a map without AI maps: null, full light.
 */
export function walkAi(kind: 'map' | 'blank' | 'content' | null, painted: AiMaps | null, ground: GroundData | null): AiMaps | null {
  if (!kind || !painted) return null;
  if (kind !== 'blank' || !ground) return painted;
  if (stood?.of !== painted || stood.ground !== ground) stood = { of: painted, ground, ai: withGroundHeights(painted, ground) };
  return stood.ai;
}
/** The last floor stood on its hull: asked once a frame, made once a change. */
let stood: { of: AiMaps; ground: GroundData; ai: AiMaps } | null = null;
