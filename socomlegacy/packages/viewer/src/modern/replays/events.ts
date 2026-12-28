/** Compact replay chronology. Browser adaptation, one existing camera and one existing clip selection. */
import { icon, type IconName } from '../icons';
import { mountWatchRoster } from './watchRoster';
import { eventPanel } from './eventsPanel';
import { linkedPlayer } from './opening';
import { rowOf } from './viewerKeys';
import { clipHighlights, killClip, type KillHighlight } from './clipHighlights';
import type { ReplayClips } from './clips';
import type { SpectatorControls } from './stage';
import { clockText, type TransportClient } from './transport';
import './events.css';

type Selection = Pick<ReplayClips, 'busy' | 'pending' | 'range' | 'selectRange' | 'looping' | 'setLoop'>;
export interface ReplayEvents {
  render(): void;
  next(): void;
  dismiss(back?: boolean): boolean;
  wrap(passes: number): void;
  dispose(): void;
}

/** Last event at or before the playhead. Equal ticks retain the recording's sequence. */
function cursor(list: readonly KillHighlight[], tick: number): number {
  let lo = 0, hi = list.length;
  while (lo < hi) {
    const i = (lo + hi) >>> 1;
    if (list[i]!.tick <= tick) lo = i + 1;
    else hi = i;
  }
  return lo - 1;
}

let panelId = 0;

