/**
 * FIRST-LOAD-VEIL (LATER 3151; the owner, 2026-12-21: "a brief and mor eintentional first load of the web ui, maybe a
 * permant loading spin bundled into a soft fade in because as things are the first load gets all assets on the screen
 * unpositionined and snap jaringly", "i.e new account or press xbox menu"). What a page of the web UI waits for before it
 * is shown the first time, and the launcher page's own veil over that wait. A browser adaptation with no original
 * (OT.R28, product track): nothing of the game reads it.
 *
 * - `whenFirstLayoutSettled`: the sheets the drawing needs in, then the fonts it asks for when it is laid out with them.
 *   What the page knows, never a length of time, and never a count of frames: the launcher's first frames are its slowest
 *   (counting them held a returning player some 400 ms from a page that had everything). A limit ends the wait
 *   whatever is still missing.
 * - `liftFirstLoadVeil`: the launcher's veil. It is the page's own markup and inline rules (`../index.html`), so it stands
 *   from the first paint, before any script, and those rules also lift it if no script ever comes. A visit that fetched
 *   the page sees it fade; a returning one, its files in the browser's cache, loses it with the launcher's first drawing.
 * - The overlay's first open waits on the same thing (`./modern/overlay`), under the open's own fade.
 */

/** The veil's element in `../index.html`. */
export const FIRST_LOAD_VEIL_ID = 'first-load-veil';
/**
 * How long a wait goes unmarked, ms: a spinner is for a load that is really slow, never for files that come out of the
 * cache. The launcher page counts it from its first paint, the earliest its rules can (they carry the same number).
 */
export const FIRST_LOAD_MARK_DELAY_MS_ADAPTATION = 1_000;
/** The veil's fade, ms. The page's inline rules carry the same number. */
export const FIRST_LOAD_FADE_MS_ADAPTATION = 260;
/** The longest a drawn page is held back for its look, ms: past it, it shows as it is (a font that never arrives). */
export const FIRST_LOAD_LIMIT_MS_ADAPTATION = 3_000;

/** The sheets that failed: they never have a `sheet`, and are never waited for again. */
const failed = new WeakSet<HTMLLinkElement>();
const sheetsComing = (doc: Document): HTMLLinkElement[] => [...doc.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]')]
  .filter((l) => !!l.getAttribute('href') && !l.disabled && !l.sheet && !failed.has(l));
/**
 * The faces being fetched. Asked of each face, not of the set: its `status` and `ready` change only after the browser's next
 * layout, which held a returning player's launcher up to 70 ms for fonts that were already in.
 */
function facesComing(doc: Document): FontFace[] {
  const coming: FontFace[] = [];
  (doc as Document & { fonts?: FontFaceSet }).fonts?.forEach((f) => { if (f.status === 'loading') coming.push(f); });
  return coming;
}

/** Whether a sheet or a font the document has asked for is still coming. */
export const firstLayoutPending = (doc: Document): boolean => sheetsComing(doc).length > 0 || facesComing(doc).length > 0;

/**
 * Calls `done` once `doc`'s first drawing has its look (above) -- at once when it has it already -- or at the limit; the
 * answer ends the wait without it. `sheets`: those it waits for, every one still coming by default.
 */
export function whenFirstLayoutSettled(doc: Document, done: () => void, sheets: (doc: Document) => HTMLLinkElement[] = sheetsComing): () => void {
  let over = false;
  const end = (): void => { over = true; clearTimeout(limit); };
  const finish = (): void => { if (!over) { end(); done(); } };
  const limit = setTimeout(finish, FIRST_LOAD_LIMIT_MS_ADAPTATION);
  function look(): void {
    if (over) return;
    const coming = sheets(doc);
    let left = coming.length;
    for (const l of coming) {
      const answered = (e: Event): void => {
        l.removeEventListener('load', answered);
        l.removeEventListener('error', answered);
        if (e.type === 'error') failed.add(l);
        if (--left === 0) look();
      };
      l.addEventListener('load', answered);
      l.addEventListener('error', answered);
    }
    if (left) return;
    doc.body.getBoundingClientRect();                                // laid out with them: this is what asks for the fonts
    const faces = facesComing(doc);
    if (!faces.length) { finish(); return; }
    void Promise.allSettled(faces.map((f) => f.loaded)).then(look);  // another look: the layout with them may ask for more
  }
  look();
  return end;
}

