/**
 * The overlay marks' pictures (the Forge's owner (crispy, OT.R112), 2026-12-02: "redo all the icons for the overlays. instead of a color and a
 * Letter, can we try to have nice icons that match what the object is"; a browser adaptation, FG.R2: editor marks, no
 * original). Each is drawn in strokes on a 24-unit square, as the editor's own icons are, so one path serves the
 * viewport's billboards (a canvas, `drawMark`), a ghost's icon and the page's badges (an SVG, `markSvg`).
 */

/** A picture's strokes: SVG path data on a 24 x 24 square (round caps and joins; a `h.01` is a dot). */
export const MARK_ICON_PATHS: Record<string, string> = {
  // A prop: a box.
  prop: 'M12 3l8 4.5v9L12 21l-8-4.5v-9z M4 7.5l8 4.5 8-4.5 M12 12v9',
  // A spawn: a standing figure.
  spawn: 'M12 3.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5z M7 20.5v-3.5a5 5 0 0 1 10 0v3.5',
  // A respawn point: the spawn's figure, a turning arrow at its shoulder (the owner, 2026-12-02: like the spawn's).
  respawn: 'M10 3.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5z M5 20.5v-3.5a5 5 0 0 1 9.4-2.4 M21 14.5a3.5 3.5 0 1 1-1-2.5 M21 9.8v2.4h-2.4',
  // A hostage: an H, as the game's own hostage icon (the Forge's owner (crispy, OT.R112), 2026-12-03: "revert it back to the
  // \"H\" icon ... to resemeble the in game icons").
  hostage: 'M7 4.5v15 M17 4.5v15 M7 12h10',
  // An NPC: a figure's head and shoulders in a frame.
  npc: 'M5 4h14v16H5z M12 7.5a2.2 2.2 0 1 0 0 4.4a2.2 2.2 0 1 0 0-4.4z M8 17a4 4 0 0 1 8 0',
  // A tactical or extraction zone: an X, as the game's own extraction icon (the Forge's owner (crispy, OT.R112),
  // 2026-12-03: "make the extraction icon a \"X\" to resemeble the in game icons").
  zone: 'M6 6l12 12 M18 6L6 18',
  // A tactical point: a T (the Forge's owner (crispy, OT.R112), 2026-12-03: "remove the square just make it a T").
  point: 'M5 5h14 M12 5v14.5',
  // A spectator view: a camera.
  view: 'M3 7.5h12v9H3z M15 11l6-3.5v9L15 13',
  // A turret: a gun on a tripod.
  turret: 'M4 8h10v5H4z M14 10.5h7 M9 13v7 M5 20h8',
  // A door: a door in its frame, its handle.
  door: 'M6 21V4h12v17 M3.5 21h17 M14.5 12.5h.01',
  // A ladder: two rails, three rungs.
  ladder: 'M7.5 3v18 M16.5 3v18 M7.5 7.5h9 M7.5 12h9 M7.5 16.5h9',
  // A gate: a fence's posts and rails.
  gate: 'M5 20V6 M19 20V6 M5 9.5h14 M5 15h14 M9.7 9.5V15 M14.3 9.5V15',
  // A damage trigger: a burst.
  damage: 'M12 3l1.8 5.2L19 6l-2.2 5.1L22 12l-5.2 1.8L19 18l-5.2-2.2L12 21l-1.8-5.2L5 18l2.2-5.2L2 12l5.2-1.8L5 6l5.2 2.2z',
  // The bomb start: a round bomb and its fuse.
  bomb: 'M10.5 8.5a6 6 0 1 0 0 12a6 6 0 1 0 0-12z M14.6 10L19 5.6 M19 5.6h.01',
  // A plant site: a target.
  site: 'M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16z M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z M12 12h.01',
  // A switch: a lever on its base.
  switch: 'M5 19.5h14 M12 19.5L16 7 M16 5a2 2 0 1 0 0 4a2 2 0 1 0 0-4z',
  // A context action: a hand's press on a button.
  action: 'M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16z M12 8v5 M12 16.2h.01',
  // A flare: a light's rays round it.
  flare: 'M12 8.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7z M12 2.5v2.5 M12 19v2.5 M2.5 12H5 M19 12h2.5 M5.3 5.3l1.8 1.8 M16.9 16.9l1.8 1.8 M5.3 18.7l1.8-1.8 M16.9 7.1l1.8-1.8',
  // An emitter: a particle effect -- a large spark, a small one and loose motes round them (the owner, 2026-12-02:
  // "make it like a particle effect icon").
  emitter: 'M10 6.5c.6 3.6 2.9 5.9 6.5 6.5-3.6.6-5.9 2.9-6.5 6.5-.6-3.6-2.9-5.9-6.5-6.5 3.6-.6 5.9-2.9 6.5-6.5z M18.5 2.5c.3 1.4 1.1 2.2 2.5 2.5-1.4.3-2.2 1.1-2.5 2.5-.3-1.4-1.1-2.2-2.5-2.5 1.4-.3 2.2-1.1 2.5-2.5z M20 14h.01 M16.5 20.5h.01 M5 4.5h.01',
  // A crane: its mast, its jib and its hook.
  crane: 'M6 21V4h13 M6 8h13 M17 8v5 M15.5 13h3 M3.5 21h5',
};

/** A picture's SVG (its strokes in `currentColor`), for the page's badges. */
export const markSvg = (icon: string): string =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${MARK_ICON_PATHS[icon] ?? ''}"/></svg>`;

/** The dark ink a mark's picture is drawn in, and its outline, in every theme (the marks stand over the world). */
export const MARK_INK = '#0b1418';

/**
 * A mark drawn on a canvas of `size` square: a disc in the kind's colour, outlined dark (the selection's colour, thicker,
 * when `ring` is given), its picture in bold dark strokes over most of it -- dark on bright, as the letters were, so it
 * reads small (the Forge's owner (crispy, OT.R112), 2026-12-02: "really hard to read ... can we make them more legiable"); `square` for a
 * ghost's (a placement not yet made).
 */
export function drawMark(ctx: CanvasRenderingContext2D, mark: { icon: string; colour: string }, size: number,
  opts: { ring?: string; ringWidth?: number; square?: boolean } = {}): void {
  const ringWidth = opts.ringWidth ?? size * 0.06;
  const inset = ringWidth / 2 + 1;
  ctx.beginPath();
  if (opts.square) ctx.rect(inset, inset, size - inset * 2, size - inset * 2);
  else ctx.arc(size / 2, size / 2, size / 2 - inset, 0, Math.PI * 2);
  ctx.fillStyle = mark.colour;
  ctx.fill();
  ctx.lineWidth = ringWidth;
  ctx.strokeStyle = opts.ring ?? MARK_INK;
  ctx.stroke();
  const d = MARK_ICON_PATHS[mark.icon];
  if (!d || typeof Path2D === 'undefined') return;
  // The picture over two thirds of the face, its strokes bold.
  const scale = (size * 0.66) / 24;
  ctx.save();
  ctx.translate((size - 24 * scale) / 2, (size - 24 * scale) / 2);
  ctx.scale(scale, scale);
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = MARK_INK;
  ctx.stroke(new Path2D(d));
  ctx.restore();
}
