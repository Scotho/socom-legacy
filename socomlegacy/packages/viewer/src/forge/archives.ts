import { libraryProps, type LibraryProp } from './library';
import type { LoadedMap, LoadStage } from '../loadMap';
import type { PlayClips } from '../play';
import type { SourceRequest } from '../discSource';
import type { DecodedLibraryTexture, ForgeRequest, ForgeResponse, ListedArchive } from './forgeWorker';
import type { TextureCatalogEntry } from '../mapTextures';
import { copiesOf, type MapCopies } from './mapCensus';
import type { SoundBankKind, WeaponSoundEntry } from '../soundData';

/**
 * FORGE (a browser adaptation, no original): the forge's archives, read by its own decode thread (`./forgeWorker`, the
 * viewer's readers) from the source the page holds -- the served tree in a development build, the player's own disc in
 * a release (FG.R12) -- each kept once decoded so a palette or a layout's pieces can draw from several.
 */

export interface ArchiveEntry {
  /** The stem (`MP2`, `M51`): what a layout names. */
  stem: string;
  path: string;
  /** The mission's own name (`mission.rdr`; a campaign mission's through HUDCLOC, `./catalog`). */
  label: string;
  campaign: boolean;
}

/**
 * An archive's name as the forge shows it: the listing's label (a campaign mission's through HUDCLOC, `./catalog`
 * `missionName`), else `fallback` (a loaded map's own `mission.rdr` name, which for a campaign mission is the raw
 * message key `_60883_SeedingChaos_MSG`: never shown where the label is known -- DX-4's browser run, 2026-10-16).
 */
export function labelOf(entries: readonly Pick<ArchiveEntry, 'stem' | 'label'>[], stem: string, fallback: string): string {
  return entries.find((a) => a.stem === stem)?.label ?? fallback;
}

export type OnProgress = (stem: string, stage: LoadStage, done: number, total: number) => void;

export class Archives {
  private readonly worker = new Worker(new URL('./forgeWorker.ts', import.meta.url), { type: 'module' });
  private next = 0;
  private readonly waiting = new Map<number, { resolve: (r: ForgeResponse) => void; reject: (e: Error) => void; stem?: string }>();
  private loaded = new Map<string, Promise<LoadedMap>>();
  private clipsAsked: Promise<PlayClips | null> | null = null;
  /** Each archive's census (`census`), asked once; the asks one at a time, so the worker holds one map at once. */
  private counted = new Map<string, Promise<MapCopies | null>>();
  /** The guns' sounds (`weaponSounds`), asked once. */
  private guns: Promise<WeaponSoundEntry[]> | null = null;
  /** Each archive's script names (`scriptNames`), asked once. */
  private named = new Map<string, Promise<{ sounds: string[]; effects: string[]; soundBanks?: Record<string, SoundBankKind> } | null>>();
  /** The maps being loaded for use now: the census waits on them. */
  private loading = new Set<Promise<unknown>>();
  /** The censuses asked and not yet begun, in turn (`census`; one asked `first` goes to the front). */
  private censusWaiting: { stem: string; run: () => Promise<void>; drop: () => void }[] = [];
  private censusBusy = false;
  /** Each archive's props with their libraries (`libraryProps`), as its census read them: the asset browser's Shared and All. */
  private propLists = new Map<string, LibraryProp[]>();
  onProgress: OnProgress | null = null;
  /** LATER 1978 (R449): a map load (`load`) settled -- its map came back or it failed -- so its progress line may give way. */
  onSettled: ((stem: string) => void) | null = null;
  /** Each archive's texture catalog (`textureCatalog`), asked once; one at a time after the maps being loaded. */
  private textureLists = new Map<string, Promise<TextureCatalogEntry[] | null>>();
  private textureQueue: Promise<unknown> = Promise.resolve();
  /** The archives the source holds, once listed (a path by stem). */
  private paths = new Map<string, string>();

