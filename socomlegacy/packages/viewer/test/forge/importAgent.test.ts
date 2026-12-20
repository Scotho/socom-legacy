import { describe, expect, it, vi } from 'vitest';
import { FORGE_EXAMPLES, FORGE_OPERATIONS, validateSchema } from '@s2u/forge-agent-protocol';
import { AGENT_IMPORT_OPERATIONS, runAgentImportOp, type ForgeAgentImportOps } from '../../src/forge/agent/importOps';
import { createForgePageTarget } from '../../src/agent/forgeTarget';
import type { ForgeAgentApi, ForgeAgentSnapshot } from '../../src/forge/agent/api';
import type { AgentRequest } from '@s2u/forge-agent-protocol';

/**
 * A project's asset import and re-import as an agent drives them (a browser adaptation, no original; the owner's rule
 * that every Forge asset kind gets an agent operation running the button's own code): the files' base64 decoded into
 * the page's own import (`../page` `importFiles`, `reimportModel`, `reimportMedia`), stood in for here.
 */
const b64 = (bytes: number[]): string => btoa(String.fromCharCode(...bytes));
const fileBytes = async (f: File): Promise<number[]> => [...new Uint8Array(await f.arrayBuffer())];

function stand(open = true) {
  const importFiles = vi.fn<ForgeAgentImportOps['importFiles']>(async (files) => ({
    added: files.filter((f) => f.name !== 'bad.glb').map((f) => ({ file: f.name, kind: 'prop' as const, name: f.name.replace(/\.glb$/, ''), asset: `prop:${f.name}` })),
    refused: files.filter((f) => f.name === 'bad.glb').map((f) => ({ file: f.name, why: 'did not read as a model' })),
  }));
  const reimport = vi.fn<ForgeAgentImportOps['reimport']>(async (asset, file) => (asset === 'gone' ? null : { asset, name: 'crate', from: file ? 'sent' : 'remembered', changed: false, said: 'Re-imported crate' }));
  const remove = vi.fn<ForgeAgentImportOps['remove']>(async (asset) => ({ asset, kind: 'texture' as const, name: 'brick.jpg', deleted: 0, untextured: 4, said: 'Removed brick.jpg' }));
  const rename = vi.fn<ForgeAgentImportOps['rename']>(async (asset, name) => ({ asset, kind: 'texture' as const, name: `${name}.jpg`, carried: 3, said: 'Renamed' }));
  const ops: ForgeAgentImportOps = { projectOpen: () => open, importFiles, reimport, remove, rename };
  return { ops, importFiles, reimport, remove, rename };
}

describe('the asset import operations on the page', () => {
  it('are the protocol\'s, their examples valid', () => {
    for (const name of AGENT_IMPORT_OPERATIONS) {
      const def = FORGE_OPERATIONS.find((o) => o.name === name);
      expect(def, name).toBeDefined();
      expect(() => validateSchema((FORGE_EXAMPLES as Record<string, unknown>)[name], def!.inputSchema)).not.toThrow();
    }
  });

  it('asset.import gives the page each file\'s bytes under its name, and the model settings sent', async () => {
    const s = stand();
    const out = await runAgentImportOp(s.ops, 'asset.import', { files: [{ name: 'crate.glb', data: b64([1, 2, 3]) }, { name: 'tone.wav', data: b64([9]) }], settings: { as: 'geometry', solid: false } });
    const [files, settings] = s.importFiles.mock.calls[0]!;
    expect(files.map((f) => f.name)).toEqual(['crate.glb', 'tone.wav']);
    expect(await fileBytes(files[0]!)).toEqual([1, 2, 3]);
    expect(settings).toEqual({ as: 'geometry', solid: false });
    expect(out).toMatchObject({ added: [{ file: 'crate.glb', asset: 'prop:crate.glb' }, { file: 'tone.wav' }], refused: [] });
  });

  it('asset.import refuses with no project open, bytes that are not base64, and a batch of which nothing went in', async () => {
    await expect(runAgentImportOp(stand(false).ops, 'asset.import', { files: [{ name: 'a.glb', data: b64([1]) }] })).rejects.toMatchObject({ code: 'NO_PROJECT' });
    await expect(runAgentImportOp(stand().ops, 'asset.import', { files: [{ name: 'a.glb', data: '***' }] })).rejects.toMatchObject({ code: 'INVALID_BASE64' });
    await expect(runAgentImportOp(stand().ops, 'asset.import', { files: [{ name: 'bad.glb', data: b64([1]) }] }))
      .rejects.toMatchObject({ code: 'IMPORT_FAILED', result: { added: [], refused: [{ file: 'bad.glb', why: 'did not read as a model' }] } });
    // One in and one refused is an import: the refusal answered beside it.
    await expect(runAgentImportOp(stand().ops, 'asset.import', { files: [{ name: 'ok.glb', data: b64([1]) }, { name: 'bad.glb', data: b64([1]) }] }))
      .resolves.toMatchObject({ added: [{ file: 'ok.glb' }], refused: [{ file: 'bad.glb' }] });
  });

  it('asset.reimport reads the remembered file, or the one sent, and refuses by name when there is neither', async () => {
    const s = stand();
    expect(await runAgentImportOp(s.ops, 'asset.reimport', { asset: 'sound._project:alarm.wav' })).toMatchObject({ from: 'remembered' });
    expect(s.reimport.mock.calls[0]![1]).toBeNull();
    expect(await runAgentImportOp(s.ops, 'asset.reimport', { asset: 'x', file: { name: 'crate.glb', data: b64([5, 6]) }, settings: { solid: true } })).toMatchObject({ from: 'sent' });
    const [, file, settings] = s.reimport.mock.calls[1]!;
    expect(file!.name).toBe('crate.glb');
    expect(await fileBytes(file!)).toEqual([5, 6]);
    expect(settings).toEqual({ solid: true });
    await expect(runAgentImportOp(s.ops, 'asset.reimport', { asset: 'gone' })).rejects.toMatchObject({ code: 'REIMPORT_FILE_UNAVAILABLE' });
    await expect(runAgentImportOp(stand(false).ops, 'asset.reimport', { asset: 'x' })).rejects.toMatchObject({ code: 'NO_PROJECT' });
  });
});

