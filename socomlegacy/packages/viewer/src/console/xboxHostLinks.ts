/**
 * Lane X2 (the plan's section 1; the owner's R1146, R1148): the Xbox host app's two addresses, its download and its setup
 * guide, offered as a quiet test build in Options > System on an Xbox. A browser adaptation with no original: the game is
 * not changed.
 *
 * The addresses are written in at build time (`vite.config.ts`'s `__XBOX_HOST_DOWNLOAD_URL__` and
 * `__XBOX_HOST_GUIDE_URL__`, from the build's environment `XBOX_HOST_DOWNLOAD_URL` and `XBOX_HOST_GUIDE_URL`), as the
 * page's version is (`./pageVersion`). Each must parse as a URL whose protocol is exactly `https:`; unless BOTH do, there
 * are no links and the two rows are absent (the public export's build, which sets neither; vitest, which defines nothing).
 */
declare const __XBOX_HOST_DOWNLOAD_URL__: string | undefined;
declare const __XBOX_HOST_GUIDE_URL__: string | undefined;

export interface XboxHostLinks { readonly download: string; readonly guide: string }

/** The two rows' shared description (the plan's words). */
export const XBOX_HOST_ABOUT = 'A test build for Xbox Developer Mode. Installed from a PC. Expect rough edges.';

const DEFAULT_DOWNLOAD = typeof __XBOX_HOST_DOWNLOAD_URL__ === 'string' ? __XBOX_HOST_DOWNLOAD_URL__ : '';
const DEFAULT_GUIDE = typeof __XBOX_HOST_GUIDE_URL__ === 'string' ? __XBOX_HOST_GUIDE_URL__ : '';

/** The address trimmed when it parses as an `https:` URL; otherwise null. */
function httpsOnly(raw: string | undefined): string | null {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (s === '') return null;
  try { return new URL(s).protocol === 'https:' ? s : null; } catch { return null; }
}

/** Both addresses, each https; null unless both are. The defaults are the build's defines. */
export function xboxHostLinks(download: string | undefined = DEFAULT_DOWNLOAD, guide: string | undefined = DEFAULT_GUIDE): XboxHostLinks | null {
  const d = httpsOnly(download);
  const g = httpsOnly(guide);
  return d !== null && g !== null ? { download: d, guide: g } : null;
}
