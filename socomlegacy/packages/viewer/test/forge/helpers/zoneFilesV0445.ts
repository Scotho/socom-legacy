/**
 * LATER 3400 (a): two layout files as v0.4.45's Download wrote them, captured from that release's own page (the tag
 * v0.4.45, 35b1145cb3, mounted under jsdom as `../pageZoneInFolder.test.ts` mounts today's; Frostfire a synthetic archive): a crate,
 * a barrel and a Safety zone; the zone put in a new folder, and the folder dragged above the crate. The page then wrote
 * its own name for the zone (`xzone:0`) in the tree and the order, and no Forge opened the file again. The second has
 * rules, so it is the authoring envelope, and a rules zone whose own id is "0". Download wrote
 * `JSON.stringify(kept, null, 1)`; `../oldZoneFile.test.ts` pins the captured texts' SHA-256.
 */
const RECORD = {
  base: 'MP2', assets: ['MP2:crate', 'MP2:barrel'], pieces: [[0, 0, 0, 0, 0], [1, 50, 0, 0, 0]], spawns: [], ids: { pieces: ['p0', 'p1'], spawns: [] },
  tree: [['xzone:0', 'folder:0']], folders: [{ name: 'Folder 1' }], order: ['folder:0', 'piece:0', 'piece:1', 'xzone:0'],
  extractionZones: [['Safety', 200, 0, 0, 100, 100]], settings: { timeOfDay: 1 },
  camera: { x: 0, y: 250, z: 600, yaw: 0, pitch: -22.61986494804043 }, objectives: { gameType: 4 },
};
const PACK = { id: 'my.gate', version: '1.0.0', hash: 'd4f0d80a0c400461f187d828b88d6eb69cc3075bb07d5cde0dc5ecc387245c8f' };
const written = (kept: object): string => JSON.stringify(kept, null, 1);

/** The bare record: a layout with no rules. */
export const V0445_ZONE_FILE = written({ schema: 'forge-layout', version: 3, name: 'Before the cure', ...RECORD });
/** The authoring envelope: a layout with rules. */
export const V0445_ZONE_FILE_WITH_RULES = written({
  schema: 'forge-authoring', version: 1,
  record: {
    schema: 'forge-layout', version: 3, name: 'Before the cure, with rules', ...RECORD, requires: [PACK],
    mode: { id: 'gate.run', version: '1.0.0', params: {} }, zones: [{ id: '0', shape: 'cylinder', at: [50, 0, 50], radius: 5, height: 3 }],
  },
  rules: { pack: PACK, spec: { schema: 's2u-rules', vocabulary: 0, id: 'gate.run', name: 'Gate run', rules: [] } },
});
