/**
 * LATER 1795 SETTINGS-IMPORT-EXPORT (the owner, 2026-11-29; product track, a browser adaptation with no original): the
 * console's two pushed panels over `../settingsTransfer` -- the options adapter draws them as rows (`./adapters/options`):
 *
 * - **Export settings**: one checkbox (an Off / On toggle, the console's own) per broad category, every one On when the
 *   panel opens; "Mods are not included"; Generate saves the file of the checked ones (a Blob and an anchor's download).
 * - **Import settings**: Choose file (the browser's file picker; a pad's Cross is no click to the browser, so where the
 *   browser refuses the picker the row says to click it); then only the categories the file holds, every one On; Apply
 *   writes the checked ones through each setting's own rule and says what it wrote, refused and ignored. Leaving the
 *   panel writes nothing; the chosen file is forgotten when the panel opens again.
 *
 * The words are proposals for the owner's review.
 */
import {
  exportSettings, importSettings, readSettingsFile, settingsFileName, settingsFileText, TRANSFER_CATEGORIES,
  TRANSFER_EXCLUDED_WORDS, type ImportReport, type SettingsFile, type TransferCategoryId, type TransferDeps,
} from '../settingsTransfer';
import type { OptPanel, OptRow } from './state';
import { resetClanTagsCache } from '../clanTagOption';

/**
 * Review F1: the readers that keep their state (Streamer mode's masks and filters, which follow another tab's writes by
 * the `storage` event, `../streamerMode` `followOtherTabs`) told of each key an import wrote, as if another tab had
 * written it; the clan tags' kept choice forgotten. So an imported Streamer mode masks at once, with no reload.
 */
export function announceWritten(keys: readonly string[], win: Pick<Window, 'dispatchEvent'> | undefined = globalThis.window): void {
  resetClanTagsCache();
  if (!win || typeof StorageEvent !== 'function') return;
  for (const key of keys) { try { win.dispatchEvent(new StorageEvent('storage', { key })); } catch { /* one reader's fault is its own */ } }
}

/** The panels' row ids. */
export const XFER_OUT_PREFIX = 'xfer-out:';
export const XFER_IN_PREFIX = 'xfer-in:';
export const XFER_OUT_MODS_ROW = 'xfer-out-mods';
export const XFER_OUT_GENERATE_ROW = 'xfer-out-generate';
export const XFER_IN_CHOOSE_ROW = 'xfer-in-choose';
export const XFER_IN_MODS_ROW = 'xfer-in-mods';
export const XFER_IN_APPLY_ROW = 'xfer-in-apply';
export const XFER_IN_RESULT_ROW = 'xfer-in-result';

/** The largest file Import reads (a settings file is a few kilobytes). A browser adaptation. */
export const SETTINGS_FILE_MAX_BYTES_ADAPTATION = 1024 * 1024;
/** Where the browser opens no picker for a pad's press. */
export const CHOOSE_NEEDS_CLICK = 'Click Choose file with the mouse or a touch: the browser opens its file picker only for a click.';
export const NOTE = 'A file on this device. Applies now where it can; reload the launcher for the rest.';

/** How the page saves and opens a file. */
export interface TransferFiles {
  /** Saves `text` as `name`; false where the browser would not. */
  download(name: string, text: string): boolean;
  /** The chosen file's name and text; null when none was chosen; 'click' where the browser opens no picker now; 'large' past the cap. */
  choose(): Promise<{ name: string; text: string } | null | 'click' | 'large'>;
}

