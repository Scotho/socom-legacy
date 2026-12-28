import { OSK_ROWS } from '../grammar';
import { btn, esc, ico } from '../icons';

const WIDE: readonly [string, string][] = [['SHIFT', 'l2'], ['SPACE', 'triangle'], ['DELETE', 'square'], ['SIGN IN', 'r2']];

/**
 * LATER 3236 (the owner, 2026-12-22: "Anytime that we would be displaying the on-screen keyboard while a mobile device is
 * detected, render another button above"; a browser adaptation): the button over the on-screen keyboard on a device with a
 * keyboard of its own; `own`, that one is typing and the button goes back. Shown where the on-screen one is (the sheet).
 */
export function ownKeysHtml(deviceKeys: boolean | undefined, own: boolean | undefined): string {
  if (!deviceKeys) return '';
  return `<button type="button" class="cx-ownkeys" data-act="own-keys" data-fk="own-keys">${ico('keyboard')}<span>${own ? 'On-screen keyboard' : 'Use device keyboard'}</span></button>`;
}

/**
 * The OnScreenKeyboard (the prototype's grid, ten columns and the wide row): `act` names the dialog's key verb, `done`
 * the Done key's word ("named for the action", the OnScreenKeyboard README).
 */
export function oskHtml(k: { kr: number; kc: number; shift: boolean; focused: boolean }, act: string, done: string, rows: readonly string[] = OSK_ROWS): string {
  return `<div class="cx-osk" role="group" aria-label="On-screen keyboard">
        ${rows.map((r, ri) => `<div class="cx-osk__row">${r.split('').map((ch0, ci) => {
          const ch = k.shift ? ch0.toUpperCase() : ch0;
          return `<button type="button" class="cx-osk__key ${k.focused && k.kr === ri && k.kc === ci ? 'is-focused' : ''}" data-act="${act}" data-r="${ri}" data-c="${ci}" data-fk="${act}-${ri}-${ci}">${esc(ch)}</button>`;
        }).join('')}</div>`).join('')}
        <div class="cx-osk__row is-wide">${WIDE.map(([w], wi) => `<button type="button" class="cx-osk__key is-word ${wi === 3 ? 'is-done' : ''} ${wi === 0 && k.shift ? 'is-on' : ''} ${k.focused && k.kr === 4 && k.kc === wi ? 'is-focused' : ''}" data-act="${act}" data-r="4" data-c="${wi}" data-fk="${act}-4-${wi}">${wi === 1 ? btn('triangle') : wi === 2 ? btn('square') : ''}${wi === 3 ? done : w}</button>`).join('')}</div>
      </div>`;
}
