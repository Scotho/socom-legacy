// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createToolSettingsDock } from '../../src/forge/toolSettingsDock';

/** The microtasks run (a MutationObserver's callbacks), a bounded number of rounds. */
const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

// The Tool panel (the Forge's owner (crispy, OT.R112), 2026-12-04: "the whole app freezes when I try to open the create geometry tool"): its watch
// set the empty line's `hidden` on every check, and that write is a record of its own -- an endless round of checks.
describe('the Tool panel: a tool showing its settings settles', () => {
  it('a panel added and shown: one bring-forward, the empty line hidden, no round of checks after', async () => {
    let shown = 0;
    const dock = createToolSettingsDock(document, () => { shown++; });
    document.body.append(dock.root);
    const panel = document.createElement('div');
    panel.hidden = true;
    dock.host().append(panel);
    await settle();
    panel.hidden = false;
    await settle();
    expect(shown).toBe(1);
    expect(dock.root.querySelector<HTMLElement>('.fx-tool-settings-empty')!.hidden).toBe(true);
    // Its rows drawn again, many times: nothing new shown, no bring-forward.
    for (let i = 0; i < 5; i++) panel.replaceChildren(document.createElement('span'));
    await settle();
    expect(shown).toBe(1);
    // Hidden: the empty line back.
    panel.hidden = true;
    await settle();
    expect(dock.root.querySelector<HTMLElement>('.fx-tool-settings-empty')!.hidden).toBe(false);
    dock.dispose();
  });

  it('the watch goes quiet: no record left once it has settled', async () => {
    let calls = 0;
    const dock = createToolSettingsDock(document, () => undefined);
    const spy = new MutationObserver((r) => { calls += r.length; });
    spy.observe(dock.root, { subtree: true, attributes: true, childList: true });
    const panel = document.createElement('div');
    dock.host().append(panel);
    await settle();
    const after = calls;
    await settle();
    expect(calls).toBe(after);
    spy.disconnect();
    dock.dispose();
  });
});
