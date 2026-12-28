/** Browser adaptation. The recording names the players, the stage reads their bodies at the playhead. */
import { icon } from '../icons';
import type { SpectatorControls } from './stage';
import type { TransportClient } from './transport';

type Seat = ReturnType<TransportClient['roster']>[number];
const LABEL = { yes: 'Alive', dead: 'Dead', absent: 'Absent', wait: 'Loading' };

function sameSeat(a: Seat, b: Seat): boolean {
  return a.id === b.id && a.name === b.name && a.team === b.team && a.role === b.role && a.bot === b.bot;
}

export function mountWatchRoster(
  doc: Document, client: TransportClient, camera: SpectatorControls,
  locked: () => boolean, followed: () => void, fallback: HTMLButtonElement,
): { el: HTMLDivElement; render(): void } {
  const el = doc.createElement('div');
  el.className = 'cx-events__roster';
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', 'Players at this moment');
  const eye = icon('eye', {}, doc);
  eye.dataset['watching'] = '';
  let segment: TransportClient['segment'];
  let seats: Seat[] = [];
  let groups: ReturnType<typeof team>[] = [];

  function row(seat: Seat, side: string, column: HTMLElement) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.dataset['rosterSeat'] = String(seat.id);
    button.dataset['team'] = seat.team!;
    const name = doc.createElement('span'), state = doc.createElement('span');
    name.className = 'cx-events__name';
    name.textContent = seat.name;
    state.className = 'cx-events__state';
    const text = doc.createElement('span');
    button.append(state, name);
    column.append(button);
    button.addEventListener('mousedown', e => e.preventDefault());
    button.addEventListener('click', () => {
      if (locked() || !button.isConnected || column.parentElement !== el || button.parentElement !== column ||
          button.closest('[hidden], [inert]') ||
          button.getAttribute('aria-disabled') === 'true' || segment !== client.segment) return;
      // A seek or round change can replace this occupant between drawing and activation.
      const matches = client.roster().filter(p => p.id === seat.id);
      if (matches.length !== 1 || !sameSeat(matches[0]!, seat) || camera.canFollow?.(seat.id) !== 'yes') return;
      if (camera.follow?.(seat.id)) {
        button.focus({ preventScroll: true });
        followed();
      }
    });

    let watching: boolean | undefined, disabled: boolean | undefined, last: string | undefined;
    function sync(watched: number | null) {
      const status = camera.canFollow?.(seat.id);
      if (watching !== (watched === seat.id)) {
        watching = watched === seat.id;
        button.setAttribute('aria-pressed', String(watching));
        if (watching) button.append(eye);
        else if (eye.parentElement === button) eye.remove();
      }
      const blocked = status !== 'yes' || !camera.follow;
      if (last !== status || disabled !== blocked) {
        last = status;
        disabled = blocked;
        const label = status ? LABEL[status] : 'Unavailable';
        button.dataset['status'] = status ?? 'absent';
        button.setAttribute('aria-disabled', String(disabled));
        const info = `${seat.name}, ${side}${seat.bot ? ', Bot' : ''}, ${label}`;
        button.title = disabled ? info : 'Follow ' + info;
        button.setAttribute('aria-label', button.title);
        text.textContent = label;
        state.replaceChildren(text);
        if (status === 'dead') state.append(icon('skull', {}, doc));
      }
      return status;
    }
    return { seat, button, sync };
  }

  function team(side: 'seal' | 'terrorist', players: Seat[]) {
    const column = doc.createElement('div'), heading = doc.createElement('div');
    const label = doc.createElement('span'), tally = doc.createElement('span');
    column.className = 'cx-events__column';
    column.dataset['side'] = side;
    heading.className = 'cx-events__team';
    heading.setAttribute('role', 'heading');
    heading.setAttribute('aria-level', '3');
    label.textContent = side === 'seal' ? 'SEAL' : 'TER';
    tally.className = 'cx-events__count';
    heading.append(label, tally);
    column.append(heading);
    el.append(column);
    const rows = players.map(p => row(p, label.textContent!, column));
    let alive = -1, unknown = -1;
    function sync(watched: number | null): void {
      let count = 0, missing = 0;
      for (const r of rows) {
        const status = r.sync(watched);
        if (status === 'yes') count++;
        else if (status !== 'dead') missing++;
      }
      if (count === alive && missing === unknown) return;
      alive = count;
      unknown = missing;
      tally.textContent = (unknown ? '?' : alive) + '/' + rows.length;
      const summary = unknown ? `${alive} alive, ${unknown} unknown` : `${alive} of ${rows.length} alive`;
      heading.setAttribute('aria-label', `${label.textContent}, ${summary}`);
    }
    return { rows, sync };
  }

  function render(): void {
    const roster = client.roster(), watched = camera.followed?.() ?? null;
    // Keep each button in place across play, rewind and POV changes, even when a player dies.
    if (segment === client.segment && seats.length === roster.length && seats.every((p, i) => sameSeat(p, roster[i]!))) {
      for (const group of groups) group.sync(watched);
      return;
    }
    const active = groups.flatMap(g => g.rows).find(r => r.button === doc.activeElement);
    const scroll = el.scrollTop;
    segment = client.segment;
    seats = roster.map(p => ({ ...p }));
    groups = [];
    el.replaceChildren();
    const players = seats.filter(p => p.role === 'player');
    const seals = players.filter(p => p.team === 'seal'), ters = players.filter(p => p.team === 'terrorist');
    if (seals.length || ters.length) {
      groups.push(team('seal', seals), team('terrorist', ters));
    } else {
      const empty = doc.createElement('span');
      empty.className = 'cx-events__empty';
      empty.textContent = 'No players at this moment';
      el.append(empty);
    }
    for (const group of groups) group.sync(watched);
    el.scrollTop = scroll;
    if (active) {
      const next = groups.flatMap(g => g.rows).find(r => sameSeat(r.seat, active.seat));
      (next?.button ?? fallback).focus({ preventScroll: true });
    }
  }
  return { el, render };
}
