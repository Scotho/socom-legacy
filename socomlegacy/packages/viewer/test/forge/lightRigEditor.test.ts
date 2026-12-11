// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { buildLightRigEditor, colourOf, directionOf, headingOf, rgbOf, type Atmosphere, type LightRigHooks } from '../../src/forge/panels/lightRigEditor';

/**
 * A new empty map's environment editor (a browser adaptation, FG.R2; `buildLightRigEditor`'s doc): the six settings --
 * the light rig, the sky, the fog, the night, the shadows (and the flares' count, read only) -- drawn from the hooks, a
 * field's `input` previewing and its `change` committing one whole `Atmosphere`. Where it is shown (a blank base only)
 * is the page's, pinned on the mounted page (`pagePanels.test.ts`).
 */
const ATMOSPHERE: Atmosphere = {
  rig: {
    directions: [directionOf(90, 45), directionOf(180, 30), directionOf(270, 10)],
    colours: [[1, 0.5, 0.25], [0.5, 0.5, 0.5], [0, 0, 1]],
    ambient: [0.3, 0.3, 0.3],
  },
  sky: 'MP6',
  clouds: 1,
  fog: { on: true, colour: [10, 20, 30], near: 100, far: 5000, height: { on: false, top: 50, bottom: 0 } },
  night: { mission: true, lens: [0.2, 0.898, 0.2, 0.24] },   // the disc's LensFX_NVG, 0..1 (research 84 s14)
  shadow: [0, -2, 0.0001],
};

function editor(over: Partial<LightRigHooks> = {}) {
  let now = structuredClone(ATMOSPHERE);
  const hooks: LightRigHooks = {
    get: () => now, own: () => false, from: () => 'MP2',
    skyScrolls: () => true,
    skyChoices: () => [['MP6', 'Crossroads · MP6'], ['MP51', 'Desert · MP51']],
    preview: vi.fn(), commit: vi.fn((a: Atmosphere) => { now = a; }), reset: vi.fn(), preset: vi.fn(), ...over,
  };
  const e = buildLightRigEditor(document, hooks);
  document.body.replaceChildren(e.body);
  e.draw(true);
  const field = (label: string): HTMLInputElement => e.body.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
  return { e, hooks, field };
}

describe("LATER 1978: the Sky list starts the every-map census only when it is opened, never at a draw", () => {
  it("a draw (the page's boot, every redraw) does not call skyOpened; opening the Sky list does, by pointer or by focus", () => {
    const skyOpened = vi.fn();
    const { e, field } = editor({ skyOpened });
    e.draw(); e.draw(true);
    expect(skyOpened, 'drawing the list asks nothing').not.toHaveBeenCalled();
    const sky = field('Sky') as unknown as HTMLSelectElement;
    sky.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(skyOpened).toHaveBeenCalledTimes(1);
    sky.dispatchEvent(new Event('focus'));
    expect(skyOpened).toHaveBeenCalledTimes(2);
  });

  it('a page with no skyOpened hook still draws and opens the list', () => {
    const { e, field } = editor();
    e.draw();
    expect(() => field('Sky').dispatchEvent(new Event('pointerdown', { bubbles: true }))).not.toThrow();
  });
});

