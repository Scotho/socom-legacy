import { expect, test, type Page } from '@playwright/test';

/**
 * The public replay page's stage (`/replay/<id>`, LCM-RP; `../src/console/render/replayPublic.ts`): a PAGE FIX, product
 * track -- a browser adaptation's layout, no game behaviour. The owner's report, 2026-11-14: a replay opened from the
 * leaderboard loads the map's background sound and never plays. The viewer (`[data-cx-viewer]`) took the console's own
 * placement, `grid-row: 2; grid-column: 1` (`../src/console/console.css`, the launcher's Watch layer, whose stage grid has
 * that row). On this page its containing block is `.cx-rp-stage` -- itself a one-row grid -- so the area is the empty
 * implicit row at the stage's bottom edge: the viewer drew at 0 height, the world's frame at 0 x 0, the test room's
 * loading screen never released (the frame's frames throttled) while its ambience played, and the viewer said "Loading
 * the match's world" until its 120 s refusal.
 *
 * The three sheets the page loads (`console.css`, `replay.css`, `replayPage.css`), as the dev server serves them, over the
 * page's own stage markup (`replayPublic.ts`'s `cx-rp-stage` with the viewer mounted, `data-world="viewer"`): no disc, no
 * map, no server. The viewer must fill the stage.
 */
const SHEETS = ['/src/console/console.css', '/src/console/replay.css', '/src/console/replayPage.css'] as const;

const STAGE = `<div class="cx-rp-stage" data-replay-world data-world="viewer" data-test-stage>
  <img class="cx-rp-stage__still" data-replay-still alt="">
  <div class="cx-rp-stage__body" data-replay-slot>
    <div data-cx-viewer data-replays data-mode="viewer" role="region" aria-label="Replay viewer">
      <div class="cx-replay-host"><div class="cx-replay" tabindex="-1"><div class="mur__frame-host"></div></div></div>
    </div>
  </div>
</div>`;

test('the public replay page: the viewer fills the 16:9 stage (never the empty implicit row at its bottom edge, 0 high)', async ({ page }) => {
  // The sheets' own origin, so their relative imports resolve; Vite's `?direct` answers the CSS itself.
  await page.goto(`${SHEETS[0]}?direct`);
  for (const s of SHEETS) {
    const r = await page.request.get(`${s}?direct`);
    expect(r.ok(), `${s} served`).toBe(true);
    expect(r.headers()['content-type'] ?? '', `${s} is CSS`).toContain('css');
  }
  const links = SHEETS.map((s) => `<link rel="stylesheet" href="${s}?direct">`).join('');
  await page.setContent(`<!doctype html><html data-console data-replay-public><head>${links}</head><body>${STAGE}</body></html>`, { waitUntil: 'load' });
  // the page's sheet is in: its stage rule gives the stage its 16:9 box
  const stage = await page.locator('[data-test-stage]').boundingBox();
  expect(stage, 'the stage drawn').not.toBeNull();
  expect(stage!.height, 'the stage has its 16:9 height').toBeGreaterThan(200);
  const viewer = await page.locator('[data-cx-viewer]').boundingBox();
  expect(viewer, 'the viewer drawn').not.toBeNull();
  expect(Math.abs(viewer!.y - stage!.y), 'the viewer starts at the stage\'s top').toBeLessThanOrEqual(1);
  expect(Math.abs(viewer!.height - stage!.height), 'the viewer is the stage\'s height').toBeLessThanOrEqual(1);
  expect(Math.abs(viewer!.width - stage!.width), 'the viewer is the stage\'s width').toBeLessThanOrEqual(1);
});

