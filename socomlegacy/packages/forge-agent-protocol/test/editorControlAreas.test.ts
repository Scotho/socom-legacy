import { describe, expect, it } from 'vitest';
import { FORGE_OPERATIONS } from '../src/forgeOperations.js';
import { validateSchema } from '../src/schema.js';

/**
 * The Asset Inspector's controls an agent's (the Forge's owner (crispy, OT.R112), 2026-12-20: "just do 1 and 2 for
 * now" -- an effect's timeline bar): `editor.controls` narrows to the Inspector (`asset`) and its viewport's timeline
 * bar (`timeline`) as to the toolbar's areas, the page's `controlRoots` naming them while the Inspector is on.
 */
describe('editor.controls areas', () => {
  const schema = FORGE_OPERATIONS.find((o) => o.name === 'editor.controls')!.inputSchema;
  it.each(['toolbar', 'tools', 'palette', 'panel', 'asset', 'timeline'])('takes area %s', (area) => {
    expect(() => validateSchema({ area }, schema)).not.toThrow();
  });
  it('refuses an area the page never draws', () => {
    expect(() => validateSchema({ area: 'window' }, schema)).toThrow();
  });
});
