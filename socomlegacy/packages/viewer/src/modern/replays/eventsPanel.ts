/** Local replay layout. Only the two grips capture a pointer. No saved preferences or game input. */
export function eventPanel(world: HTMLElement, root: HTMLElement, rows: HTMLElement, move: HTMLElement,
  resize: HTMLElement, locked: () => boolean, capacity: (n: number) => void) {
  const win = world.ownerDocument.defaultView!;
  const tool = (selector: string) => world.closest('.cx-replay__main')?.querySelector(selector);
  let moved = false;
  const clamp = (x: number, min: number, max: number) => Math.max(0, Math.min(max, Math.max(min, x)));
  let drag: { grip: HTMLElement; id: number; x: number; y: number; rect: DOMRect; count: number; rosterHeight: number } | null = null;
  let requested = 3, preferredWidth = 0;
  const roster = root.querySelector<HTMLElement>('.cx-events__roster')!;
  const feed = rows.parentElement!;
  const panel = move.closest<HTMLElement>('.cx-events__panel')!;
  const scale = () => parseFloat(win.getComputedStyle(panel).getPropertyValue('zoom')) || 1;
  // Both views share a single width. Store it unscaled so the preferred
  // width follows the controls through fullscreen and viewport changes.
  function syncWidth(stage: ReturnType<typeof bounds>): void {
    if (!preferredWidth) return;
    root.style.width = Math.min(preferredWidth * scale(), stage.right) + 'px';
  }
  const rowHeight = () => rows.querySelector('button')?.getBoundingClientRect().height ||
    (win.matchMedia?.('(pointer: coarse)').matches ? 44 : 27);
  function bounds() {
    const stage = world.getBoundingClientRect();
    const dock = tool('.cx-replay__transport')?.getBoundingClientRect(), tools = tool('.cx-arc-corner')?.getBoundingClientRect();
    const height = dock?.height ? Math.min(stage.height, dock.top - stage.top - 6) : stage.height;
    const right = tools?.width ? tools.left - stage.left - 6 : stage.width;
    const below = tools?.height ? tools.bottom - stage.top + 6 : 0;
    return { left: stage.left, top: stage.top, width: stage.width, height, right, below };
  }
  function position(stage: ReturnType<typeof bounds>, box: DOMRect, x: number, y: number): void {
    let left = clamp(x, 0, stage.width - box.width), top = clamp(y, 0, stage.height - box.height);
    if (left + box.width > stage.right && top < stage.below) {
      if (box.width <= stage.right) left = stage.right - box.width;
      else top = stage.below;
    }
    root.style.left = left + 'px';
    root.style.top = top + 'px';
  }
  function fit(): void {
    const stage = bounds();
    if (!stage.width || stage.height <= 0) return;
    const zoom = scale();
    syncWidth(stage);
    const inset = parseFloat(win.getComputedStyle(tool('.cx-arc-corner') ?? root).top) || 0;
    const room = Math.max(1, Math.floor((stage.height - Math.max(inset, 8)) / zoom));
    // Constrain the default panel as well as dragged widths. A touch-sized
    // corner can otherwise push the footer over the transport in portrait.
    root.style.setProperty('--panel-limit', Math.max(0, stage.right - inset) + 'px');
    root.style.setProperty('--panel-room', room + 'px');
    const box = root.getBoundingClientRect();
    if (!box.width || !box.height) return;
    if (!rows.hidden && !rows.hasAttribute('data-browse')) {
      const chrome = box.height - rows.getBoundingClientRect().height;
      capacity(clamp(requested, 1, Math.floor((room * zoom - chrome) / rowHeight())));
    }
    const x = box.left - stage.left, y = box.top - stage.top;
    if (root.style.left || x < 0 || y < 0 || x + box.width > stage.width || y + box.height > stage.height ||
        (x + box.width > stage.right && y < stage.below)) position(stage, box, x, y);
  }
  function cancel(): void {
    if (!drag) return;
    const { grip, id } = drag;
    drag = null;
    if (grip.hasPointerCapture?.(id)) grip.releasePointerCapture(id);
  }
  function reset(): void {
    if (locked()) return;
    cancel();
    for (const key of ['left', 'top', 'width']) root.style.removeProperty(key);
    preferredWidth = 0;
    roster.style.removeProperty('max-height');
    capacity(requested = 3);
  }
  function update(e: PointerEvent): void {
    if (!drag || e.pointerId !== drag.id) return;
    if (locked()) { cancel(); return; }
    const { grip, rect, count } = drag;
    const stage = bounds();
    const x = rect.left - stage.left, y = rect.top - stage.top;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (grip === move) {
      if (!moved && Math.hypot(dx, dy) < 5) return;
      moved = true;
      position(stage, rect, x + dx, y + dy);
    } else {
      const zoom = scale();
      const available = (y < stage.below ? stage.right : stage.width) - x;
      preferredWidth = clamp(rect.width + dx, Math.min(available, 224 * zoom), available) / zoom;
      syncWidth(stage);
      if (rows.hidden) {
        const chrome = rect.height - drag.rosterHeight;
        const h = clamp(rect.height + dy, chrome + 56 * zoom, stage.height - y);
        roster.style.maxHeight = `min(${(h - chrome) / zoom}px, var(--roster-room))`;
        return;
      }
      const height = rowHeight();
      const used = root.getBoundingClientRect().bottom - stage.top;
      const room = Math.max(1, rows.childElementCount + Math.floor((stage.height - used) / height));
      requested = clamp(count + Math.round(dy / height), 1, room);
      capacity(requested);
    }
  }
  resize.title = 'Resize panel · Double-click to reset';
  resize.addEventListener('dblclick', reset);
  for (const grip of [move, resize]) {
    grip.dataset['panelGrip'] = grip === move ? 'move' : 'resize';
    grip.addEventListener('pointerdown', e => {
      if (drag || e.button !== 0 || locked()) return;
      moved = false;
      e.preventDefault();
      drag = { grip, id: e.pointerId, x: e.clientX, y: e.clientY, rect: root.getBoundingClientRect(),
        count: rows.childElementCount || requested, rosterHeight: roster.getBoundingClientRect().height };
      try { grip.setPointerCapture?.(e.pointerId); } catch { cancel(); }
    });
    grip.addEventListener('pointermove', update);
    for (const type of ['pointercancel', 'lostpointercapture', 'pointerup'] as const) {
      grip.addEventListener(type, e => { if (drag?.id === e.pointerId) cancel(); });
    }
  }
  // Changing camera, collapsing and fullscreen can all change the available space.
  const observer = win.ResizeObserver && new win.ResizeObserver(fit);
  observer?.observe(world);
  observer?.observe(root);
  observer?.observe(feed);
  for (const target of [tool('.cx-replay__transport'), tool('.cx-arc-corner')]) if (target) observer?.observe(target);
  win.addEventListener('blur', cancel);
  return {
    cancel,
    dispose() { cancel(); observer?.disconnect(); win.removeEventListener('blur', cancel); },
  };
}
