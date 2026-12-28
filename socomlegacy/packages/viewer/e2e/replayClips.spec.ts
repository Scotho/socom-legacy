import { expect, test, type Page } from '@playwright/test';

/**
 * Browser adaptation regression: native encoders, actual audio output, no disc/account or recorder mock. The clip line
 * (`src/modern/replays/clips.ts`) is mounted as the viewer mounts it: its Clip button in the bar, its line under the band.
 */
interface ClipHarness {
  client: { serverTick(): number; rate(): number; playing(): boolean; speed(n: number): void; seek(n: number): void; toggle(): void };
  resize(width: number, height: number): void;
  /** REPLAY-CLIPS size: the pixels the picture drew each time it was asked to grow, and its pixels now. */
  grown: number[][]; picture(): number[];
  export(ranges: { start: number; end: number }[], signal: AbortSignal, height?: number): Promise<{ blob: Blob }>;
}
const harness = `<meta name="viewport" content="width=device-width,initial-scale=1"><script type="module" src="/test/browser/replayClipsHarness.ts"></script>`;
const action = (page: Page, a: string) => page.locator(`[data-clip-action="${a}"]`);
test.beforeEach(async ({ page }) => {
  await page.route('**/__replay-clip-proof', route => route.fulfill({ contentType: 'text/html', body: harness }));
  await page.goto('/__replay-clip-proof');
  await page.waitForFunction(() => 'clipHarness' in window);
  // clip mode: nothing of it is drawn until the bar's Clip button is pressed
  await expect(page.locator('[data-clip]')).toBeHidden();
  await page.locator('[data-clip-toggle]').click();
  await expect(page.locator('[data-clip]')).toBeVisible();
  await page.locator('[data-clip-size]').selectOption('0');   // As shown: the picture's own 640 x 360 (the sizes have their own case)
});

/** The playhead put at a tick, paused: where Start here and End here then mark. */
const playhead = (page: Page, tick: number) => page.evaluate(t => { const c = (window as unknown as { clipHarness: ClipHarness }).clipHarness.client; if (c.playing()) c.toggle(); c.seek(t); }, tick);
/** Eight seconds marked as a user marks them: Start here at 0, End here at 240. */
async function markEight(page: Page): Promise<void> {
  await playhead(page, 0); await action(page, 'start').click();
  await playhead(page, 240); await action(page, 'end').click();
}

async function measure(page: Page, request: { ranges?: { start: number; end: number }[]; resize?: boolean; height?: number }) {
  return page.evaluate(async request => {
    const h = (window as unknown as { clipHarness: ClipHarness }).clipHarness;
    const c = h.client;
    const before = { tick: c.serverTick(), rate: c.rate(), playing: c.playing() };
    let resize = 0;
    if (request.resize) resize = window.setTimeout(() => h.resize(800, 450), 450);
    let blob: Blob;
    try {
      // a clip the line holds is read from its preview: nothing is a file until Download is pressed
      blob = request.ranges ? (await h.export(request.ranges, new AbortController().signal, request.height)).blob
        : await (await fetch(document.querySelector<HTMLVideoElement>('video[data-clip-preview]')!.src)).blob();
    } finally { clearTimeout(resize); }
    const url = URL.createObjectURL(blob), video = document.createElement('video');
    const audio = new AudioContext();
    try {
      video.muted = true; video.src = url;
      const wait = (event: 'loadeddata' | 'seeked', act?: () => void) => new Promise<void>((resolve, reject) => {
        const finish = (error?: Error) => { clearTimeout(timer); video.removeEventListener(event, ok); video.removeEventListener('error', fail); error ? reject(error) : resolve(); };
        const ok = () => finish(); const fail = () => finish(new Error(video.error?.message ?? 'Video decoding failed'));
        const timer = setTimeout(() => finish(new Error(`Video did not reach ${event}`)), 10000);
        video.addEventListener(event, ok, { once: true }); video.addEventListener('error', fail, { once: true }); act?.();
      });
      if (video.readyState < 2) await wait('loadeddata');
      if (!Number.isFinite(video.duration)) await wait('seeked', () => { video.currentTime = 1e6; });
      const pcm = await audio.decodeAudioData(await blob.arrayBuffer()), samples = pcm.getChannelData(0);
      const surface = document.createElement('canvas'); surface.width = surface.height = 1;
      const paint = surface.getContext('2d')!, colors: number[][] = [];
      for (const time of [0.3, 1.3, 2.3, 3.3].filter(t => t < video.duration)) {
        await wait('seeked', () => { video.currentTime = time; });
        paint.drawImage(video, 0, 0, 1, 1); colors.push([...paint.getImageData(0, 0, 1, 1).data].slice(0, 3));
      }
      return { bytes: blob.size, type: blob.type, duration: video.duration, width: video.videoWidth, height: video.videoHeight,
        rms: Math.sqrt(samples.reduce((n, x) => n + x * x, 0) / samples.length), colors, before,
        after: { tick: c.serverTick(), rate: c.rate(), playing: c.playing() }, grown: [...h.grown], picture: h.picture() };
    } finally { URL.revokeObjectURL(url); video.removeAttribute('src'); video.load(); await audio.close(); }
  }, request);
}

