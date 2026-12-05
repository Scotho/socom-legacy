/**
 * The Geometry mode tools' pictures (the Forge's owner (crispy, OT.R112), 2026-12-02: "have an icon and text for each tool" in the tools panel;
 * a browser adaptation, FG.R2: editor icons, no original): strokes on a 24-unit square, the editor's icons' style
 * (`.fx-ico`), by the tool's id (`GeometryEditor.button`). Shown beside each tool's name in the viewport's tools panel
 * (`./toolsPanel`); the row under the toolbar keeps its names alone.
 */
export const TOOL_ICON_PATHS: Record<string, string> = {
  // The selection modes, as the floating panel shows them (the Forge's owner (crispy, OT.R112), 2026-12-04: "duplicate the select
  // vertex/edge/face/object buttons in the floating panel ... add icons for them"; then "make the icons similar to these ones": a
  // box drawn as a hexagon, the part each mode picks filled -- `TOOL_ICON_FILLS`). Keyed apart from the toolbar's own buttons
  // (`mode-*`), which keep their names alone.
  'select-point': 'M12 3l8 4.5v9L12 21l-8-4.5v-9z M4 7.5l8 4.5 8-4.5 M12 12v9',
  'select-edge': 'M12 3l8 4.5v9L12 21l-8-4.5v-9z M4 7.5l8 4.5 8-4.5 M12 12v9',
  'select-face': 'M12 3l8 4.5v9L12 21l-8-4.5v-9z M4 7.5l8 4.5 8-4.5 M12 12v9',
  'select-object': 'M12 3l8 4.5v9L12 21l-8-4.5v-9z M4 7.5l8 4.5 8-4.5 M12 12v9',
  extrude: 'M4 15h10v5H4z M9 15V5 M6 8l3-3 3 3',
  inset: 'M3 3h18v18H3z M8 8h8v8H8z',
  bevel: 'M4 20V9l5-5h11v16z M4 9h5V4',
  extend: 'M3 20V8h8v12 M11 14h9 M17 11l3 3-3 3',
  thicken: 'M4 9l8-4 8 4-8 4z M4 9v5l8 4 8-4V9',
  bridge: 'M3 7h5v10H3z M16 7h5v10h-5z M8 10h8 M8 14h8',
  fill: 'M4 4h16v16H4z M12 8v8 M8 12h8',
  clip: 'M4 6h16v12H4z M2 21L22 3',
  mirror: 'M12 3v18 M9 7l-5 5 5 5z M15 7l5 5-5 5z',
  knife: 'M3 21l10-10 M13 11l7-7c1 5-2 9-7 7z',
  loopcut: 'M4 5h16v14H4z M12 3v18',
  connect: 'M4 4h16v16H4z M7 17L17 7',
  subdivide: 'M4 4h16v16H4z M12 4v16 M4 12h16',
  merge: 'M5 4l7 8 7-8 M12 12v8',
  collapse: 'M3 12h6 M15 12h6 M6 9l3 3-3 3 M18 9l-3 3 3 3',
  mergemeshes: 'M3 9h10v10H3z M11 5h10v10H11z',
  separate: 'M3 10h7v10H3z M14 4h7v10h-7z',
  flip: 'M12 3v18 M8 8l-4 4 4 4 M16 8l4 4-4 4',
  snapgrid: 'M4 4h16v16H4z M4 9.3h16 M4 14.7h16 M9.3 4v16 M14.7 4v16',
  snapvert: 'M6 4v8a6 6 0 0 0 12 0V4 M6 8h4 M14 8h4',
  snapedge: 'M4 20L20 4 M4 13h7v7',
  dissolve: 'M4 4h4 M16 4h4v4 M20 16v4h-4 M8 20H4v-4 M4 8v0 M11 4h2 M20 11v2 M11 20h2 M4 11v2',
  // Combine Faces (Dissolve in Face mode): two faces made one, the edge between them going.
  combine: 'M3 6h18v12H3z M12 9v1 M12 14v1',
  delete: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13',
  selectall: 'M4 4h16v16H4z M8 12l3 3 5-6',
  invert: 'M4 4h16v16H4z M4 20L20 4',
  grow: 'M4 4h16v16H4z M12 8v8 M8 12h8',
  shrink: 'M4 4h16v16H4z M8 12h8',
  loop: 'M12 5a7 7 0 1 0 0 14a7 7 0 1 0 0-14z',
  ring: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8z',
  ribs: 'M4 6h16 M4 12h16 M4 18h16 M9 4v16',
  'uv-editor': 'M4 4h16v16H4z M9 4v16 M4 9h16',
  displace: 'M3 17c3-6 6-6 9-2s6 4 9-2 M3 21h18',
  sculpt: 'M14 4l6 6-9 9H5v-6z',
  vlayer: 'M12 4l8 4-8 4-8-4z M4 12l8 4 8-4 M4 16l8 4 8-4',
  // A texture's picker (the blend layer's): a picture.
  texture: 'M4 5h16v14H4z M4 16l5-5 4 4 3-3 4 4 M15.5 9h.01',
};

/** A tool's picture as an SVG, or '' for a tool with none. */
/**
 * The filled parts over a tool's strokes, each its path and its opacity (1 when not given): the selection modes' picked part
 * (2026-12-04) -- the box's corner, one edge, one face, or the whole box shaded face by face.
 */
export const TOOL_ICON_FILLS: Record<string, readonly { d: string; opacity?: number }[]> = {
  // Made apart at a glance (2026-12-04: "the icons basically look all the same. make them more distinct"): the box's outline
  // thin (`TOOL_ICON_THIN`), the picked part bold -- one big dot, one heavy edge, a solid face, a solid box.
  // One vertex and one edge, each big against the thin box (2026-12-04: "the vertex should just have a single vertex shown, and
  // same for edge"): the front corner where the three edges meet, a large dot; the front edge below it, a heavy bar.
  'select-point': [{ d: 'M12 8.4a3.6 3.6 0 1 1 0 7.2a3.6 3.6 0 1 1 0-7.2z' }],
  'select-edge': [{ d: 'M10.1 12h3.8v9h-3.8z' }],
  'select-face': [{ d: 'M12 12l8-4.5v9L12 21z' }, { d: 'M12 3l8 4.5-8 4.5-8-4.5z', opacity: 0.25 }],
  'select-object': [
    { d: 'M4 7.5l8 4.5v9l-8-4.5z' },
    { d: 'M12 12l8-4.5v9L12 21z', opacity: 0.7 },
    { d: 'M12 3l8 4.5-8 4.5-8-4.5z', opacity: 0.45 },
  ],
};
/** The icons whose outline is drawn thin, under bold filled parts (the selection modes, 2026-12-04). */
const TOOL_ICON_THIN = new Set(['select-point', 'select-edge', 'select-face', 'select-object']);

export const toolIconSvg = (id: string): string => {
  const d = TOOL_ICON_PATHS[id];
  if (!d) return '';
  const fills = (TOOL_ICON_FILLS[id] ?? []).map((f) => `<path d="${f.d}" fill="currentColor" stroke="none"${f.opacity !== undefined ? ` fill-opacity="${f.opacity}"` : ''}/>`).join('');
  const thin = TOOL_ICON_THIN.has(id) ? ' stroke-width="1.4"' : '';
  return `<svg class="fx-ico fx-tool-ico" viewBox="0 0 24 24" aria-hidden="true">${fills}<path d="${d}"${thin}/></svg>`;
};
