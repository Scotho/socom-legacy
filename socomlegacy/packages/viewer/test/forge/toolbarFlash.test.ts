import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * LATER 1986 FORGE-TOOLBAR-OLD-ROW-FLASH (#1013; the controller's order 2026-12-03T07:51Z, R456; product track, a browser
 * adaptation): on opening the Forge the old toolbar row (New, Open, Saves on it) showed for about half a second, then PR
 * #6's menu bar replaced it -- the header joined the page (`doc.body.append(top, ...)`) and the mount awaited its renderer
 * (`await createRenderer`) long before the menu bar was built. Pinned at the source (a full mount needs a renderer): the
 * menu bar is in the header, and the three old buttons off it, before the header joins the page and before the first
 * await; a menu opened before the mount is ready draws nothing (its rows read the page's later state).
 */
describe('LATER 1986: the Forge never shows the old toolbar row', () => {
  const page = readFileSync(resolve(here, '../../src/forge/page.ts'), 'utf-8');
  const at = (s: string): number => { const i = page.indexOf(s); expect(i, s).toBeGreaterThan(0); return i; };

  it('the menu bar is placed, and New / Open / Saves taken off the row, before the header joins the page', () => {
    const placed = at("top.querySelector('.fx-brand')?.after(menubar);");
    const removed = at('for (const b of [newBtn, openBtn, saveBtn]) b.remove();');
    const attached = at('doc.body.append(top, ');
    expect(placed).toBeLessThan(attached);
    expect(removed).toBeLessThan(attached);
  });

  it("and before the mount's first await (the renderer's)", () => {
    expect(at("top.querySelector('.fx-brand')?.after(menubar);")).toBeLessThan(at('await createRenderer('));
  });

  it("a menu opened before the mount is ready draws nothing; the mount says it is ready where the menus' rows can be read", () => {
    expect(page).toMatch(/summary\.addEventListener\('click', \(e\) => \{\s*e\.preventDefault\(\);\s*if \(!menusReady\) \{/);
    const ready = at('menusReady = true;');
    expect(ready, 'after the mount has declared what the rows read (the Window menu reads shell)').toBeGreaterThan(at('const geoEdits'));
  });
});

/**
 * LATER 1986, Codex's review of 7ed78ef5df (FAIL, medium): a title's click before the mount is ready was dropped and never
 * replayed -- a player's early press lost, and the spec's one click timing out on a slow renderer start. Now held, as
 * the toolbar's early button presses are (`./shell/earlyPress`): the last early-pressed title opens once ready, and the
 * menu bar says it is ready (`data-ready`), which the spec waits for.
 */
describe("LATER 1986: a title pressed before the menus are ready opens once they are", () => {
  const page = readFileSync(resolve(here, '../../src/forge/page.ts'), 'utf-8');
  const spec = readFileSync(resolve(here, '../../e2e/forgeToolbar.spec.ts'), 'utf-8');

  it('the early press is held, not dropped', () => {
    expect(page).toMatch(/if \(!menusReady\) \{ menuEarly = summary; return; \}/);
  });

  it('at ready the menu bar is marked and the held title pressed (if still on the page)', () => {
    const ready = page.indexOf('menusReady = true;');
    expect(ready).toBeGreaterThan(0);
    const after = page.slice(ready, ready + 400);
    expect(after).toContain("menubarEl.dataset['ready'] = 'true';");
    expect(after).toMatch(/const early = menuEarly as HTMLElement \| null;\s*menuEarly = null;\s*if \(early\?\.isConnected\) early\.click\(\);/);
  });

  it("the spec's open() waits for the menu bar's ready mark before any press", () => {
    expect(spec).toContain("header.fx-top nav.fx-menubar[data-ready=\"true\"]");
  });
});

/** LATER 1986, Codex's delta of 7d8542f3a4 (non-blocking): every spec's menu press waits for the ready mark, not forgeToolbar's alone. */
describe("LATER 1986: the shared menu-bar press (forgeBase's menubarRow) waits for the menus' ready mark", () => {
  it('menubarRow waits for nav.fx-menubar[data-ready="true"] after the title, before it presses', () => {
    const base = readFileSync(resolve(here, '../../e2e/forgeBase.ts'), 'utf-8');
    const fn = base.slice(base.indexOf('export async function menubarRow('));
    const title = fn.indexOf("await title.first().waitFor(");
    const ready = fn.indexOf("header.fx-top nav.fx-menubar[data-ready=\"true\"]");
    const press = fn.indexOf('await title[press]()');
    expect(title).toBeGreaterThan(0);
    expect(ready, 'the ready wait').toBeGreaterThan(title);
    expect(ready, 'before the first press').toBeLessThan(press);
  });
});