/**
 * Whether this visit fetched the page's sheets: a first one, or the first after a release. A returning visit has them from
 * the cache (nothing transferred) or was told they had not changed (an answer with no sheet in it).
 */
const fetchedThePage = (): boolean => (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
  .some((e) => /\.css(?:\?|$)/.test(e.name) && e.encodedBodySize > 0 && e.transferSize > e.encodedBodySize);

/**
 * Lifts the page's veil once the drawing under it has settled; nothing on a page that has none. `refit` measures that
 * drawing again: called when fonts came after it, just before it is shown (the page's own turn comes with the set's word).
 */
export function liftFirstLoadVeil(doc: Document, refit?: () => void): void {
  const veil = doc.getElementById(FIRST_LOAD_VEIL_ID);
  if (!veil) return;
  let late = false;
  // The page's own sheets are in before its script runs (its head links them); a link added since is a later part's.
  whenFirstLayoutSettled(doc, () => {
    if (late) refit?.();
    const spinner = veil.querySelector('.first-load-veil__mark');
    const waited = !!spinner && getComputedStyle(spinner).visibility === 'visible';
    if (!(waited || fetchedThePage()) || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { veil.remove(); return; }
    const gone = (): void => { veil.remove(); };
    veil.addEventListener('transitionend', gone);
    veil.classList.add('is-leaving');
    // The launcher's first frame can take longer than the whole fade, which begins after it: the end is the browser's to
    // say. This only makes sure of it, and the page beneath has every press meanwhile.
    setTimeout(gone, FIRST_LOAD_FADE_MS_ADAPTATION * 4);
  }, () => []);
  late = true;
}

/** Takes the veil away at once: the page is the game's from now on, or its start broke and says so. */
export function dropFirstLoadVeil(doc: Document): void { doc.getElementById(FIRST_LOAD_VEIL_ID)?.remove(); }

/** Whether the veil covers the page: there, not on its way out, and not put away by the page's own last limit. */
export function firstLoadVeilStands(doc: Document): boolean {
  const veil = doc.getElementById(FIRST_LOAD_VEIL_ID);
  return !!veil && !veil.classList.contains('is-leaving') && getComputedStyle(veil).visibility !== 'hidden';
}

/**
 * Keeps the keyboard from a page nobody can see yet: while the veil stands no key reaches it, nor the control in focus,
 * and one held as the veil lifts counts only when it is pressed again. Called before anything of the page listens for a
 * key. The browser's own keys stay its own. The pad's half is where the pad is read (`./console/input`,
 * `./console/render/replayPublic`, by `firstLoadVeilStands`); a pointer never passes the veil.
 */
export function holdKeysUnderFirstLoadVeil(doc: Document, win: Window): void {
  if (!firstLoadVeilStands(doc)) return;
  /** Pressed unseen and not let go yet. */
  const unseen = new Set<string>();
  /** A key was pressed in sight: from then on a repeat is that key's, or one of `unseen`. */
  let seen = false;
  const onKey = (ev: Event): void => {
    const e = ev as KeyboardEvent;
    const id = e.code || e.key;
    const down = e.type === 'keydown';
    const stands = firstLoadVeilStands(doc);
    const held = stands || (down ? e.repeat && (!seen || unseen.has(id)) : unseen.has(id));
    if (down && held) unseen.add(id); else unseen.delete(id);
    if (down && !held) seen = true;
    if (seen && !unseen.size) { win.removeEventListener('keydown', onKey, true); win.removeEventListener('keyup', onKey, true); }
    if (!held) return;
    e.stopImmediatePropagation();
    if (!(e.ctrlKey || e.metaKey || e.altKey || /^F\d/.test(e.key))) e.preventDefault();
  };
  win.addEventListener('keydown', onKey, true);
  win.addEventListener('keyup', onKey, true);
}