  constructor(private source: SourceRequest) {
    this.worker.addEventListener('message', (e: MessageEvent<ForgeResponse>) => {
      const r = e.data;
      const w = this.waiting.get(r.id);
      if (!w) return;
      if (r.kind === 'progress') { if (w.stem) this.onProgress?.(w.stem, r.stage, r.done, r.total); return; }
      this.waiting.delete(r.id);
      if (r.kind === 'error') w.reject(new Error(r.message));
      else w.resolve(r);
      if (w.stem) this.onSettled?.(w.stem);                      // LATER 1978: the load's progress line may give way
    });
  }

  /** The source the archives are read from (the served tree, or the player's disc): the match's extras read it too. */
  sourceRequest(): SourceRequest { return this.source; }

  /** Another source (a disc opened): what was decoded from the last one is let go. */
  setSource(source: SourceRequest): void {
    this.source = source;
    this.loaded = new Map();
    this.paths = new Map();
    this.clipsAsked = null;
    this.counted = new Map();
    this.named = new Map();
    this.guns = null;
    for (const w of this.censusWaiting.splice(0)) w.drop();
    this.propLists = new Map();
    this.textureLists = new Map();
    this.textureQueue = Promise.resolve();
  }

  /**
   * Every texture archive `stem`'s asset libraries hold (`../mapTextures` `textureCatalog`), each with its library, its
   * scope (the guns', a common library's, the map's own) and what it holds (`textureKindOf`: the Textures tab's
   * Category, its environment's by default): the asset browser's Textures tab. Asked once, one map at a time and after
   * any map being loaded for use. Null where it will not read.
   */
  textureCatalog(stem: string): Promise<TextureCatalogEntry[] | null> {
    let p = this.textureLists.get(stem);
    if (!p) {
      const path = this.paths.get(stem) ?? `RUN/${stem}.ZDB`;
      p = this.textureQueue.then(async () => {
        while (this.loading.size) await Promise.allSettled([...this.loading]);
        return this.ask((id) => ({ kind: 'textureCatalog', id, source: this.source, path, stem }))
          .then((r) => (r.kind === 'textureCatalog' ? r.textures : null), () => null);
      });
      this.textureQueue = p;
      this.textureLists.set(stem, p);
    }
    return p;
  }

  /** Texture `name` of archive `stem` decoded (its levels and flags); `thumb` its largest edge for a picture. Null where it will not. */
  texture(stem: string, name: string, thumb?: number): Promise<DecodedLibraryTexture | null> {
    const path = this.paths.get(stem) ?? `RUN/${stem}.ZDB`;
    return this.ask((id) => ({ kind: 'texture', id, source: this.source, path, stem, name, ...(thumb ? { thumb } : {}) }))
      .then((r) => (r.kind === 'texture' ? r.texture : null), () => null);
  }

  /** The guns' sounds (`../soundData` `weaponSoundCatalog`): the Sound choice's Weapons category, asked once. */
  weaponSounds(): Promise<WeaponSoundEntry[]> {
    this.guns ??= this.ask((id) => ({ kind: 'weaponSounds', id, source: this.source })).then((r) => (r.kind === 'weaponSounds' ? r.sounds : []), () => []);
    return this.guns;
  }

  /**
   * Every sound and effect a switch's script may play from archive `stem` (`./scriptAssets`): its banks' sounds and its
   * programs', its sets' effects -- read by the worker, asked once. Null where it will not read.
   */
  scriptNames(stem: string): Promise<{ sounds: string[]; effects: string[]; soundBanks?: Record<string, SoundBankKind> } | null> {
    let p = this.named.get(stem);
    if (!p) {
      const path = this.paths.get(stem) ?? `RUN/${stem}.ZDB`;
      p = this.ask((id) => ({ kind: 'scriptNames', id, source: this.source, path, archive: stem }))
        .then((r) => (r.kind === 'scriptNames' ? { sounds: r.sounds, effects: r.effects, soundBanks: r.soundBanks } : null), () => null);
      this.named.set(stem, p);
    }
    return p;
  }

