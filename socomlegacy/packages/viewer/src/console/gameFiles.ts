import type { DiscShareAdapter } from '../discShareView';
import type { liveDisc } from './adapters/disc';

/** The disc share over a page: its window, its disc and the page's re-draw. */
export type GameFiles = (win: Window, disc: ReturnType<typeof liveDisc>, notify: () => void) => DiscShareAdapter & { dispose(): void };

const found = import.meta.env ? import.meta.glob<{ GAME_FILES: GameFiles }>('../private/gameFiles.ts', { eager: true }) : {};
/** The part that sends and asks for game files between browsers (DSH; an adaptation), where this build has one. */
export const gameFiles = (): GameFiles | undefined => Object.values(found)[0]?.GAME_FILES;
