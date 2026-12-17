import { expect, vi } from 'vitest';
import type { ForgeAgentApi } from '../../../src/forge/agent/api';

/**
 * A layout opened as a person opens one now (the owner, 2026-11-27: the autosave gone, the page opening nothing by
 * itself): its text as a layout file of an older Forge, picked through the page's file input (File > Open's `.json`),
 * which opens it as a new project named by its file. Tests that once seeded the autosave (`FORGE_LAYOUT_KEY`) to start on
 * a layout open it here after the mount instead. `name` is the file's, and so the project's (at most 48 characters).
 */
export async function openLayoutFile(doc: Document, api: () => ForgeAgentApi | null, text: string, name: string = nameIn(text)): Promise<void> {
  const input = doc.querySelector<HTMLInputElement>('input[type=file][accept^=".json,application/json"]');
  if (!input) throw new Error('the page has no layout file input');
  Object.defineProperty(input, 'files', { configurable: true, value: [new File([text], `${name}.json`, { type: 'application/json' })] });
  input.dispatchEvent(new Event('change'));
  await vi.waitFor(() => expect(api()?.read().layout?.name).toBe(name.trim().slice(0, 48)), { timeout: 15_000 });
  await vi.waitFor(() => expect(api()?.read().ready).toBe(true), { timeout: 15_000 });
}

/** The name a layout's text gives itself (a record's, or the authoring envelope's record's), else `Layout`. */
export function nameIn(text: string): string {
  try {
    const v = JSON.parse(text) as { name?: unknown; record?: { name?: unknown } };
    const n = v.record?.name ?? v.name;
    return typeof n === 'string' && n.trim() ? n.trim() : 'Layout';
  } catch { return 'Layout'; }
}
