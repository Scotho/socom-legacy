import { ForgeAgentError } from './api';
import type { ModelImportSettings } from '../modelImport';

/**
 * A project's asset import and re-import as an agent drives them (a browser adaptation, no original; the Forge's owner's
 * rule that every mode, tool and asset kind gets an agent operation running the button's own code): the files the agent
 * sends, base64, decoded into the page's own import -- the Assets panel's Import (`../page` `importFiles`, its import
 * window's settings given in place of the window) and a tile's Reimport (`reimportModel`, `reimportMedia`, the file
 * remembered from its import, else the one sent, never a picker).
 */
export const AGENT_IMPORT_OPERATIONS = ['asset.import', 'asset.reimport', 'asset.remove', 'asset.rename'] as const;

/** What one import made: each file's asset (its tile id, for `assets.browse` and `asset.place`), and each file refused and why. */
export interface AgentImportResult {
  added: { file: string; kind: 'prop' | 'geometry' | 'texture' | 'sound'; name: string; asset: string }[];
  refused: { file: string; why: string }[];
}
/** What one re-import did: the file it read (the one remembered, or the one sent), whether it changed since its import, and the page's words. */
export interface AgentReimportResult { asset: string; name: string; from: 'remembered' | 'sent'; changed: boolean; said: string }

/** What one removal did: the asset's kind and name, the placed copies and emitters it deleted, the faces it left untextured, and the page's words. */
export interface AgentRemoveResult { asset: string; kind: 'prop' | 'geometry' | 'texture' | 'sound'; name: string; deleted: number; untextured: number; said: string }

/** What one rename did: the asset's new tile id, its kind, its new name, how many uses followed it, and the page's words. */
export interface AgentRenameResult { asset: string; kind: 'prop' | 'geometry' | 'texture' | 'sound'; name: string; carried: number; said: string }

/** What these operations ask of the page (`../page`'s import). */
export interface ForgeAgentImportOps {
  projectOpen(): boolean;
  importFiles(files: File[], settings: Partial<ModelImportSettings>): Promise<AgentImportResult>;
  /** Null when there is no file to read: none remembered (or not readable again) and none sent. */
  reimport(asset: string, file: File | null, settings: Partial<ModelImportSettings>): Promise<AgentReimportResult | null>;
  /** A project asset removed with what uses it (`../page` `removeProjectAsset`, not asked); throws for a tile that is not the project's. */
  remove(asset: string): Promise<AgentRemoveResult | null>;
  /** A project asset renamed `name`, what uses it following (`../page` `renameProjectAsset`, not asked); throws for a refused name. */
  rename(asset: string, name: string): Promise<AgentRenameResult | null>;
}

type SentFile = { name: string; data: string };

const decode = (data: string): Uint8Array<ArrayBuffer> => {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data) || data.length % 4 !== 0) throw new ForgeAgentError('INVALID_BASE64', 'A file\'s data is not standard base64');
  const raw = atob(data);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
};
const fileOf = (f: SentFile): File => new File([decode(f.data)], f.name);

/** One import operation run, its arguments already checked against their schema. */
export async function runAgentImportOp(ops: ForgeAgentImportOps, operation: string, args: Record<string, unknown>): Promise<unknown> {
  if (!ops.projectOpen()) throw new ForgeAgentError('NO_PROJECT', 'No project is open: an imported asset lives in its project');
  const settings = (args['settings'] ?? {}) as Partial<ModelImportSettings>;
  switch (operation) {
    case 'asset.import': {
      const files = (args['files'] as SentFile[]).map(fileOf);
      const out = await ops.importFiles(files, settings);
      if (!out.added.length) throw Object.assign(new ForgeAgentError('IMPORT_FAILED', `Nothing was imported: ${out.refused.map((r) => `${r.file} (${r.why})`).join(', ')}`), { result: out });
      return out;
    }
    case 'asset.reimport': {
      const sent = args['file'] as SentFile | undefined;
      const out = await ops.reimport(args['asset'] as string, sent ? fileOf(sent) : null, settings);
      if (!out) throw new ForgeAgentError('REIMPORT_FILE_UNAVAILABLE', 'No file to re-import from: none remembered from its import, and none sent');
      return out;
    }
    case 'asset.remove': {
      const out = await ops.remove(args['asset'] as string);
      if (!out) throw new ForgeAgentError('INVALID_ARGUMENT', `${String(args['asset'])} is not one of the project's own assets`);
      return out;
    }
    case 'asset.rename': {
      const out = await ops.rename(args['asset'] as string, args['name'] as string);
      if (!out) throw new ForgeAgentError('INVALID_ARGUMENT', `${String(args['asset'])} was not renamed`);
      return out;
    }
    default: throw new ForgeAgentError('UNKNOWN_OPERATION', operation);
  }
}
