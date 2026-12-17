import { describe, expect, it } from 'vitest';
import { parseLayout, recordOfLayout, sha256Hex } from '@s2u/creator-contracts';
import { isProjectFile, projectFileName, readProjectZip, writeProjectZip } from '../../src/forge/project';

/**
 * Phase 1 of "Forge: custom map projects and builds" (a browser adaptation, no original): the project as one
 * `.forgeproj` zip, written and read back through the page's own zip reader. No disc read.
 */

describe('the .forgeproj file', () => {
  it('round-trips a blank map\'s layout and geometry through one zip', async () => {
    const geometry = new TextEncoder().encode('a stand-in for a gzipped geometry file');
    const layout = parseLayout(JSON.stringify({ forge: 1, base: { kind: 'blank', library: 'MP2' }, pieces: [], spawns: [], name: 'My Yard' }));
    (layout as { geometry?: string }).geometry = `geometry:${await sha256Hex(geometry)}`;
    const layoutText = JSON.stringify(recordOfLayout(layout, 'My Yard'), null, 1);
    const w = await writeProjectZip({ name: 'My Yard', layoutText, geometry });
    if (!w.ok) throw new Error(JSON.stringify(w.diagnostics));
    expect(w.name).toBe('My Yard.forgeproj');
    expect(isProjectFile(w.name)).toBe(true);
    expect(isProjectFile('x.json', w.zip.subarray(0, 2))).toBe(true);
    const r = await readProjectZip(w.zip);
    if (!r.ok) throw new Error(r.reason);
    expect(r.project.layoutText).toBe(layoutText);
    expect(Array.from(r.project.geometry!)).toEqual(Array.from(geometry));
  });

  it('says why a file that is not a project does not open', async () => {
    const r = await readProjectZip(new TextEncoder().encode('{"forge":1}'));
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toMatch(/zip/i);
  });

  it('names the download by the layout\'s name', () => {
    // The name as typed, nothing cleaned (the owner, 2026-11-27): the dialog or the browser keeps a file name valid.
    expect(projectFileName('Desert  Run!')).toBe('Desert  Run!.forgeproj');
    expect(projectFileName('my_map')).toBe('my_map.forgeproj');
    expect(projectFileName('  ')).toBe('Untitled.forgeproj');
  });
});