/*
 * REPLAY-SPEED-CLIP (a PAGE FIX, product track: a browser adaptation's layout, nothing of the game). A player's report on
 * v0.4.41: the replay's speed control (bottom right, beside the Names control) is there at first, "until the player list is
 * showing, then it's behind it". The launcher's layer (`data-full-stage`, LUI-16: `../src/console/replay.css`) runs the
 * transport the whole width under the world and the rail, so the transport's right end -- the speed, then the Names
 * control -- lies under the roster's aside. The aside is `.cx-aside`, and the design system gives that class
 * `align-self: flex-start` (shared/ds/components.css): in the viewer's grid it is not stretched to its row, so it is as tall
 * as its list, its `overflow-y: auto` never scrolls, and a full game's list runs down past its row over the transport,
 * drawn after it. Before the list is read the aside is short and the control shows.
 *
 * Mounted as the launcher's Watch mounts it (`../src/console/adapters/replays.ts` `mountReplayWatch`, `fullStage: true`,
 * attached to the console's frame) on the live console page, with a stage whose client holds a full game's roster: 16
 * players and 4 spectators -- the DOM the view itself builds, no CSS faked. At each wide size the speed control must be
 * the top element at its own centre, inside the window, and take a click; the roster's aside stays in its row and
 * scrolls. On the phone layout the roster is its chip's dropup (closed), and the control must still be reachable. A
 * second case: a two-player list that fits keeps its look -- the aside as tall as its list, not stretched to the row.
 */
interface SpeedSeen {
  layout: string | null; inside: boolean; hit: string | null; bottom: number; H: number;
  asideBottom: number | null; transportTop: number; asideScrolls: boolean | null; asideH: number | null; asideContentH: number | null;
}

/** The launcher's viewer mounted over the console page with `players` players and `watchers` spectators in its roster. */
async function mountFullStage(page: Page, players: number, watchers: number): Promise<void> {
  await page.goto('/console');
  await expect(page.locator('#stage .cx-cat.is-current')).toHaveCount(1, { timeout: 30_000 });
  await page.evaluate(`import('/src/console/adapters/replays.ts').then((m) => {
    const roster = [];
    for (let i = 1; i <= ${players}; i++) roster.push({ id: i, name: 'PLAYER_' + i, team: i % 2 ? 'seal' : 'terrorist', role: 'player', char: 0 });
    for (let i = 1; i <= ${watchers}; i++) roster.push({ id: 100 + i, name: 'WATCHER_' + i, team: null, role: 'spectator', char: 0 });
    let tick = 0, playing = false, rate = 1;
    const header = { tickHz: 30, map: 'MP2' };
    const client = {
      state: 'open', ready: Promise.resolve(),
      segment: { header, records: [{ kind: 'header', header }], truncated: false },
      toggle: () => { playing = !playing; return playing; }, play: () => { playing = true; }, pause: () => { playing = false; },
      step: () => tick, slower: () => { rate = Math.max(0.25, rate / 2); return rate; }, faster: () => { rate = Math.min(4, rate * 2); return rate; },
      seek: (t) => { tick = t; return tick; }, seekStart: () => { tick = 0; return tick; }, seekEnd: () => { tick = 600; return tick; },
      playing: () => playing, rate: () => rate, serverTick: () => tick, span: () => ({ start: 0, end: 600 }),
      partial: () => false, ended: () => false, roster: () => roster, advance: () => {}, close: () => { client.state = 'closed'; },
      on: () => () => {}, onSeek: () => () => {},
    };
    const entry = { id: 'a1b2c3d4e5f60718', room: 'MP2/classic', map: 'MP2', rules: 'classic', startedAt: '2026-12-01T20:00:00.000Z',
      seconds: 600, players: roster.map((p) => ({ name: p.name, team: p.team })) };
    window.__speedClipWatch = m.mountReplayWatch(document, {
      id: entry.id, entry, fullStage: true, keyboard: true, notify: () => {},
      attach: (layer) => { (document.querySelector('.cx-app') ?? document.body).append(layer); },
      context: { base: location.origin, ticket: () => null, name: 'Replay' },
      stage: { open: async () => ({ client, world: 'unwired', dispose: () => {} }) },
      discReading: () => false, onClose: () => {},
    });
  })`);
  await expect(page.locator('[data-cx-viewer] [data-roster] > li')).toHaveCount(players + watchers);
  await expect(page.locator('[data-cx-viewer] .cx-replay-speed')).toHaveCount(1);
}

