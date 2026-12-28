/** Browser adaptation. The match owns its canvas and fonts. Only these controls use CSS pixels.
 * Follow the replay viewer's Arc dock (PR #1101) without depending on the replay route. */
import { HUD_GROUPS, type HudGroup } from './hudPreferences';
import { icon, type IconName } from './modern/icons';
import './hudEditor.css';

export const labels: Record<HudGroup, string> = {
  ammo: 'Ammo', compass: 'Compass', health: 'Health and name', timer: 'Timer and count', score: 'Round score',
  voice: 'Voice and teams', stance: 'Stance', prompt: 'Action prompt', progress: 'Progress bar', timerBar: 'Timer bar',
  zoom: 'Zoom', scopeRange: 'Range', pickup: 'Pickup notice', feed: 'Messages', composer: 'Chat input',
  stats: 'Spectator info', help: 'Spectator help',
};

const descriptions: Record<HudGroup, string> = {
  ammo: 'Current count and reserves', compass: 'Heading and objective markers', health: 'Player name and health bar',
  timer: 'Time left and player count', score: 'Rounds won by each team', voice: 'Team and voice indicators',
  stance: 'Current posture', prompt: 'Available interactions', progress: 'Progress of the current action',
  timerBar: 'Timed objective countdown', zoom: 'Current magnification', scopeRange: 'Distance readout',
  pickup: 'Item notifications', feed: 'Chat and match updates', composer: 'Message being typed',
  stats: 'Details for the player in view', help: 'Spectator control hints',
};