test('the clip line: kills, marks, a playable clip with sound, Download and Delete', async ({ page }, info) => {
  // the kills are behind their button
  await expect(page.locator('[data-clip-kills-panel]')).toBeHidden();
  await page.locator('[data-clip-kills-toggle]').click();
  await expect(page.locator('[data-jump-kill]')).toHaveCount(2);
  await page.locator('[data-clip-round]').selectOption('2'); await expect(page.locator('[data-jump-kill]')).toHaveCount(1);
  await page.locator('[data-clip-round]').selectOption('');
  await page.locator('[data-clip-kills-toggle]').click(); await expect(page.locator('[data-clip-kills-panel]')).toBeHidden();
  // nothing is marked by itself, and nothing can be recorded until a stretch is
  const start = page.locator('[data-clip-handle=start]'), end = page.locator('[data-clip-handle=end]');
  await expect(page.locator('[data-clip-status]')).toHaveText('Play to where the clip should start, then press Start here.');
  await expect(action(page, 'record')).toBeDisabled(); await expect(end).toBeHidden();
  await playhead(page, 0); await action(page, 'start').click();
  await expect(page.locator('[data-clip-status]')).toContainText('Starts at 0:00'); await expect(end).toBeHidden(); await expect(action(page, 'record')).toBeDisabled();
  await playhead(page, 240); await action(page, 'end').click();
  await expect(page.locator('[data-clip-status]')).toHaveText('0:00 to 0:08 · 8 seconds');
  await expect(start).toBeVisible(); await expect(end).toBeVisible(); await expect(end).toHaveAttribute('aria-valuenow', '240');
  // the band's handles trim the marks
  await end.press('Home'); await end.press('Shift+ArrowRight');
  for (let i = 0; i < 14; i++) await end.press('ArrowRight');
  await expect(end).toHaveAttribute('aria-valuenow', '45');
  await expect(page.locator('[data-clip-status]')).toHaveText('0:00 to 0:01 · 2 seconds');
  await expect(page.locator('[data-clip] input[type=number]')).toHaveCount(0);
  // Record clip: the finished clip plays in the line, and nothing is downloaded until Download is pressed
  let downloads = 0; page.on('download', () => { downloads++; });
  await action(page, 'record').click();
  const preview = page.locator('video[data-clip-preview]');
  await expect(preview).toBeVisible({ timeout: 30000 });
  await expect.poll(() => preview.evaluate((v: HTMLVideoElement) => v.readyState >= 2 && v.muted && v.loop && v.controls)).toBe(true);
  expect(downloads).toBe(0);
  await expect(action(page, 'record')).toBeHidden(); await expect(action(page, 'start')).toBeHidden();
  // #1067 code review: the focus is handed on inside the line when the recording's button goes, not dropped on the page
  await expect(action(page, 'download')).toBeFocused();
  const clip = await measure(page, {});
  expect(clip.bytes).toBeGreaterThan(1000); expect(clip.rms).toBeGreaterThan(.01);
  expect(clip.duration).toBeGreaterThan(1.3); expect(clip.duration).toBeLessThan(1.9);
  expect([clip.width, clip.height]).toEqual([640, 360]); expect(clip.grown).toEqual([]);   // as shown: the picture's own pixels
  expect(clip.after).toEqual({ tick: 45, rate: 1, playing: false });   // the replay put back where it stood (the last trim's preview)
  // Download hands the file over under the clip's name and takes the preview away
  const pending = page.waitForEvent('download'); await action(page, 'download').click();
  const file = await pending; await file.saveAs(info.outputPath(file.suggestedFilename()));
  expect(file.suggestedFilename()).toBe('socom2-synthetic-replay-0s.mp4');
  await expect(preview).toHaveCount(0); await expect(page.locator('[data-clip-status]')).toContainText('Saved to your downloads');
  await expect(action(page, 'record')).toBeFocused();
  // the marks are kept: the stretch records again, and Delete throws that one away
  await action(page, 'record').click();
  await expect(preview).toBeVisible({ timeout: 30000 });
  await action(page, 'delete').click();
  await expect(preview).toHaveCount(0); await expect(page.locator('[data-clip-status]')).toContainText('deleted');
  await expect(end).toHaveAttribute('aria-valuenow', '45'); expect(downloads).toBe(1);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // clip mode off: the line and the marks go
  await page.locator('[data-clip-toggle]').click();
  await expect(page.locator('[data-clip]')).toBeHidden(); await expect(end).toBeHidden();
});