describe('the asset removal on the page', () => {
  it('asset.remove removes a project asset and what uses it, unasked, and answers what it did', async () => {
    const s = stand();
    expect(await runAgentImportOp(s.ops, 'asset.remove', { asset: 'texture._project:brick.jpg' })).toMatchObject({ name: 'brick.jpg', untextured: 4 });
    expect(s.remove).toHaveBeenCalledWith('texture._project:brick.jpg');
    await expect(runAgentImportOp(stand(false).ops, 'asset.remove', { asset: 'x' })).rejects.toMatchObject({ code: 'NO_PROJECT' });
    expect(await runAgentImportOp(s.ops, 'asset.rename', { asset: 'texture._project:brick.jpg', name: 'stones' })).toMatchObject({ name: 'stones.jpg', carried: 3 });
    expect(s.rename).toHaveBeenCalledWith('texture._project:brick.jpg', 'stones');
  });
});

describe('the asset import over the wire', () => {
  function rig() {
    const snapshot = { ready: true, mode: 'forge-editor', revision: 1, layout: { v: 2, name: 'x', base: 'blank', assets: [], pieces: [], spawns: [] },
      selection: [], refs: [], catalogue: { assets: [] }, issues: [], view: {}, canUndo: false, canRedo: false } as unknown as ForgeAgentSnapshot;
    const execute = vi.fn<ForgeAgentApi['execute']>(async () => ({ ok: true, revision: 2 }));
    const api: ForgeAgentApi = { read: () => snapshot, status: () => ({ ready: true, mode: 'forge-editor', revision: 1, viewRevision: 0, name: 'x', map: 'blank' }),
      execute, subscribe: () => () => {}, dispose: vi.fn(), resetSession: vi.fn(), refreshExternalState: vi.fn() };
    const target = createForgePageTarget({ api, build: 'test' });
    let n = 0;
    const send = (operation: string, args: unknown): Promise<unknown> => target.dispatch({ version: 1, requestId: `r${n++}`, sessionId: 's', targetId: 't', epoch: 'e', operation, args, expectedRevision: 1 } as AgentRequest, new AbortController().signal);
    return { execute, send };
  }
  const digest = async (b: Uint8Array): Promise<string> => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b.slice()))].map((x) => x.toString(16).padStart(2, '0')).join('');

  it('forge.asset.import and forge.asset.reimport run the page operations with their arguments', async () => {
    const r = rig();
    const args = { files: [{ name: 'a.png', data: b64([1]) }] };
    expect(await r.send('forge.asset.import', args)).toMatchObject({ outcome: 'ok' });
    expect(r.execute.mock.calls[0]!.slice(0, 2)).toEqual(['asset.import', args]);
    expect(await r.send('forge.asset.reimport', { asset: 'x' })).toMatchObject({ outcome: 'ok' });
    expect(r.execute.mock.calls[1]!.slice(0, 2)).toEqual(['asset.reimport', { asset: 'x' }]);
    expect(await r.send('forge.asset.remove', { asset: 'x' })).toMatchObject({ outcome: 'ok' });
    expect(r.execute.mock.calls[2]!.slice(0, 2)).toEqual(['asset.remove', { asset: 'x' }]);
    expect(await r.send('forge.asset.rename', { asset: 'x', name: 'y' })).toMatchObject({ outcome: 'ok' });
    expect(r.execute.mock.calls[3]!.slice(0, 2)).toEqual(['asset.rename', { asset: 'x', name: 'y' }]);
  });

  it('the chunked import carries one asset file, or the file to re-import from, to the page operation', async () => {
    const r = rig();
    const data = Uint8Array.from({ length: 40_000 }, (_, i) => i & 0xff);
    const chunked = async (begin: Record<string, unknown>): Promise<void> => {
      expect(await r.send('forge.import.begin', { transferId: 't1', size: data.length, digest: await digest(data), ...begin })).toMatchObject({ outcome: 'ok' });
      for (let i = 0, at = 0; at < data.length; i++, at += 12_000) expect(await r.send('forge.import.chunk', { transferId: 't1', index: i, data: btoa(String.fromCharCode(...data.subarray(at, at + 12_000))) })).toMatchObject({ outcome: 'ok' });
      expect(await r.send('forge.import.finish', { transferId: 't1' })).toMatchObject({ outcome: 'ok' });
    };
    await chunked({ asset: { name: 'big.glb', settings: { as: 'prop' } } });
    const [op, args] = r.execute.mock.calls.at(-1)!;
    expect(op).toBe('asset.import');
    const sent = args as { files: { name: string; data: string }[]; settings: unknown };
    expect(sent.files[0]!.name).toBe('big.glb');
    expect(sent.settings).toEqual({ as: 'prop' });
    expect(atob(sent.files[0]!.data).length).toBe(data.length);
    await chunked({ reimport: { asset: 'prop:big', name: 'big.glb' } });
    expect(r.execute.mock.calls.at(-1)![0]).toBe('asset.reimport');
    expect((r.execute.mock.calls.at(-1)![1] as { asset: string; file: { name: string } })).toMatchObject({ asset: 'prop:big', file: { name: 'big.glb' } });
  });
});