describe('the light rig editor (lightRigEditor)', () => {
  it('a colour picked keeps the intensity: every move of the picker previewed and redrawn, as the page does', () => {
    // The Forge's owner (OT.R112), 2026-12-01: "when I change the color, the light 1 intensity gets reset to 0 or some low number".
    let now = structuredClone(ATMOSPHERE);
    const hooks: LightRigHooks = {
      get: () => now, own: () => false, from: () => 'MP2', skyScrolls: () => true, skyChoices: () => [],
      preview: (a: Atmosphere) => { now = a; e.draw(); }, commit: (a: Atmosphere) => { now = a; e.draw(); }, reset: vi.fn(), preset: vi.fn(),
    };
    const e = buildLightRigEditor(document, hooks);
    document.body.replaceChildren(e.body);
    e.draw(true);
    const colour = e.body.querySelector<HTMLInputElement>('[aria-label="Light 1 colour"]')!;
    const intensity = e.body.querySelector<HTMLInputElement>('[aria-label="Light 1 intensity"]')!;
    intensity.value = '2';
    intensity.dispatchEvent(new Event('change'));
    // A drag through the picker: darker and darker colours, each an input, then the change.
    for (const hex of ['#c08040', '#806020', '#403010', '#ffcc80']) { colour.value = hex; colour.dispatchEvent(new Event('input')); }
    colour.dispatchEvent(new Event('change'));
    expect(intensity.value).toBe('2');
    expect(colour.value).toBe('#ffcc80');
    expect(now.rig.colours[0]![0]).toBeCloseTo(2, 6);
    expect(now.rig.colours[0]![1]).toBeCloseTo(2 * 0xcc / 255, 6);
    // A dark colour picked stays dark at the same intensity (its darkness not moved into the number).
    colour.value = '#404040';
    colour.dispatchEvent(new Event('input'));
    expect(intensity.value).toBe('2');
    expect(colour.value).toBe('#404040');
    // A preset or a reset (force) still draws the stored rig's own split.
    e.draw(true);
    expect(colour.value).toBe('#ffffff');
    expect(Number(intensity.value)).toBeCloseTo(0.5, 2);
  });

  it('names its number boxes in full, inline: each word just before its box, one row a light', () => {
    const { field } = editor();
    const before = (aria: string): string | null | undefined => field(aria).previousElementSibling?.textContent;
    expect(before('Light 1 intensity')).toBe('Intensity');
    expect(before('Light 2 heading (°)')).toBe('Heading °');
    expect(before('Light 3 elevation (°)')).toBe('Elevation °');
    expect(before('Ambient intensity')).toBe('Intensity');
    expect(before('Shadows fall toward (heading °)')).toBe('Fall toward °');
    expect(before('Shadows fall this steeply (° down)')).toBe('Steepness °');
    expect(before('Night vision lens alpha')).toBe('Strength');
    // One row a light: its colour, intensity, heading and elevation together.
    expect(field('Light 1 intensity').closest('.fx-prop-row')).toBe(field('Light 1 elevation (°)').closest('.fx-prop-row'));
    expect(field('Light 1 colour').closest('.fx-prop-row')).toBe(field('Light 1 intensity').closest('.fx-prop-row'));
  });

  it('headingOf / directionOf and colourOf / rgbOf are each other\'s inverse', () => {
    for (const [h, el] of [[0, 45], [90, 10], [270, -30], [359, 80]] as const) {
      const back = headingOf(directionOf(h, el));
      expect(back.heading).toBeCloseTo(h, 6);
      expect(back.elevation).toBeCloseTo(el, 6);
    }
    expect(colourOf([1, 0.5, 0.25])).toEqual({ hex: '#ff8040', intensity: 1 });
    const rgb = rgbOf('#ff8040', 2);
    expect(rgb[0]).toBeCloseTo(2, 6);
    expect(rgb[1]).toBeCloseTo(2 * 0x80 / 255, 6);
  });

  it('draws each of the six settings from the hooks', () => {
    const { e, field } = editor();
    expect(field('Light 1 colour').value).toBe('#ff8040');
    expect(field('Light 1 heading (°)').value).toBe('90');
    expect(field('Light 1 elevation (°)').value).toBe('45');
    expect(field('Ambient intensity').value).toBe('0.3');
    expect(e.body.querySelector<HTMLSelectElement>('[aria-label="Sky"]')!.value).toBe('MP6');
    expect([...e.body.querySelectorAll<HTMLOptionElement>('[aria-label="Sky"] option')].map((o) => o.value)).toEqual(['', 'MP6', 'MP51']);
    expect(field('Fog on').checked).toBe(true);
    expect(field('Fog colour').value).toBe('#0a141e');
    expect(field('Fog near (u)').value).toBe('100');
    expect(field('Fog far (u)').value).toBe('5000');
    expect(field('Height fog bottom (u)').disabled).toBe(true);
    expect(field('Night mission').checked).toBe(true);
    expect(field('Night vision lens colour').value).toBe('#33e533');           // the disc's 0..1, shown as a colour
    expect(field('Night vision lens alpha').value).toBe('0.24');
    expect(field('Shadows fall this steeply (° down)').value).toBe('90');
    // Two groups (the Forge's owner (crispy, OT.R112), 2026-11-25): Lighting and Sky & fog, no Reflections or Flares.
    expect([...e.body.querySelectorAll('.fx-subfold-title')].map((t) => t.textContent)).toEqual(['Lighting', 'Sky & fog']);
    // Not its own yet: each Reset not pressable, named for the built-from map.
    const resets = [...e.body.querySelectorAll<HTMLButtonElement>('[data-rig-reset]')];
    expect(resets.map((b) => b.disabled)).toEqual([true, true]);
    expect(resets[0]!.title).toContain("MP2's own");
  });

  it('a field moved previews, a field set commits, the whole environment each time', () => {
    const { hooks, field } = editor();
    const near = field('Fog near (u)');
    near.value = '250';
    near.dispatchEvent(new Event('input'));
    expect(hooks.preview).toHaveBeenCalledTimes(1);
    expect(hooks.commit).not.toHaveBeenCalled();
    near.dispatchEvent(new Event('change'));
    expect(hooks.commit).toHaveBeenCalledTimes(1);
    const a = vi.mocked(hooks.commit).mock.calls[0]![0];
    expect(a.fog).toEqual({ on: true, colour: [10, 20, 30], near: 250, far: 5000, height: { on: false, top: 50, bottom: 0 } });
    expect(a.sky).toBe('MP6');
    expect(a.night.mission).toBe(true);
    // The lens stays in the disc's range (REVIEW-A 12): the colour field's bytes converted back, never stored as 0..255.
    expect(a.night.lens.map((n) => Math.round(n * 1000) / 1000)).toEqual([0.2, 0.898, 0.2, 0.24]);
    // A value past its field's bounds is held to them.
    const far = field('Fog far (u)');
    far.value = '5';
    far.dispatchEvent(new Event('change'));
    expect(vi.mocked(hooks.commit).mock.calls[1]![0].fog.far).toBe(100);
  });

  it('Reset and Preset are the hooks\'; Reset shows once the map holds its own', () => {
    // Each group's own (the Forge's owner (crispy, OT.R112), 2026-11-25): a Reset pressable only where that group holds its own values.
    const { e, hooks } = editor({ own: (part) => part === 'skyFog' });
    const q = (sel: string): HTMLButtonElement => e.body.querySelector<HTMLButtonElement>(sel)!;
    expect([q('[data-rig-reset="lighting"]').disabled, q('[data-rig-reset="skyFog"]').disabled]).toEqual([true, false]);
    q('[data-rig-reset="skyFog"]').click();
    q('[data-rig-preset="lighting"]').click();
    expect(hooks.reset).toHaveBeenCalledWith('skyFog');
    expect(hooks.preset).toHaveBeenCalledWith('lighting');
  });
});