test('Stop ends a recording early and keeps a playable clip with sound', async ({ page }) => {
  await markEight(page);
  await action(page, 'record').click();
  await expect(page.locator('[data-clip-status]')).toContainText('Recording ·', { timeout: 30000 });
  await expect(page.locator('[data-clip-status]')).toContainText('of 0:08');
  // the bar is held but the line: the same button is Stop, and the band fills as far as it has recorded
  await expect(page.locator('[data-clip-stop]')).toHaveText('Stop'); await expect(page.locator('[data-clip-range]')).toHaveAttribute('data-recording', '');
  expect(await page.locator('[data-seek]').evaluate(e => (e as HTMLElement).inert)).toBe(true);
  await page.waitForTimeout(1500);
  expect(await page.locator('[data-clip-done]').evaluate(e => parseFloat((e as HTMLElement).style.width))).toBeGreaterThan(5);
  await page.locator('[data-clip-stop]').click();
  await expect(page.locator('video[data-clip-preview]')).toBeVisible({ timeout: 30000 });
  const clip = await measure(page, {});
  expect(clip.duration).toBeGreaterThan(0.8); expect(clip.duration).toBeLessThan(5); expect(clip.rms).toBeGreaterThan(.01);
  expect(clip.after).toEqual({ tick: 240, rate: 1, playing: false });   // the replay put back where it stood
  expect(await page.locator('[data-seek]').evaluate(e => (e as HTMLElement).inert)).toBe(false);
});

test('a clip is recorded at the size chosen: the picture drawn that large, a playable file of exactly that frame', async ({ page }) => {
  // straight through the recorder, each height in turn (one second each): the picture is 640 x 360
  for (const [height, width] of [[720, 1280], [1080, 1920], [1440, 2560]] as const) {
    const clip = await measure(page, { ranges: [{ start: 0, end: 30 }], height });
    expect([clip.width, clip.height], `${height}p`).toEqual([width, height]);
    expect(clip.type, `${height}p`).toContain('video/mp4'); expect(clip.duration).toBeGreaterThan(0.6); expect(clip.rms).toBeGreaterThan(.01);
    // asked to draw as large as the clip while it recorded: a window of the clip's height, whatever it is laid out at...
    expect(Math.abs(clip.grown.at(-1)![1]! - height), `${height}p`).toBeLessThanOrEqual(2);
    expect(clip.picture).toEqual([640, 360]);                // ...and let go after
    expect(clip.colors[0]![0]! - Math.max(clip.colors[0]![1]!, clip.colors[0]![2]!)).toBeGreaterThan(60);   // the picture, not black
  }
  // through the line: the size chosen there is the clip's, and is kept in this browser
  await page.locator('[data-clip-size]').selectOption('1080');
  await playhead(page, 0); await action(page, 'start').click();
  await playhead(page, 45); await action(page, 'end').click();
  await action(page, 'record').click();
  await expect(page.locator('video[data-clip-preview]')).toBeVisible({ timeout: 30000 });
  const clip = await measure(page, {});
  expect([clip.width, clip.height]).toEqual([1920, 1080]); expect(clip.duration).toBeGreaterThan(1.3); expect(clip.duration).toBeLessThan(1.9);
  await page.reload(); await page.waitForFunction(() => 'clipHarness' in window);
  await page.locator('[data-clip-toggle]').click();
  await expect(page.locator('[data-clip-size]')).toHaveValue('1080');
});