  private ask(make: (id: number) => ForgeRequest, stem?: string): Promise<ForgeResponse> {
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject, ...(stem ? { stem } : {}) });
      this.worker.postMessage(make(id));
    });
  }

  /** Every map archive the source holds: the multiplayer maps, then the campaign's missions, by name. */
  async list(): Promise<{ entries: ArchiveEntry[]; problems: string[] }> {
    const r = await this.ask((id) => ({ kind: 'list', id, source: this.source }));
    const listed: ListedArchive[] = r.kind === 'list' ? r.archives : [];
    this.paths = new Map(listed.map((a) => [a.stem, a.path]));
    return { entries: listed.map((a) => ({ stem: a.stem, path: a.path, label: a.name, campaign: a.campaign })), problems: r.kind === 'list' ? r.problems : [] };
  }

  /** The archive `stem` decoded, once. */
  /**
   * The archive's doors, turrets and hostages listed (`./mapCensus` `copiesOf`): off its map where it is loaded already,
   * else read by the worker, which keeps only the lists. One at a time, and each after any map being loaded for use
   * (`load`), which goes first. Null where it will not read.
   */
  census(stem: string, first = false): Promise<MapCopies | null> {
    let p = this.counted.get(stem);
    if (p) {
      // Asked again first (the Source chosen, the owner 2026-11-27: "make everything lazy loaded"): to the front if it waits.
      const i = first ? this.censusWaiting.findIndex((w) => w.stem === stem) : -1;
      if (i > 0) this.censusWaiting.unshift(...this.censusWaiting.splice(i, 1));
      return p;
    }
    const path = this.paths.get(stem) ?? `RUN/${stem}.ZDB`;
    p = new Promise<MapCopies | null>((resolve) => {
      const run = async (): Promise<void> => {
        while (this.loading.size) await Promise.allSettled([...this.loading]);
        const loaded = this.loaded.get(stem);
        if (loaded) { resolve(await loaded.then((m) => { this.propLists.set(stem, libraryProps(m)); return copiesOf(m); }, () => null)); return; }
        resolve(await this.ask((id) => ({ kind: 'census', id, source: this.source, path })).then((r) => {
          if (r.kind !== 'census') return null;
          if (r.props) this.propLists.set(stem, r.props);
          return r.copies;
        }, () => null));
      };
      const entry = { stem, run, drop: () => resolve(null) };
      if (first) this.censusWaiting.unshift(entry); else this.censusWaiting.push(entry);
    });
    this.counted.set(stem, p);
    void this.pumpCensus();
    return p;
  }

  /** The next census asked, once the one before it is done (the worker holds one map at once). */
  private async pumpCensus(): Promise<void> {
    if (this.censusBusy) return;
    const next = this.censusWaiting.shift();
    if (!next) return;
    this.censusBusy = true;
    try { await next.run(); } catch { /* answered null by its own run */ } finally { this.censusBusy = false; void this.pumpCensus(); }
  }

  /** Archive `stem`'s props with their libraries (`libraryProps`), read with its census (`census`); null where it will not read. */
  async props(stem: string): Promise<LibraryProp[] | null> {
    await this.census(stem);
    return this.propLists.get(stem) ?? null;
  }

  load(stem: string): Promise<LoadedMap> {
    let p = this.loaded.get(stem);
    if (!p) {
      const path = this.paths.get(stem) ?? `RUN/${stem}.ZDB`;
      p = this.ask((id) => ({ kind: 'load', id, source: this.source, path }), stem).then((r) => {
        if (r.kind !== 'map') throw new Error(`loading ${stem}: no map came back`);
        return r.map;
      });
      p.catch(() => { this.loaded.delete(stem); });
      this.loaded.set(stem, p);
      const held = p.catch(() => null);
      this.loading.add(held);
      void held.then(() => this.loading.delete(held));
    }
    return p;
  }

  /**
   * The play mode's clips (`RUN/MOTION_P.ZAR`'s named clips and `motion.rdr`'s entries), asked once, as the test room
   * asks; null when the source has none -- the body then stands in its bind pose.
   */
  clips(names: readonly string[]): Promise<PlayClips | null> {
    this.clipsAsked ??= this.ask((id) => ({ kind: 'play', id, source: this.source, clips: [...names] }))
      .then((r) => (r.kind === 'play' ? r.data : null), () => null);
    return this.clipsAsked;
  }
}