/** The page's: a Blob and an anchor's `download`; a file input. */
export function domTransferFiles(doc: Document | undefined = globalThis.document): TransferFiles {
  return {
    download(name, text) {
      try {
        if (!doc) return false;
        const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
        const a = doc.createElement('a');
        a.href = url; a.download = name; a.rel = 'noopener'; a.style.display = 'none';
        doc.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        return true;
      } catch { return false; }
    },
    choose() {
      const act = (globalThis.navigator as Navigator & { userActivation?: { isActive: boolean } } | undefined)?.userActivation;
      if (!doc || (act && !act.isActive)) return Promise.resolve('click');
      return new Promise((resolve) => {
        const input = doc.createElement('input');
        input.type = 'file'; input.accept = '.json,application/json'; input.style.display = 'none';
        const done = (v: { name: string; text: string } | null | 'large'): void => { input.remove(); resolve(v); };
        input.addEventListener('change', () => {
          const f = input.files?.[0];
          if (!f) { done(null); return; }
          if (f.size > SETTINGS_FILE_MAX_BYTES_ADAPTATION) { done('large'); return; }
          f.text().then((text) => done({ name: f.name, text }), () => done(null));
        }, { once: true });
        input.addEventListener('cancel', () => done(null), { once: true });
        doc.body.append(input);
        input.click();
      });
    },
  };
}

/** A row the options adapter draws (its `Spec`'s shape). */
export interface TransferSpec {
  row: Omit<OptRow, 'values' | 'def' | 'locked' | 'warn'>;
  values(): readonly string[];
  get(): number | undefined;
  def(): number | undefined;
  lock(): string | undefined;
  set(i: number): boolean;
}

export interface TransferPanels {
  /** The panel's rows, or null for another panel. */
  rows(id: OptPanel): TransferSpec[] | null;
  /** Every row of both panels (the adapter finds a row's value and write by its id). */
  all(): TransferSpec[];
  /** A panel pushed: Export all checked again; Import's file forgotten. */
  opened(id: OptPanel): void;
  /** A row's Cross: the toast's words, or undefined where the row is not one of these. */
  action(id: string): Promise<string | null> | undefined;
}

const OFF_ON = ['Off', 'On'] as const;
const LABELS = new Map(TRANSFER_CATEGORIES.map((c) => [c.id, c]));

