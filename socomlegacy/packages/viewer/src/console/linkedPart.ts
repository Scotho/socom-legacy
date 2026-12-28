import type { LinkedPart } from './linked';

const found = import.meta.env ? import.meta.glob<{ LINKED_PART: LinkedPart }>('../private/*Part.ts', { eager: true }) : {};
const part = Object.values(found)[0];
/** `./linked`'s part, where this build has one. Read at each call: the part imports the launcher's own modules. */
export const linkedPart = (): LinkedPart | undefined => part?.LINKED_PART;
