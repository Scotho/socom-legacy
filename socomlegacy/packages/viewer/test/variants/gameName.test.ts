import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MAP_TABLE, MAP_VARIANTS, mapRow, variantName } from '@s2u/archive';
import { FONT_TEXT_01, textWidth } from '../../src/hudFont';
import { SCORE_LAYOUT } from '../../src/scoreboard';
import { variantGameName } from '../../src/variants/gameName';

/**
 * DAY-NAME (product track: a browser adaptation, display only -- `hudState` `setGame`'s name is `model.game.name`, the
 * scoreboard's GAME DETAILS line 2, `scoreboard` `scoreboardLayout`): a Day game's line names the variant
 * (`variantName`, `ABANDONED (DAY)`), never the night parent's name. The mode lookup (`mapRankOf`, XMAS-MAPNAME: by the archive the map is built on) keeps the parent's name.
 * The line is drawn in `font_text_01` (`FONT_TEXT_01`), which holds `(` (40) and `)` (41); every accepted variant's name
 * fits the line's 118 at scale 0.8 (`SCORE_LAYOUT.left.lines`, the 640x448 board), so `cutLine` never cuts it.
 */
const src = resolve(dirname(fileURLToPath(import.meta.url)), '../../src');
const accepted = MAP_VARIANTS.filter((v) => v.accepted);

describe('variantGameName (DAY-NAME)', () => {
  it("names a told Day variant, and the map's own name without one", () => {
    expect(variantGameName('ABANDONED', 'MP5', 'day')).toBe('ABANDONED (DAY)');
    expect(variantGameName('ABANDONED', 'MP5', undefined)).toBe('ABANDONED');
    expect(variantGameName('ABANDONED', 'MP5', null)).toBe('ABANDONED');
  });

  it("falls back to the map's name for a pair off the table", () => {
    expect(variantGameName('FROSTFIRE', 'MP2', 'day')).toBe('FROSTFIRE');
  });

  it("every accepted variant's name is in the line's font and fits the line", () => {
    const codes = new Set(FONT_TEXT_01.glyphs.map((g) => g[0]));
    const { scale, width } = SCORE_LAYOUT.left.lines;
    for (const v of accepted) {
      // the name the line draws: Frostroads' compact word (OT.R251), every Day variant's full name
      const name = variantGameName(mapRow(v.stem)!.name, v.stem, v.variant);
      expect(name, v.stem).toBe(v.variant === 'xmas' ? 'FROSTROADS' : variantName(v.stem, v.variant));
      for (const ch of name) expect(codes.has(ch.codePointAt(0)!), `${name}: ${ch}`).toBe(true);
      expect(textWidth(name, scale), name).toBeLessThanOrEqual(width);
    }
  });

  // The owner, 2026-12-20: "(by smoop) is going to have to come out. it blow past game details in the lobby". GAME DETAILS
  // prints a map's name on one line in font_text_01; every stock name fits it, so the fan map's name, as the lists name it,
  // is no wider than the widest of them (the panel's own width check, gameDetailsPopupDisc.test.ts, measures the popup).
  it('the fan map\'s name in the lists is no wider than the widest stock map name', () => {
    const { scale } = SCORE_LAYOUT.left.lines;
    const widest = Math.max(...MAP_TABLE.map((m) => textWidth(m.name, scale)));
    expect(variantName(72, 'xmas')).toBe('FROSTROADS');
    expect(textWidth(variantName(72, 'xmas')!, scale)).toBeLessThanOrEqual(widest);
  });

  it("the match's and the test room's game lines name the variant; the mode lookup keeps the parent's name", () => {
    const match = readFileSync(resolve(src, 'matchMount.ts'), 'utf8');
    // DGR A2 (OT.R137): the mode word is the room's played type's (`roomModeName`): SUPPRESSION in a respawn Desert Glory room
    expect(match).toContain("hud.setGame(variantGameName(m.name, m.archive, o.handOff?.welcome?.variant), o.gameMode ?? roomModeName(mapRankOf(m)?.mode ?? '', o.handOff?.welcome?.gameType));");
    const room = readFileSync(resolve(src, 'main.ts'), 'utf8');
    // D1 (the re-read of 73022173e5): at the map's load `net` is the previous load's client, so the line is the map's own
    // mode; the welcome's type is drawn at the loading release alone (below)
    expect(room).toContain("hud.setGame(variantGameName(map.name, map.archive, variantOf(map)?.split(' ')[1]), mapRankOf(map)?.mode ?? '');");
    expect(room).not.toContain("roomModeName(mapRankOf(map)?.mode ?? '', net?.gameType())");
  });

  it("DGR A2 (OT.R137), the review's F4: a caption drawn before the welcome is drawn again from the welcome's type", () => {
    const match = readFileSync(resolve(src, 'matchMount.ts'), 'utf8');
    expect(match).toContain("roomModeName(mapRankOf(map)?.mode ?? '', welcome.gameType)");
    const room = readFileSync(resolve(src, 'main.ts'), 'utf8');
    expect(room).toContain("roomModeName(mapRankOf(loaded)?.mode ?? '', net.gameType())");
    expect(room).toMatch(/import \{[^}]*\broomModeName\b[^}]*\} from '\.\/hudLayout'/);
  });
});
