import { ForgeAgentError } from './api';

/**
 * A browser adaptation (FG.R2: the game has no editor; an agent instrument, no original): the agent's hands on the
 * Outliner's folders (2026-12-13: "Yes, add them") -- the Outliner's own functions (`../page`'s `addFolder`,
 * `setFolderName`, `moveInOutline`, `removeFolders`, `deleteFolders`), each one undo step, as the person's click or drop
 * is. A folder goes by its place in the Outliner's list (`folder.list`), which changes as folders come and go; a
 * placement by its ref (`forge.read` refs). Nothing here is a new action.
 */

export const AGENT_FOLDER_OPERATIONS = ['folder.list', 'folder.new', 'folder.rename', 'folder.move', 'folder.ungroup', 'folder.delete'] as const;
export const AGENT_FOLDER_READS: readonly string[] = ['folder.list'];

/** A folder as an agent reads it: its place, name, the folder it is in, the placements and folders directly in it, its path's name if a path's. */
export interface AgentFolder { index: number; name: string; parent: number | null; refs: string[]; folders: number[]; path: string | null }

/** What the facade asks of the page (`../page`'s Outliner). */
export interface ForgeAgentFolders {
  list(): AgentFolder[];
  /** Whether a placement ref names one now. */
  knows(ref: string): boolean;
  /** A new folder (named, else "Folder N") holding those placements and folders, where the first of them was; its place. */
  create(name: string | undefined, refs: readonly string[], folders: readonly number[]): number;
  rename(index: number, name: string): void;
  /** Those placements and folders put inside folder `into`, or at the top (null). */
  move(refs: readonly string[], folders: readonly number[], into: number | null): void;
  /** The folder taken out, what it held kept where it was (Shift+G). */
  ungroup(index: number): void;
  /** The folder deleted with everything in it. */
  remove(index: number): void;
}

const bad = (why: string): never => { throw new ForgeAgentError('INVALID_ARGUMENT', why); };

/** One folder operation run, its arguments already checked against their schema; what the schema cannot say refused by name. */
export function runAgentFolder(host: ForgeAgentFolders, operation: string, args: Record<string, unknown>): unknown {
  const all = host.list();
  const folderAt = (i: unknown): AgentFolder => (typeof i === 'number' ? all[i] : undefined)
    ?? (() => { throw new ForgeAgentError('NOT_FOUND', `No folder ${String(i ?? '(no index)')} (folder.list lists them)`); })();
  const refs = (args['refs'] as string[] | undefined) ?? [];
  const inner = (args['folders'] as number[] | undefined) ?? [];
  for (const r of refs) if (!host.knows(r)) throw new ForgeAgentError('INVALID_REFERENCE', `Unknown reference ${r} (forge.read refs lists them; they hold for one revision)`);
  for (const i of inner) folderAt(i);
  switch (operation) {
    case 'folder.list': return { folders: all };
    case 'folder.new': {
      const index = host.create(args['name'] as string | undefined, refs, inner);
      return { index, name: host.list()[index]?.name ?? '' };
    }
    case 'folder.rename': { const f = folderAt(args['index']); host.rename(f.index, args['name'] as string); return { index: f.index, name: args['name'] }; }
    case 'folder.move': {
      if (!refs.length && !inner.length) bad('refs or folders: name what to move');
      const into = args['into'] === undefined || args['into'] === null ? null : folderAt(args['into']).index;
      if (into !== null && inner.includes(into)) bad('into: a folder cannot go into itself');
      host.move(refs, inner, into);
      return { into };
    }
    case 'folder.ungroup': { const f = folderAt(args['index']); host.ungroup(f.index); return { ungrouped: f.name }; }
    case 'folder.delete': { const f = folderAt(args['index']); host.remove(f.index); return { deleted: f.name }; }
    default: throw new ForgeAgentError('UNKNOWN_OPERATION', operation);
  }
}
