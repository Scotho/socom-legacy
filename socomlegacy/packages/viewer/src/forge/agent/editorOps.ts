import { SHORTCUT_COMMANDS } from '../shortcuts';
import { ForgeAgentError } from './api';
import { readControls, workControl, type AgentControlRoots } from './controls';
import { agentClick, agentStroke, type AgentPointerArgs, type AgentPointerHost } from './pointer';

/**
 * A browser adaptation (FG.R2: the game has no editor; an agent instrument, no original): the agent's hands on the whole
 * editor -- its modes and layers (the mode picker's), every command of the shortcut list (run as a press of its key runs
 * it, `../shortcuts` `commandKeyEvent`), and the asset browser's tiles of every tab placed as a drop places them. Nothing
 * here is a new action: an operation names one the editor has and runs it.
 */

export const AGENT_EDIT_MODES = ['object', 'geometry', 'navigation'] as const;
export const AGENT_EDIT_LAYERS = ['geometry', 'collision', 'texture', 'vertex'] as const;
/** The asset browser's tabs an agent lists and places from (`../page` `OBJECT_TABS`; Characters hidden there). */
export const AGENT_ASSET_TABS = ['props', 'door', 'ladder', 'turret', 'barrier', 'switch', 'gate', 'flare', 'sound', 'effect', 'ambient', 'texture'] as const;
export type AgentAssetTab = typeof AGENT_ASSET_TABS[number];
export const AGENT_EDITOR_OPERATIONS = ['editor.mode', 'editor.command', 'editor.commands', 'assets.browse', 'asset.place', 'editor.controls', 'editor.control', 'pointer.click', 'pointer.stroke'] as const;
/** The operations that only read. */
export const AGENT_EDITOR_READS: readonly string[] = ['editor.commands', 'assets.browse', 'editor.controls'];
/** The most tiles one `assets.browse` answers, and how many when it names none. */
export const AGENT_BROWSE_LIMIT = 200;
export const AGENT_BROWSE_DEFAULT = 50;

/** What the facade asks of the page for these operations (`../page`'s `agent*` functions). */
export interface ForgeAgentEditorOps {
  mode(mode: typeof AGENT_EDIT_MODES[number], layer?: typeof AGENT_EDIT_LAYERS[number]): { mode: string; layer: string | null };
  command(id: string): { id: string; handled: boolean };
  /** The tab's tiles on the asset browser's chosen map (`palette.set` chooses it). */
  tiles(tab: AgentAssetTab): Promise<{ id: string; name: string; meta: string }[]>;
  /** The map the asset browser lists from now. */
  paletteMap(): string;
  place(asset: string, at: [number, number, number], yaw: number, tab?: string): Promise<{ said: string }>;
  /** The viewport's pointer (`./pointer`). */
  pointer(): AgentPointerHost;
  /** The toolbar, the viewport's palette and the Tool panel, by area name (`./controls`). */
  controlRoots(): AgentControlRoots;
  /** The editor's mode and layer now, and the tool panel's tool names, for an answer to carry. */
  where(): { mode: string; layer: string | null };
}

/** Every command the agent may run, as the shortcut list's editor shows it: id, words, heading, where it applies, its keys. */
export function agentCommandList(): { id: string; label: string; group: string; scopes: readonly string[]; layer: string; note?: string }[] {
  return SHORTCUT_COMMANDS.map((c) => ({ id: c.id, label: c.label, group: c.group, scopes: c.scopes, layer: c.layer, ...(c.note ? { note: c.note } : {}) }));
}

/** One editor operation run, its arguments already checked against their schema; what the schema cannot say refused by name. */
export async function runAgentEditorOp(ops: ForgeAgentEditorOps, operation: string, args: Record<string, unknown>): Promise<unknown> {
  switch (operation) {
    case 'editor.mode': return ops.mode(args['mode'] as typeof AGENT_EDIT_MODES[number], args['layer'] as typeof AGENT_EDIT_LAYERS[number] | undefined);
    case 'editor.command': return ops.command(args['id'] as string);
    case 'editor.commands': {
      const group = (args['group'] as string | undefined)?.toLowerCase();
      const all = agentCommandList();
      return { commands: group ? all.filter((c) => c.group.toLowerCase().includes(group)) : all };
    }
    case 'assets.browse': {
      const tab = args['tab'] as AgentAssetTab;
      const query = (args['query'] as string | undefined)?.toLowerCase();
      const offset = (args['offset'] as number | undefined) ?? 0, limit = Math.min((args['limit'] as number | undefined) ?? AGENT_BROWSE_DEFAULT, AGENT_BROWSE_LIMIT);
      const tiles = await ops.tiles(tab);
      // The name, or the id's own part after its `kind.map:` -- never the kind every tile of the tab shares ("door" matched
      // every door tile through its id's `door.` and filtered nothing).
      const own = (id: string): string => id.slice(id.indexOf(':') + 1).toLowerCase();
      const hits = query ? tiles.filter((t) => t.name.toLowerCase().includes(query) || own(t.id).includes(query)) : tiles;
      return { tab, map: ops.paletteMap(), total: hits.length, offset, items: hits.slice(offset, offset + limit).map((t) => ({ asset: t.id, name: t.name, meta: t.meta })) };
    }
    case 'asset.place': {
      const tab = args['tab'] as string | undefined;
      if (tab !== undefined && tab !== 'ladder') throw new ForgeAgentError('INVALID_ARGUMENT', 'tab is only for "ladder" (a Ladder tile\'s prop placed as a ladder)');
      return ops.place(args['asset'] as string, args['at'] as [number, number, number], (args['yaw'] as number | undefined) ?? 0, tab);
    }
    case 'editor.controls': {
      const query = (args['query'] as string | undefined)?.toLowerCase();
      const all = readControls(ops.controlRoots(), args['area'] as string | undefined).map((c) => c.control);
      const hits = query ? all.filter((c) => c.key.includes(query)) : all;
      return { ...ops.where(), controls: hits };
    }
    case 'editor.control': return { control: workControl(ops.controlRoots(), args['key'] as string, args['value'] as string | number | boolean | undefined), ...ops.where() };
    case 'pointer.click': {
      const at = args['at'] as AgentPointerArgs['points'][number];
      return agentClick(ops.pointer(), { ...pointerArgs(args), points: [at], double: args['double'] === true });
    }
    case 'pointer.stroke': return agentStroke(ops.pointer(), { ...pointerArgs(args), points: args['points'] as AgentPointerArgs['points'] });
    default: throw new ForgeAgentError('UNKNOWN_OPERATION', operation);
  }
}

function pointerArgs(args: Record<string, unknown>): Omit<AgentPointerArgs, 'points'> {
  return {
    ...(args['space'] ? { space: args['space'] as 'world' | 'screen' } : {}),
    ...(args['button'] ? { button: args['button'] as 'left' | 'right' | 'middle' } : {}),
    ...(args['modifiers'] ? { modifiers: args['modifiers'] as { shift?: boolean; ctrl?: boolean; alt?: boolean } } : {}),
  };
}