export function mountReplayEvents(
  world: HTMLElement, client: TransportClient, camera: SpectatorControls, clips: Selection,
  shortcut: string | null = rowOf({ kind: 'next-event' })!.shortcut,
): ReplayEvents {
  const doc = world.ownerDocument;
  const box = (cls: string) => { const el = doc.createElement('div'); el.className = 'cx-events' + cls; return el; };
  const root = box(''), identity = box('__identity'), panel = box('__panel'), nav = box('__nav'), rows = box('__rows'), angles = box('__angles');
  const feed = box('__feed'), footer = box('__footer');
  feed.id = 'cx-events-' + ++panelId;
  feed.setAttribute('role', 'group');
  feed.setAttribute('aria-label', 'Match events');
  root.dataset['replayEvents'] = '';
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-label', 'Players and match events');
  let feedOpen = false;
  let disposed = false, expanded = true, browsing = false, mine = false, both = false;
  let selected: KillHighlight | null = null, all: KillHighlight[] = [], list: KillHighlight[] = [];
  let source: typeof client.segment | undefined, indexKey = '', rowKey = '', hovered = false;
  let highlighted = -1;
  let capacity = 3;
  const locked = () => disposed || clips.busy || clips.pending || client.state !== 'open' || !!client.held?.();
  const button = (label: string, action: () => void): HTMLButtonElement => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.title = label;
    b.setAttribute('aria-label', label);
    b.addEventListener('mousedown', e => e.preventDefault());
    b.addEventListener('click', () => {
      if (locked() || !root.contains(b) || b.closest('[hidden]')) return;
      action();
      render();
    });
    return b;
  };
  const tool = (key: string, glyph: IconName, label: string, run: () => void) => {
    const b = button(label, run);
    b.dataset['eventsAction'] = key;
    b.append(icon(glyph, {}, doc));
    return b;
  };
  const name = doc.createElement('strong'), resize = doc.createElement('span');
  function dismiss(back = false): boolean {
    layout.cancel();
    if (!back || feed.hidden) return false;
    selectPanel(false);
    render();
    return true;
  }
  const player = (direction: number) => {
    dismiss();
    const roster = client.roster().filter(p => p.role === 'player' &&
      (p.team === 'seal' || p.team === 'terrorist') && camera.canFollow?.(p.id) === 'yes');
    const i = roster.findIndex(p => p.id === camera.followed?.());
    const next = roster[i < 0 ? 0 : (i + direction + roster.length) % roster.length];
    if (next && camera.follow?.(next.id)) both = false;
  };
  const prevPlayer = tool('previous-player', 'chevron-left', 'Previous player', () => player(-1));
  const nextPlayer = tool('next-player', 'chevron-right', 'Next player', () => player(1));
  identity.append(prevPlayer, name, nextPlayer);
  const browse = tool('browse', 'event-list', 'Browse all events', () => { browsing = !browsing; expanded = true; });
  const count = doc.createElement('span');
  browse.append(count);
  const filter = button('Filter by watched player', () => { mine = !mine; expanded = true; });
  filter.dataset['eventsAction'] = 'filter';
  const filterLabel = doc.createElement('span');
  filter.append(icon('filter-list', {}, doc), filterLabel);
  const collapse = tool('collapse', 'minus', 'Minimize panel', () => {
    dismiss();
    expanded = !expanded;
    browsing = false;
    if (!expanded && root.contains(doc.activeElement)) collapse.focus({ preventScroll: true });
  });
  const roster = mountWatchRoster(doc, client, camera, locked, () => { both = false; render(); }, prevPlayer);
  roster.el.id = 'cx-roster-' + panelId;
  const players = tool('roster', 'players', 'Players', () => selectPanel(false));
  players.append('Players');
  players.setAttribute('aria-controls', roster.el.id);
  const toggle = tool('events', 'event-list', 'Events', () => selectPanel(true));
  const total = doc.createElement('span');
  toggle.append('Events', total);
  toggle.setAttribute('aria-controls', feed.id);
  function selectPanel(events: boolean): void {
    layout.cancel();
    feedOpen = events;
    (events ? toggle : players).focus({ preventScroll: true });
  }
  function showPanels(): void {
    const visible = expanded && feedOpen && !!all.length;
    if (footer.hidden !== !expanded) footer.hidden = !expanded;
    if (feed.hidden !== !visible) {
      // Next event can be pressed from a player row. Keep focus inside the
      // viewer when that row (or a previously focused event) disappears.
      if (visible && roster.el.contains(doc.activeElement)) toggle.focus({ preventScroll: true });
      if (expanded && !visible && feed.contains(doc.activeElement)) players.focus({ preventScroll: true });
      feed.hidden = rows.hidden = nav.hidden = !visible;
      hovered = false;
      rowKey = '';
    }
    if (roster.el.hidden !== (!expanded || visible)) roster.el.hidden = !expanded || visible;
    if (toggle.getAttribute('aria-pressed') !== String(visible)) {
      toggle.setAttribute('aria-pressed', String(visible));
      players.setAttribute('aria-pressed', String(!visible));
    }
    if (collapse.getAttribute('aria-expanded') !== String(expanded)) {
      collapse.setAttribute('aria-expanded', String(expanded));
      collapse.title = expanded ? 'Minimize panel' : 'Show panel';
      collapse.setAttribute('aria-label', collapse.title);
      collapse.replaceChildren(icon(expanded ? 'minus' : 'plus', {}, doc));
    }
  }
  const here = () => {
    const row = selected ? list.indexOf(selected) : -1;
    return row < 0 ? cursor(list, client.serverTick()) : row;
  };
  const previous = tool('previous', 'chevron-left', 'Previous event', () => choose(list[here() - 1]));
  const advance = () => choose(list[here() + 1]);
  const next = tool('next', 'chevron-right', 'Next event', advance);
  if (shortcut) {
    next.title += ' (' + shortcut + ')';
    next.setAttribute('aria-keyshortcuts', shortcut);
  }
  identity.append(collapse);
  nav.append(browse, filter, previous, next, angles);
  const change = tool('switch', 'refresh', 'Switch POV at this moment', () => { switchView(); });
  change.append('POV');
  const alternate = tool('both', 'players', 'Both POVs · alternate each repeat', () => {
    if (!both && validOther() === null) return;
    both = !both;
    if (both) clips.setLoop(true);
  });
  angles.append(change, alternate);
  footer.append(players, toggle, resize);
  feed.append(rows, nav);
  panel.append(identity, roster.el, feed, footer);
  root.append(panel);
  world.append(root);
  const layout = eventPanel(world, root, rows, name, resize, locked, n => {
    if (disposed || n === capacity) return;
    capacity = n;
    rowKey = '';
    render();
  });
  for (const region of [rows, roster.el]) region.addEventListener('focusin', e => {
    const target = e.target as HTMLButtonElement;
    if (target.tagName !== 'BUTTON') return;
    const row = target.getBoundingClientRect(), bounds = region.getBoundingClientRect();
    // DOMRects include Arc zoom. scrollTop is in the scrollport's own pixels.
    const scale = bounds.height && region.offsetHeight ? region.offsetHeight / bounds.height : 1;
    if (row.bottom > bounds.bottom) region.scrollTop += (row.bottom - bounds.bottom) * scale;
    else if (row.top < bounds.top) region.scrollTop -= (bounds.top - row.top) * scale;
  });
  rows.addEventListener('pointerenter', () => { hovered = true; });
  rows.addEventListener('pointerleave', () => { hovered = false; });

  function available(id: number, expected: string | null): boolean {
    if (!expected || camera.canFollow?.(id) !== 'yes') return false;
    const seat = client.roster().find(p => p.id === id);
    return seat?.role === 'player' && seat.name === expected && !!selected &&
      linkedPlayer(client.segment?.records ?? [], selected.tick, client.serverTick(), id) !== null;
  }
  function validOther(): number | null {
    if (!selected || !camera.follow || camera.refused?.('pov') || !camera.modes.some(m => m.id === 'pov')) return null;
    const { killerId, killer, victimId, victim } = selected;
    const current = camera.followed?.();
    const range = clips.range(), tick = client.serverTick();
    if (!range || tick < range.start || tick >= range.end || selected.tick < range.start || selected.tick >= range.end) return null;
    const seat = client.roster().find(p => p.id === current);
    if (!seat || seat.role !== 'player' || seat.name !== (current === killerId ? killer : victim)) return null;
    if (current === killerId && available(victimId, victim)) return victimId;
    if (current === victimId && available(killerId, killer)) return killerId;
    return null;
  }
  function switchView(): void {
    const id = validOther();
    if (id === null || !camera.follow?.(id, 'event')) { both = false; return; }
    if (camera.current() !== 'pov') camera.set('pov');
  }
  function choose(event?: KillHighlight): void {
    if (!event) return;
    dismiss();
    const range = killClip(event, client.segment!.header.tickHz);
    if (range.start >= range.end) return;
    selected = event;
    both = false;
    if (rows.contains(doc.activeElement)) browse.focus({ preventScroll: true });
    browsing = false;
    expanded = feedOpen = true;
    clips.setLoop(false);
    clips.selectRange(range);
    clips.setLoop(true, 'start');
    if (available(event.killerId, event.killer) && camera.follow?.(event.killerId, 'event')
        && camera.current() !== 'pov' && camera.modes.some(m => m.id === 'pov') && !camera.refused?.('pov')) camera.set('pov');
  }
  function row(event: KillHighlight): HTMLButtonElement {
    const stamp = clockText(event.tick - client.span().start, client.segment!.header.tickHz);
    const a = event.killer ?? 'Unknown', b = event.victim ?? 'Unknown';
    const label = [event.round === null ? '' : `Round ${event.round}`, stamp, `${a} → ${b}`, event.weapon].filter(Boolean).join(' · ');
    const r = button(label, () => choose(event));
    r.dataset['eventId'] = String(event.id);
    for (const [text, team] of [[stamp, null], [a, event.killerTeam], ['→', null], [b, event.victimTeam]] as const) {
      const part = doc.createElement('span');
      if (team) part.dataset['team'] = team;
      if (!r.firstChild && stamp.length === 4) part.dataset['short'] = '';
      part.textContent = text;
      r.append(part);
    }
    return r;
  }
  function render(): void {
    if (disposed) return;
    const segment = client.segment;
    if (segment !== source) {
      source = segment;
      dismiss();
      all = segment ? clipHighlights(segment.records, client.span()) : [];
      indexKey = rowKey = '';
      selected = null;
      both = feedOpen = browsing = false;
      total.textContent = String(all.length);
      toggle.disabled = !all.length;
      toggle.title = all.length ? 'Events' + (shortcut ? ' · Next event (' + shortcut + ')' : '') : 'No events in this recording';
      toggle.setAttribute('aria-label', 'Events, ' + all.length);
    }
    const blocked = locked();
    if (root.inert !== blocked) root.inert = blocked;
    if (blocked) dismiss();
    // Recording borrows the clock and suspends looping until it restores the saved playhead.
    if (clips.busy) return;
    showPanels();
    if (!roster.el.hidden) roster.render();
    const watched = camera.followed?.(), seat = client.roster().find(p => p.id === watched);
    const label = seat?.name ?? camera.modes.find(m => m.id === camera.current())?.label ?? 'Camera';
    if (name.dataset['team'] !== (seat?.team ?? '')) name.dataset['team'] = seat?.team ?? '';
    if (name.textContent !== label) {
      name.textContent = label;
      name.title = label + ' · Drag to move panel';
    }
    if (!seat) mine = false;
    const key = mine ? `${watched}:${label}` : 'all';
    if (key !== indexKey) {
      indexKey = key;
      list = !mine ? all : all.filter(e => (e.killerId === watched && e.killer === label) || (e.victimId === watched && e.victim === label));
      rowKey = '';
    }
    const range = clips.range();
    if (!range || (selected && (selected.tick < range.start || selected.tick >= range.end ||
        client.serverTick() < range.start || client.serverTick() >= range.end))) selected = null;
    if (!selected || !clips.looping()) both = false;
    const other = validOther();
    const hide = !selected || !camera.modes.some(m => m.id === 'pov') || !!camera.refused?.('pov');
    if (angles.hidden !== hide) angles.hidden = hide;
    if (change.disabled !== (other === null)) change.disabled = other === null;
    if (alternate.disabled !== (other === null && !both)) alternate.disabled = other === null && !both;
    if (alternate.getAttribute('aria-pressed') !== String(both)) alternate.setAttribute('aria-pressed', String(both));
    if (feed.hidden) return;
    if (rowKey && (hovered || rows.contains(doc.activeElement)) && !browsing && expanded && !selected) return;
    const i = here();
    const start = browsing ? 0 : Math.max(0, Math.min(i - Math.floor(capacity / 2), list.length - capacity));
    const renderKey = `${start}/${browsing ? '' : i}/${expanded}/${browsing}/${seat !== undefined}/${selected?.id}`;
    if (renderKey === rowKey) {
      // Keep the browsing list and its scroll position. Only two rows can change at a time.
      if (browsing && highlighted !== i) {
        rows.children.item(highlighted)?.removeAttribute('aria-current');
        rows.children.item(i)?.setAttribute('aria-current', 'true');
        previous.disabled = i <= 0;
        next.disabled = i + 1 >= list.length;
        highlighted = i;
      }
      return;
    }
    highlighted = i;
    rowKey = renderKey;
    count.textContent = String(list.length);
    filterLabel.textContent = mine ? 'Player' : 'All';
    filter.setAttribute('aria-pressed', String(mine));
    filter.disabled = !seat;
    previous.disabled = i <= 0;
    next.disabled = i + 1 >= list.length;
    browse.setAttribute('aria-expanded', String(browsing));
    rows.toggleAttribute('data-browse', browsing);
    const visible = browsing ? list : list.slice(start, start + capacity);
    const focused = doc.activeElement;
    const keep = focused && rows.contains(focused) ? focused.getAttribute('data-event-id') : null;
    if (!visible.length) rows.textContent = 'No events for this player';
    else rows.replaceChildren(...visible.map(e => {
      const r = row(e);
      if (e === list[i]) r.setAttribute('aria-current', 'true');
      return r;
    }));
    if (keep) (rows.querySelector<HTMLButtonElement>(`[data-event-id="${keep}"]`) ?? browse).focus({ preventScroll: true });
  }
  return {
    render,
    dismiss,
    next() {
      if (locked()) return;
      render();
      advance();
      render();
    },
    wrap(passes) {
      if (both && clips.looping() && !locked() && passes % 2 === 1) switchView();
    },
    dispose() {
      disposed = true;
      layout.dispose();
      root.remove();
    },
  };
}