/** What the speed control and the roster's aside look like now; `reveal` scrolls the control into the layer's view first. */
async function seeSpeed(page: Page, reveal: boolean): Promise<SpeedSeen> {
  return page.evaluate(`(() => {
    const layer = document.querySelector('[data-cx-viewer]');
    const s = layer.querySelector('.cx-replay-speed');
    if (${reveal}) s.scrollIntoView({ block: 'nearest' });
    const b = s.getBoundingClientRect();
    const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    const aside = layer.querySelector('.cx-replay__aside');
    const shown = aside && getComputedStyle(aside).display !== 'none';
    const a = shown ? aside.getBoundingClientRect() : null;
    const list = shown ? aside.querySelector('[data-roster]').getBoundingClientRect() : null;
    const t = layer.querySelector('.cx-replay__transport').getBoundingClientRect();
    return {
      layout: layer.querySelector('.cx-replay').getAttribute('data-layout'),
      inside: hit !== null && s.contains(hit), hit: hit ? String(hit.className || hit.tagName) : null,
      bottom: b.bottom, H: innerHeight, transportTop: t.top,
      asideBottom: a ? a.bottom : null, asideScrolls: shown ? aside.scrollHeight > aside.clientHeight + 1 : null,
      asideH: a ? a.height : null, asideContentH: a && list ? list.bottom - a.top : null,
    };
  })()`) as Promise<SpeedSeen>;
}

for (const size of [{ width: 1280, height: 720 }, { width: 1920, height: 1080 }, { width: 1000, height: 800 }, { width: 390, height: 844 }]) {
  const phone = size.width <= 760;
  test(`REPLAY-SPEED-CLIP at ${size.width}x${size.height}: with a full game's roster the speed control stays on top, in the window, and takes a click`, async ({ page }) => {
    await page.setViewportSize(size);
    await mountFullStage(page, 16, 4);
    const m = await seeSpeed(page, phone);
    const say = JSON.stringify(m);
    expect(m.layout, say).toBe(phone ? 'phone' : 'wide');
    expect(m.inside, `the speed control is the top element at its centre (${say})`).toBe(true);
    expect(m.bottom, `its bottom edge inside the window (${say})`).toBeLessThanOrEqual(m.H + 0.5);
    if (!phone) {
      expect(m.asideBottom!, `the roster's aside ends above the transport (${say})`).toBeLessThanOrEqual(m.transportTop + 0.5);
      expect(m.asideScrolls, `the full list scrolls inside its aside (${say})`).toBe(true);
    }
    const value = page.locator('[data-cx-viewer] .cx-replay-speed [data-speed]');
    const before = await value.textContent();
    await page.locator('[data-cx-viewer] .cx-replay-speed [data-action="slower"]').click({ timeout: 5_000 });
    await expect(value, 'Slower took the click').not.toHaveText(before ?? '');
  });
}

test('REPLAY-SPEED-CLIP: a list that fits keeps its look -- the aside as tall as its two players, not stretched to its row', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await mountFullStage(page, 2, 0);
  const m = await seeSpeed(page, false);
  const say = JSON.stringify(m);
  expect(m.layout, say).toBe('wide');
  expect(m.inside, say).toBe(true);
  expect(m.asideScrolls, say).toBe(false);
  // the aside ends where its list and its bottom padding end (0.5rem at most 16 px here), far above the transport
  expect(m.asideH! - m.asideContentH!, say).toBeLessThanOrEqual(24);
  expect(m.asideBottom!, say).toBeLessThan(m.transportTop - 100);
});
