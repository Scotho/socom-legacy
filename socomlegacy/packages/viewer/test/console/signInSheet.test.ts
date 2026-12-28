// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { NAME_ID, PASSWORD_ID } from '../../src/console/render/overlay';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { mountShell } from './shell';

let page: ConsolePage | undefined;
beforeEach(() => { vi.useFakeTimers(); mountShell(document); });
afterEach(() => { page?.dispose(); page = undefined; vi.useRealTimers(); });

const button = (selector: string) => document.querySelector<HTMLButtonElement>('#overlay ' + selector)!;
const submit = () => button('form[data-form="signin"] button[type="submit"]');
const field = (id: string) => document.getElementById(id) as HTMLInputElement;
function type(id: string, value: string) {
  const el = field(id);
  el.focus();
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
function open(names = ['North', 'South']) {
  const a = sampleAdapters();
  const sent = vi.fn(a.session.signIn.bind(a.session));
  a.session.signIn = sent;
  a.session.remembers = () => true;
  page = bootConsole(document, window, {
    ...a, data: 'live', states: undefined,
    card: { ...a.card, names: () => names, personas: () => names.length },
  }, { keymap: false });
  page.ctl.openSignIn();
  page.render();
  return { ctl: page.ctl, sent };
}

describe('Launcher sign-in sheet', () => {
  it('submits once with a visible action, even without an on-screen keyboard', () => {
    const { sent } = open();
    expect(submit()?.textContent).toContain('Sign in');
    type(PASSWORD_ID, 'example');
    button('[data-act="remember"]').click();
    submit().click();
    expect(sent).toHaveBeenCalledWith('North', 'example', false);
    expect(submit().disabled).toBe(true);
    expect(button('[role="dialog"]').getAttribute('aria-busy')).toBe('true');
    expect(button('[data-act="persona"]').disabled).toBe(true);
    submit().click();
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it('uses Next to focus the password on an empty card and never copies a password into markup', () => {
    const { sent } = open([]);
    expect(submit()?.textContent).toContain('Next');
    type(NAME_ID, 'West');
    submit().click();
    expect(document.activeElement).toBe(field(PASSWORD_ID));
    expect(sent).not.toHaveBeenCalled();
    type(PASSWORD_ID, 'private-input');
    expect(document.getElementById('overlay')!.innerHTML).not.toContain('private-input');
    submit().click();
    expect(sent).toHaveBeenCalledWith('West', 'private-input', true);
  });

  it.each(['pointer', 'pad', 'keyboard'])('switching profiles with %s clears the previous password and refusal', (via) => {
    const { ctl } = open();
    type(PASSWORD_ID, 'example');
    ctl.S.si.error = 'First profile only';
    ctl.render();
    const first = button('[role="radio"]');
    if (via === 'pointer') button('[data-act="persona"][data-i="1"]').click();
    if (via === 'pad') { ctl.padPress('up'); ctl.padPress('up'); ctl.padPress('right'); }
    if (via === 'keyboard') {
      first.focus();
      first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      expect(document.activeElement).toBe(button('[role="radio"][aria-checked="true"]'));
    }
    expect(ctl.S.si.persona).toBe(1);
    expect(field(PASSWORD_ID).value).toBe('');
    expect(document.querySelector('#overlay [role="alert"]')).toBeNull();
    expect(button('[role="radio"][aria-checked="true"]').textContent).toContain('South');
  });

  it('associates the error with the field and clears it when editing', () => {
    open();
    submit().click();
    const error = document.querySelector('#overlay [role="alert"]')!;
    expect(error.id).toBeTruthy();
    expect(field(PASSWORD_ID).getAttribute('aria-describedby')).toBe(error.id);
    type(PASSWORD_ID, 'x');
    expect(field(PASSWORD_ID).hasAttribute('aria-describedby')).toBe(false);
  });
});
