// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { applyR0004MapPatch, parseSceneGraph, placeInstances } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { archiveParts } from '../src/forgeSimMap';
import { simMapFromBytes } from '../../viewer/src/simMap';

/**
 * R4B-09 (G1, research 383; fresh review 1's F2): a forge room reads a base archive's props and hull off the same
 * r0004-edited graph the page and the room's own hull read (`archiveParts`), so a piece from a patched map collides where
 * it is drawn and with the materials the page gives it.
 */
const MP2 = fixture('RUN/MP2.ZDB');
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC, 'RUN') : '';
const MP51 = DISC && existsSync(resolve(DISC, 'MP51.ZDB')) ? new Uint8Array(readFileSync(resolve(DISC, 'MP51.ZDB'))) : null;

describe.skipIf(!MP2)(`R4B-09: the forge room's archive parts are r0004's (MP2)${MP2 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it('packs the hull the room packs: r0004\'s three polygons in it', () => {
    const parts = archiveParts(MP2!, 'RUN/MP2.ZDB');
    expect(parts.ground.fields.length).toBe(simMapFromBytes(MP2!, 'RUN/MP2.ZDB').ground.fields.length);
  });
});

const MP1 = DISC && existsSync(resolve(DISC, 'MP1.ZDB')) ? new Uint8Array(readFileSync(resolve(DISC, 'MP1.ZDB'))) : null;

describe.skipIf(!MP1)(`R4B-09: a rewritten surface word is the room's (MP1's outhouse doors)${MP1 ? '' : ' (SOCOM_DISC absent: skipped)'}`, () => {
  it('the doors\' dipoly faces are WOOD_THIN (20) in the forge room\'s parts as in the room (r4 0x2dd64c)', () => {
    const doors = (ground: { owners: { path: string; first: number; count: number }[]; fields: Uint32Array }): number[] =>
      ground.owners.filter((o) => /alaska4d_outhouse_door\/dipoly$/.test(o.path))
        .flatMap((o) => Array.from({ length: o.count }, (_, k) => ground.fields[(o.first + k) * 6 + 2]!));
    const forge = doors(archiveParts(MP1!, 'RUN/MP1.ZDB').ground), room = doors(simMapFromBytes(MP1!, 'RUN/MP1.ZDB').ground);
    expect(forge).toEqual(Array(10).fill(20));
    expect(forge).toEqual(room);
  });
});

describe.skipIf(!MP51)(`R4B-09: a moved prop is where the page draws it (MP51)${MP51 ? '' : ' (SOCOM_DISC absent: skipped)'}`, () => {
  it('wc06/sandbag_turret\'s matrix in the parts is the edited graph\'s placement', () => {
    const parts = archiveParts(MP51!, 'RUN/MP51.ZDB');
    const turret = parts.props.find((p) => p.modelName === 'sandbag_turret')!;
    const models = parseSceneGraph(Zar.parse(zdbMember(MP51!, parseZdb(MP51!), 'MP51_GEO.ZED')));
    applyR0004MapPatch(models, 'MP51');
    const page = placeInstances(models, 'worldmodel').filter((p) => p.modelName === 'sandbag_turret');
    expect(Array.from(turret.matrices)).toEqual(page.flatMap((p) => Array.from(p.world)));
  });
});
