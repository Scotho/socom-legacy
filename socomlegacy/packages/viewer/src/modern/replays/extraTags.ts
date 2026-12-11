import type { ReplayExtraTags } from './extra';

/**
 * The private build's replay extra's tags (`./extra`, which says what the extra is and why it is reached this way): a
 * module the public export leaves out, through an optional glob, never an import. Loaded by the test room alone, apart
 * from the switch, so the viewer's page does not load the HUD's tag code.
 */
const found = import.meta.glob<{ replayExtraTags: ReplayExtraTags }>('../../private/replayExtraTags.ts', { eager: true });

/** The extra's tags, or null in a tree without them (the public edition). */
export const REPLAY_EXTRA_TAGS: ReplayExtraTags | null = Object.values(found)[0]?.replayExtraTags ?? null;