export function settingsTransferPanels(notify: () => void, deps: { transfer: () => TransferDeps; files: TransferFiles; now?: () => Date; announce?: (keys: readonly string[]) => void }): TransferPanels {
  const out = new Set<TransferCategoryId>(TRANSFER_CATEGORIES.map((c) => c.id));
  let file: { name: string; file: SettingsFile; categories: TransferCategoryId[]; unknown: string[]; checked: Set<TransferCategoryId> } | null = null;
  let error = '';
  let result: ImportReport | null = null;

  const blank = (row: TransferSpec['row'], lock: () => string | undefined = () => undefined): TransferSpec => ({ row, values: () => [], get: () => undefined, def: () => undefined, lock, set: () => false });
  const box = (prefix: string, id: TransferCategoryId, held: () => Set<TransferCategoryId> | null): TransferSpec => ({
    row: { id: prefix + id, label: LABELS.get(id)?.label ?? id, about: LABELS.get(id)?.about ?? '', note: prefix === XFER_OUT_PREFIX ? 'Checked categories go in the file.' : 'Checked categories are written on Apply.' },
    values: () => OFF_ON, get: () => (held()?.has(id) ? 1 : 0), def: () => 1, lock: () => undefined,
    set: (i) => { const s = held(); if (!s) return false; if (i === 1) s.add(id); else s.delete(id); return true; },
  });

  const exportRows = (): TransferSpec[] => [
    ...TRANSFER_CATEGORIES.map((c) => box(XFER_OUT_PREFIX, c.id, () => out)),
    blank({ id: XFER_OUT_MODS_ROW, label: 'Mods are not included', info: { value: 'Not in the file' }, about: TRANSFER_EXCLUDED_WORDS, note: '' }),
    blank({ id: XFER_OUT_GENERATE_ROW, label: 'Generate', action: 'Generate', tone: 'primary', hint: 'Saves a .json file of the checked categories', about: 'Saves the checked categories as one .json file in your downloads, to import on another device or browser. Only setting values: no account, password or personal details.', note: NOTE },
      () => (out.size === 0 ? 'Check a category' : undefined)),
  ];
  const importRows = (): TransferSpec[] => [
    blank({ id: XFER_IN_CHOOSE_ROW, label: 'Choose file', action: file ? 'Choose another' : 'Choose file', ...(file ? {} : { tone: 'primary' as const }),
      hint: file ? `${file.name}: ${file.categories.length} ${file.categories.length === 1 ? 'category' : 'categories'}` : error || 'A .json file made by Export settings',
      about: `Opens your files to pick a settings file. ${CHOOSE_NEEDS_CLICK}`, note: 'Nothing is written until Apply.' }),
    ...(file ? file.categories.map((id) => box(XFER_IN_PREFIX, id, () => file?.checked ?? null)) : []),
    ...(file ? [blank({ id: XFER_IN_MODS_ROW, label: 'Mods are not changed', info: { value: 'Not imported' }, about: `${TRANSFER_EXCLUDED_WORDS}${file.unknown.length ? ` This file also names parts this launcher does not know (${file.unknown.join(', ')}); they are left alone.` : ''}`, note: '' })] : []),
    ...(file ? [blank({ id: XFER_IN_APPLY_ROW, label: 'Apply', action: 'Apply', tone: 'primary', hint: 'Writes the checked categories', about: 'Writes the checked categories from the file over this browser’s settings and your memory card’s. The unchecked ones are left as they are.', note: NOTE },
      () => (file && file.checked.size === 0 ? 'Check a category' : undefined))] : []),
    ...(result ? [blank({ id: XFER_IN_RESULT_ROW, label: 'Last import', info: { value: `${result.applied} written`, tone: result.refused.length ? 'warn' as const : 'good' as const },
      about: [`${result.applied} settings written.`, result.refused.length ? `Not taken (a value the setting does not accept, or the memory card could not be written): ${result.refused.join(', ')}.` : '', result.ignored.length ? `Ignored (not a setting this launcher imports): ${result.ignored.join(', ')}.` : ''].filter(Boolean).join(' '), note: '' })] : []),
  ];

  return {
    rows: (id) => (id === 'settings-export' ? exportRows() : id === 'settings-import' ? importRows() : null),
    all: () => [...exportRows(), ...importRows()],
    opened(id) {
      if (id === 'settings-export') for (const c of TRANSFER_CATEGORIES) out.add(c.id);
      if (id === 'settings-import') { file = null; error = ''; result = null; }
    },
    action(id) {
      if (id === XFER_OUT_GENERATE_ROW) {
        if (out.size === 0) return Promise.resolve(null);
        const now = deps.now?.() ?? new Date();
        const name = settingsFileName(now);
        const saved = deps.files.download(name, settingsFileText(exportSettings(deps.transfer(), [...out], now)));
        return Promise.resolve(saved ? `Settings saved: ${name}` : 'This browser could not save the file');
      }
      if (id === XFER_IN_CHOOSE_ROW) {
        return deps.files.choose().then((picked) => {
          if (picked === null) return null;
          if (picked === 'click') return CHOOSE_NEEDS_CLICK;
          result = null;
          if (picked === 'large') { file = null; error = 'That file is too large to be a settings file.'; notify(); return error; }
          const r = readSettingsFile(picked.text);
          if (!r.ok) { file = null; error = r.error; notify(); return r.error; }
          error = '';
          file = { name: picked.name, file: r.file, categories: r.categories, unknown: r.unknownCategories, checked: new Set(r.categories) };
          notify();
          return `${picked.name}: choose what to import, then Apply`;
        });
      }
      if (id === XFER_IN_APPLY_ROW) {
        if (!file || file.checked.size === 0) return Promise.resolve(null);
        result = importSettings(deps.transfer(), file.file, [...file.checked]);
        (deps.announce ?? announceWritten)(result.written);
        file = null;
        notify();
        const extra = [result.refused.length ? `${result.refused.length} not taken` : '', result.ignored.length ? `${result.ignored.length} ignored` : ''].filter(Boolean).join(', ');
        return Promise.resolve(`Imported ${result.applied} settings${extra ? ` (${extra})` : ''}`);
      }
      return undefined;
    },
  };
}
