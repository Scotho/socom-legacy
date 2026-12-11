/**
 * The Geometry mode tools' pictures (the Forge's owner (OT.R112), 2026-12-02: "have an icon and text for each tool" in the tools panel;
 * a browser adaptation, FG.R2: editor icons, no original): strokes on a 24-unit square, the editor's icons' style
 * (`.fx-ico`), by the tool's id (`GeometryEditor.button`). Shown beside each tool's name in the viewport's tools panel
 * (`./toolsPanel`); the row under the toolbar keeps its names alone.
 */
export const TOOL_ICON_PATHS: Record<string, string> = {
  // The selection modes, as the floating panel shows them (the Forge's owner (OT.R112), 2026-12-04: "duplicate the select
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
  sculpt: 'M14 4l6 6-9 9H5v-6z',
  // The Displacement layer's brush modes, each a picture of what it does to the surface (the Forge's owner (crispy, OT.R112),
  // 2026-12-05: "remove the colors from the buttons, instead you can use icons"): Raise / Lower a bump under an arrow both
  // ways (one brush, Shift lowering: 2026-12-05), a rough line made gentle, bumps pressed onto one level, a dashed level
  // the surface is lifted to, and an eraser over the flat surface it leaves.
  // Raise and Lower apart (2026-12-07: "split the raise/lower in two brushes"): a bump under an arrow up, a dip under one down.
  'disp-raise': 'M3 20h4c2 0 3-6 5-6s3 6 5 6h4 M12 3v8 M9 5.5l3-2.5 3 2.5',
  'disp-lower': 'M3 14h4c2 0 3 6 5 6s3-6 5-6h4 M12 3v8 M9 8.5l3 2.5 3-2.5',
  // Move: a bump grabbed and carried, the arrows its four ways (2026-12-05: "add a displacement move brush").
  'disp-move': 'M3 20h4c2 0 3-5 5-5s3 5 5 5h4 M12 2v9 M9.5 4.5L12 2l2.5 2.5 M9.5 8.5L12 11l2.5-2.5 M7.5 6.5h9',
  'disp-smooth': 'M3 8l3-4 3 6 3-6 3 6 3-6 3 4 M3 18c3-3 6-3 9 0s6 3 9 0',
  'disp-flatten': 'M3 16h18 M3 20h18 M7 4v8 M4 9l3 3 3-3 M17 4v8 M14 9l3 3 3-3',
  'disp-set': 'M3 20h18 M3 7h3 M9 7h6 M18 7h3 M12 20v-9 M9 14l3-3 3 3',
  'disp-erase': 'M4 14l8-8 6 6-6 6H8z M8 10l6 6 M3 21h18',
  // Ramp, Terrace and Noise (the Forge's owner (crispy, OT.R112), 2026-12-07: "sure add those"): a slope between two
  // levels, steps climbing, and a rough line.
  'disp-ramp': 'M3 20h18 M3 17h4l10-9h4 M7 17v.01 M17 8v.01',
  'disp-terrace': 'M3 20h18 M3 20v-3h5v-4h5v-4h5V5h3',
  'disp-noise': 'M3 20h18 M3 14l2-3 2 4 2-6 2 5 2-4 2 5 2-6 2 4 2-2',
  // The Sculpt tool's Subdivision Actions and Level Down / Up (the Forge's owner, 2026-12-08: "in sculpt mode, also add icons to the
  // action buttons"): a face cut in a grid; that grid pressed flat (an arrow down onto a line); the grid struck out;
  // a small grid with a minus or a plus beside it.
  displace: 'M4 4h16v16H4z M4 9.3h16 M4 14.7h16 M9.3 4v16 M14.7 4v16',
  bakedisplace: 'M4 3h16v10H4z M4 8h16 M9.3 3v10 M14.7 3v10 M12 15v5 M9.5 17.5L12 20l2.5-2.5 M4 21h16',
  undisplace: 'M4 4h16v16H4z M4 12h16 M12 4v16 M7 7l10 10 M17 7L7 17',
  sculptLevelDown: 'M3 5h12v12H3z M3 11h12 M9 5v12 M17 20h5',
  sculptLevelUp: 'M3 5h12v12H3z M3 11h12 M9 5v12 M17 20h5 M19.5 17.5v5',
  // The paint tools' modes in the palette (the Forge's owner (crispy, OT.R112), 2026-12-08: "add the paint/sample/apply buttons to the left
  // floating pallete ... also add icons"): a brush laying a stroke, a dropper taking a drop, a bucket pouring onto a face.
  'paint-paint': 'M19 3l2 2-8 8-2-2z M11 11c-2.5 0-4 1.5-4 4 0 1.5-1 2.5-3 3 3.5 1 8 0 9-5',
  'paint-sample': 'M15 4l5 5 M17.5 2.5a2 2 0 0 1 3 3l-2 2-3-3z M15.5 6.5L6 16l-1 3 3-1 9.5-9.5 M4 21h.01',
  'paint-apply': 'M6 11l6-6 7 7-6 6z M6 11h13 M20 15c0 1.5 1 2.5 1 3.5a1.5 1.5 0 0 1-3 0c0-1 1-2 2-3.5 M3 21h11',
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