export function controls(doc: Document) {
  function make<K extends keyof HTMLElementTagNameMap>(tag: K, parent: HTMLElement, cls = '', text = '') {
    const el = doc.createElement(tag);
    el.className = cls;
    if (text) el.textContent = text;
    parent.append(el); return el;
  }
  function button(parent: HTMLElement, action: string, name: string, glyph?: IconName, caption?: string) {
    const b = make('button', parent);
    b.type = 'button'; b.dataset.hudAction = action; b.title = name; b.setAttribute('aria-label', name);
    if (glyph) b.append(icon(glyph, {}, doc));
    if (caption || !glyph) make('span', b, '', caption ?? name);
    return b;
  }
  const root = doc.createElement('div');
  root.className = 'hud-edit';
  const boxes = new Map<HudGroup, HTMLElement>();
  for (const id of HUD_GROUPS) {
    const box = make('div', root);
    box.dataset.hudGroup = id;
    make('span', box, '', labels[id]);
    make('i', box);
    boxes.set(id, box);
  }
  const guideX = make('div', root, 'guide x'), guideY = make('div', root, 'guide y');
  guideX.hidden = guideY.hidden = true;
  const panel = make('aside', root);
  panel.setAttribute('aria-label', 'Edit HUD');
  const main = make('div', panel, 'hud-tools');
  const scale = make('div', main, 'hud-scale');
  const elements = button(scale, 'elements', 'Choose HUD element', 'display', 'Entire HUD');
  const target = elements.querySelector('span')!;
  elements.append(icon('chevron-right', {}, doc));
  const minus = button(scale, 'minus', 'Decrease HUD scale', 'minus');
  const percent = make('output', scale);
  const plus = button(scale, 'plus', 'Increase HUD scale', 'plus');
  button(scale, 'settings', 'HUD settings', 'settings');
  const dock = button(scale, 'dock', 'Move toolbar to bottom', 'chevron-right');
  const actions = make('div', main, 'hud-actions');
  const group = make('div', actions, 'hud-group-tools');
  button(group, 'all', 'Edit the entire HUD', 'back', 'HUD');
  const move = button(group, 'move', 'Move selected element', undefined, 'Move');
  move.append(icon('chevron-right', {}, doc));
  const hidden = button(actions, 'hidden', 'Show hidden regions', undefined, 'Show hidden');
  hidden.setAttribute('role', 'checkbox');
  hidden.title = 'Show drag handles for hidden HUD elements';
  const common = make('div', actions, 'hud-common');
  const undo = button(common, 'undo', 'Undo', 'reset', 'Undo');
  const reset = button(common, 'reset', 'Reset all');
  const status = make('small', main, 'hud-status');
  status.setAttribute('role', 'status');
  const picker = make('div', main, 'hud-drawer hud-picker');
  const choices = new Map<string, HTMLButtonElement>();
  choices.set('', button(picker, 'pick-all', 'Entire HUD', 'display', 'Entire HUD'));
  for (const id of HUD_GROUPS) {
    const choice = button(picker, 'pick-' + id, labels[id]);
    choice.removeAttribute('title');
    choice.setAttribute('aria-description', descriptions[id]);
    choices.set(id, choice);
  }
  const nudge = make('div', main, 'hud-drawer hud-nudge');
  for (const dir of ['Left', 'Up', 'Down', 'Right']) {
    button(nudge, 'Arrow' + dir, 'Move ' + dir.toLowerCase(), 'back');
  }
  button(nudge, 'home', 'Restore position');

  const dialog = make('div', panel, 'hud-reset');
  dialog.setAttribute('role', 'alertdialog'); dialog.setAttribute('aria-label', 'Reset the entire HUD?');
  make('strong', dialog, '', 'Reset the entire HUD?');
  make('p', dialog, '', 'Restore positions and sizes for play and spectating. HUD scale returns to 100%.');
  const cancel = button(dialog, 'cancel', 'Cancel');
  const confirm = button(dialog, 'confirm', 'Reset all');
  dialog.hidden = true;
  const tip = make('div', root, 'hud-tip');
  tip.setAttribute('role', 'tooltip'); tip.id = 'hud-edit-tip'; tip.hidden = true;
  const heading = make('strong', tip), detail = make('div', tip), gesture = make('div', tip);
  let inspected: HTMLElement | undefined;
  function explain(id?: HudGroup, resize = false) {
    inspected?.classList.remove('is-inspecting');
    inspected?.removeAttribute('aria-describedby');
    inspected = id && boxes.get(id);
    tip.hidden = true;
    if (!id || !inspected || inspected.hidden) return;
    inspected.classList.add('is-inspecting');
    inspected.setAttribute('aria-describedby', tip.id);
    heading.textContent = labels[id];
    detail.textContent = descriptions[id];
    gesture.textContent = resize ? 'Drag to resize' : 'Drag to move · Corner to resize';
    tip.hidden = false;
    // Measure on entry only. Keep the pointer, the region and the controls unobstructed.
    const bounds = root.getBoundingClientRect(), box = inspected.getBoundingClientRect();
    const w = tip.offsetWidth, h = tip.offsetHeight, gap = 8;
    const cx = (box.left + box.right - w) / 2, cy = (box.top + box.bottom - h) / 2;
    const obstacles = [panel, picker].filter(el => !el.hidden).map(el => el.getBoundingClientRect());
    const clamp = (n: number, lo: number, hi: number) => Math.max(lo + gap, Math.min(n, hi - gap));
    const candidates = [[cx, box.top - h - gap], [cx, box.bottom + gap],
      [box.right + gap, cy], [box.left - gap - w, cy]] as const;
    let best = Infinity;
    for (const [x, y] of candidates) {
      const left = clamp(x, bounds.left, bounds.right - w), top = clamp(y, bounds.top, bounds.bottom - h);
      const overlap = (r: DOMRect) => Math.max(0, Math.min(left + w, r.right) - Math.max(left, r.left))
        * Math.max(0, Math.min(top + h, r.bottom) - Math.max(top, r.top));
      const cost = overlap(box) + obstacles.reduce((n, r) => n + overlap(r), 0);
      if (cost < best) {
        best = cost;
        tip.style.left = left - bounds.left + 'px'; tip.style.top = top - bounds.top + 'px';
      }
      if (!best) break;
    }
  }
  return { root, boxes, guideX, guideY, panel, main, elements, target, minus, plus, percent, group, hidden, explain, undo, reset,
    dock, status, picker, choices, move, nudge, dialog, cancel, confirm };
}