test('montage omits the gap and remains decodable when the source canvas resizes', async ({ page }) => {
  await page.evaluate(() => { const c = (window as unknown as { clipHarness: ClipHarness }).clipHarness.client; c.speed(2); c.seek(200); if (c.playing()) c.toggle(); });
  const movie = await measure(page, { ranges: [{ start: 0, end: 60 }, { start: 300, end: 360 }], resize: true });
  expect(movie.width).toBe(640); expect(movie.height).toBe(360);
  expect(movie.duration).toBeGreaterThan(3.7); expect(movie.duration).toBeLessThan(4.4); expect(movie.rms).toBeGreaterThan(.01);
  expect(movie.after).toEqual(movie.before); expect(movie.colors).toHaveLength(4);
  for (const [r, g, b] of movie.colors.slice(0, 2)) expect(r! - Math.max(g!, b!)).toBeGreaterThan(60);
  for (const [r, g, b] of movie.colors.slice(2)) expect(b! - Math.max(r!, g!)).toBeGreaterThan(40);
});

test('a short selection ends without waiting for the first encoder notification', async ({ page }) => {
  const clip = await measure(page, { ranges: [{ start: 0, end: 3 }] });
  expect(clip.bytes).toBeGreaterThan(500); expect(clip.duration).toBeGreaterThan(0); expect(clip.duration).toBeLessThan(.35);
  expect(clip.rms).toBeGreaterThan(.01); expect(clip.after).toEqual(clip.before);
});

test('both timeline bounds stay reachable for a one-tick clip and drag independently of the playhead', async ({ page }) => {
  const start = page.locator('[data-clip-handle=start]'), end = page.locator('[data-clip-handle=end]');
  await page.locator('[data-clip-kills-toggle]').click();    // a kill's Mark clip puts the marks around it
  await page.locator('[data-use-kill-clip]').first().click();
  await expect(page.locator('[data-clip-kills-toggle]')).toBeHidden();
  await expect(page.locator('[data-clip-time=start]')).toBeVisible();
  await expect(page.locator('[data-clip-time=end]')).toBeVisible();
  await expect(start).toHaveAttribute('aria-valuenow', '0'); await expect(end).toHaveAttribute('aria-valuenow', '150');
  await start.press('End'); await expect(start).toHaveAttribute('aria-valuenow', '149');
  for (const viewport of [{ width: 1606, height: 874 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport); await end.scrollIntoViewIfNeeded();
    const reachable = await page.evaluate(() => ['start', 'end'].map(edge => {
      const handle = document.querySelector<HTMLElement>(`[data-clip-handle=${edge}]`)!;
      const b = handle.getBoundingClientRect();
      return { width: b.width, height: b.height, top: b.top, bottom: b.bottom, hit: document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2) === handle };
    }));
    for (const target of reachable) { expect(target.width).toBeGreaterThanOrEqual(44); expect(target.height).toBeGreaterThanOrEqual(44); expect(target.hit).toBe(true); }
    expect(reachable[0]!.bottom).toBeLessThanOrEqual(reachable[1]!.top);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
  }
  const beforeEnd = await end.getAttribute('aria-valuenow'); const b = (await start.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2 - 10, b.y + b.height / 2); await page.mouse.up();
  expect(Number(await start.getAttribute('aria-valuenow'))).toBeLessThan(149); await expect(end).toHaveAttribute('aria-valuenow', beforeEnd!);
  await expect(page.locator('[data-clip] input[type=number]')).toHaveCount(0);
  // A click on a clamped edge label keeps the exact marked bound.
  await start.press('Home'); await start.click(); await expect(start).toHaveAttribute('aria-valuenow', '0');
  await end.press('End'); await end.click(); await expect(end).toHaveAttribute('aria-valuenow', '900');
  // #1067 code review: the transport's rail is not clipped by the trim layer's sheet (its hover label, its playhead knob)
  expect(await page.locator('[data-seek]').evaluate(e => getComputedStyle(e).overflowX)).toBe('visible');
  const rail = (await page.locator('[data-seek]').boundingBox())!;
  await page.mouse.click(rail.x + rail.width / 2, rail.y + rail.height / 2);
  await expect(start).toHaveAttribute('aria-valuenow', '0'); await expect(end).toHaveAttribute('aria-valuenow', '900');
  await page.locator('[data-clip-toggle]').click(); await expect(start).toBeHidden(); await expect(end).toBeHidden();
});
