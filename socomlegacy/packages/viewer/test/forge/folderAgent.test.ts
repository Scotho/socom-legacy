import { describe, expect, it } from 'vitest';
import { FORGE_OPERATIONS } from '@s2u/forge-agent-protocol';
import { AGENT_FOLDER_OPERATIONS, runAgentFolder, type AgentFolder, type ForgeAgentFolders } from '../../src/forge/agent/folders';

/**
 * The Outliner's folders as an agent edits them (2026-12-13: "Yes, add them"; FG.R2, a browser adaptation): each the
 * Outliner's own function (new folder, rename, move into, ungroup, delete), checked here against a host that keeps a list.
 */
function host() {
  const folders: (AgentFolder & { gone?: true })[] = [];
  const pieces = new Set(['piece:0', 'piece:1', 'spawn:0']);
  const calls: string[] = [];
  const h: ForgeAgentFolders = {
    list: () => folders.filter((f) => !f.gone).map((f, index) => ({ ...f, index })),
    knows: (ref) => pieces.has(ref),
    create: (name, refs, inner) => { calls.push(`create ${name ?? '-'} [${refs.join(',')}] [${inner.join(',')}]`); folders.push({ index: folders.length, name: name ?? `Folder ${folders.length + 1}`, parent: null, refs: [...refs], folders: [], path: null }); return folders.length - 1; },
    rename: (i, name) => { calls.push(`rename ${i} ${name}`); folders[i]!.name = name; },
    move: (refs, inner, into) => { calls.push(`move [${refs.join(',')}] [${inner.join(',')}] ${into ?? 'top'}`); },
    ungroup: (i) => { calls.push(`ungroup ${i}`); folders[i]!.gone = true; },
    remove: (i) => { calls.push(`delete ${i}`); folders[i]!.gone = true; },
  };
  return { h, calls, folders };
}

describe('the Outliner folders\' agent operations', () => {
  it('are in the operation catalogue: folder.list reads, the rest edit', () => {
    const byName = new Map(FORGE_OPERATIONS.map((o) => [o.name as string, o]));
    expect([...AGENT_FOLDER_OPERATIONS]).toEqual(['folder.list', 'folder.new', 'folder.rename', 'folder.move', 'folder.ungroup', 'folder.delete']);
    for (const n of AGENT_FOLDER_OPERATIONS) expect(byName.get(n)?.permission).toBe(n === 'folder.list' ? 'inspect' : 'edit');
  });

  it('makes, lists, renames, moves into, ungroups and deletes by the Outliner\'s own functions', () => {
    const { h, calls } = host();
    expect(runAgentFolder(h, 'folder.new', { name: 'Yard', refs: ['piece:0', 'spawn:0'] })).toEqual({ index: 0, name: 'Yard' });
    expect(runAgentFolder(h, 'folder.new', {})).toEqual({ index: 1, name: 'Folder 2' });
    expect((runAgentFolder(h, 'folder.list', {}) as { folders: AgentFolder[] }).folders.map((f) => f.name)).toEqual(['Yard', 'Folder 2']);
    runAgentFolder(h, 'folder.rename', { index: 1, name: 'Cover' });
    runAgentFolder(h, 'folder.move', { refs: ['piece:1'], folders: [1], into: 0 });
    runAgentFolder(h, 'folder.move', { refs: ['piece:1'] });
    runAgentFolder(h, 'folder.ungroup', { index: 1 });
    runAgentFolder(h, 'folder.delete', { index: 0 });
    expect(calls).toEqual(['create Yard [piece:0,spawn:0] []', 'create - [] []', 'rename 1 Cover', 'move [piece:1] [1] 0', 'move [piece:1] [] top', 'ungroup 1', 'delete 0']);
  });

  it('refuses by name: no such folder, an unknown ref, nothing to move, a folder into itself', () => {
    const { h } = host();
    runAgentFolder(h, 'folder.new', { name: 'A' });
    expect(() => runAgentFolder(h, 'folder.rename', { index: 4, name: 'x' })).toThrow(/No folder 4/);
    expect(() => runAgentFolder(h, 'folder.new', { refs: ['piece:9'] })).toThrow(/piece:9/);
    expect(() => runAgentFolder(h, 'folder.move', { into: 0 })).toThrow(/refs or folders/);
    expect(() => runAgentFolder(h, 'folder.move', { folders: [0], into: 0 })).toThrow(/itself/);
  });
});
