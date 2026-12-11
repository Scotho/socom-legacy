import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * LATER 2031's fold (the fresh review of agent/page-kind 2dfbc9514f, SHOULD-FIX 1 and NOTE 3; an instrument with no
 * original, the product track): who names which page kind in its hello. Source-text pins, since neither the test room's
 * page (`src/main.ts`) nor the Forge's NPC seats (`src/forge/npcs.ts`) can be mounted in a unit test:
 * - the test room never runs the Lite engine (its NetPage never loads it), so its deps pass `pageKind: () => 'standard'`;
 * - a Forge NPC is a NetClient in the page but not a player's page, so it names none (`pageKind: () => undefined`).
 */
const src = (f: string): string => readFileSync(resolve(__dirname, '../src', f), 'utf-8');

describe("LATER 2031: the hello's page kind, by who sends it", () => {
  it("the test room's match deps carry pageKind: () => 'standard'", () => {
    const main = src('main.ts');
    const at = main.indexOf('const deps = matchNetDeps({');
    expect(at).toBeGreaterThan(-1);
    const end = main.indexOf('\n  });', at);
    expect(main.slice(at, end)).toContain("pageKind: () => 'standard'");
  });

  it("a Forge NPC's NetClient names no page kind: pageKind: () => undefined", () => {
    const npcs = src('forge/npcs.ts');
    const at = npcs.indexOf('this.client = new NetClient({');
    expect(at).toBeGreaterThan(-1);
    expect(npcs.slice(at, npcs.indexOf('}, this.walk);', at))).toContain('pageKind: () => undefined');
  });
});
