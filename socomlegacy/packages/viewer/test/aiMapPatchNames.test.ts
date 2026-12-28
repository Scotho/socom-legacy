import { describe, expect, it } from 'vitest';
import { AI_MAP_PATCH_NOT_APPLIED_PLACEHOLDER, aiMapPatchOf } from '@s2u/scene';
import { stemOf } from '../src/simMap';

/**
 * AI-MAP-R0004-LOAD-PATCH (research 75 section 12): the name each loader of a played map's AI maps passes to
 * `readAiMaps` selects r0004's branch (`FUN_00198b80`, a whole-string compare without case). A wrong-shaped name would
 * silently apply nothing, so each caller's real form is held here:
 * - the room and the match server (`simMapFromBytes`, its doors): `stemOf(path)`, the server's path `RUN/<UPPER>.ZDB`
 *   (match `server.ts` `parse`), the Forge's `RUN/<key>.ZDB`;
 * - the page (`loadMap`: slots, `LoadedMap.ai`, the tactical map, the doors): its own `stemOf`, the same expression
 *   (`loadMap.ts` ~:481), on the worker's request path;
 * - the Forge's lent escortee (match `forgeSimMap.ts` `lentEscortee`): the placed hostage's `source`, upper-cased.
 */
describe('the names the AI-map loaders pass select r0004\'s branch', () => {
  it('stemOf of MP81\'s path, upper- or lower-case, selects mp81; a path\'s extension or folder does not leak in', () => {
    for (const path of ['RUN/MP81.ZDB', 'RUN/mp81.zdb', 'MP81.ZDB', 'some/where/RUN/MP81.ZDB']) {
      expect(stemOf(path), path).toBe('MP81');
      expect(aiMapPatchOf(stemOf(path)), path).toBe('mp81');
    }
  });
  it('the two held maps\' stems select only a held branch (AI_MAP_PATCH_NOT_APPLIED_PLACEHOLDER, R2375); MP82\'s, MP11\'s, MP10\'s and MP73\'s select their applied ones', () => {
    for (const stem of ['MP52', 'MP71']) {
      const id = aiMapPatchOf(stemOf(`RUN/${stem}.ZDB`));
      expect(id, stem).not.toBeNull();
      expect(AI_MAP_PATCH_NOT_APPLIED_PLACEHOLDER, stem).toContain(id);
    }
    for (const path of ['RUN/MP82.ZDB', 'RUN/mp82.zdb']) expect(aiMapPatchOf(stemOf(path)), path).toBe('mp82');
    for (const path of ['RUN/MP11.ZDB', 'RUN/mp11.zdb']) expect(aiMapPatchOf(stemOf(path)), path).toBe('mp11');
    for (const path of ['RUN/MP10.ZDB', 'RUN/mp10.zdb']) expect(aiMapPatchOf(stemOf(path)), path).toBe('mp10');
    for (const path of ['RUN/MP73.ZDB', 'RUN/mp73.zdb']) expect(aiMapPatchOf(stemOf(path)), path).toBe('mp73');
    for (const id of ['mp81', 'mp82', 'mp11', 'mp10', 'mp73'] as const) expect(AI_MAP_PATCH_NOT_APPLIED_PLACEHOLDER).not.toContain(id);
  });
  it('the Forge\'s hostage source upper-cased, and the plain stems, select it too; other maps select nothing', () => {
    for (const source of ['mp81', 'Mp81', 'MP81']) expect(aiMapPatchOf(source.toUpperCase())).toBe('mp81');
    for (const stem of ['MP2', 'MP6', 'MP72', 'MP8', 'MP1']) expect(aiMapPatchOf(stemOf(`RUN/${stem}.ZDB`)), stem).toBeNull();
  });
});
