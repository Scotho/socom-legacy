import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AssetSource } from '@s2u/archive';
import { FRIEND_CONFIRMATION_LIST_VAR, type ZAnimUiCommand } from '@s2u/ui';
import { FrontEndSession, readFrontEndDisc } from '../src/frontEnd';

/**
 * The page's own hand-over of the held friend requests to r0004's TestUIVar (`FRIEND_INVITATION_TEST_READING`, research
 * 269 §3.7; the review of agent/r4-ui-small-2): CONFIRM FRIEND and REJECT FRIEND ask it, so without the one argument in
 * `frontEnd.ts` both refuse every request on the real page. No disc: every read is absent.
 */
const empty: AssetSource = { list: async () => [], read: async (p) => { throw new Error(`absent: ${p}`); } };
const test = (arg: string): ZAnimUiCommand => ({ anim: 'OnConfirmFriendPress', sequence: 'NA', nodeIndex: 0, node: null, opcodeByte: 0, fn: 'TestUIVar', arg, loc: 0, bytes: new Uint8Array(16) });

afterEach(() => { vi.restoreAllMocks(); });

describe('the front end hands the held friend requests to TestUIVar (r0004 0x00279180)', () => {
  it('none held: false; one held: true, under either name', async () => {
    const s = new FrontEndSession({ disc: await readFrontEndDisc(empty), loader: false });
    s.uiVars.add(FRIEND_CONFIRMATION_LIST_VAR, null, 2);
    const held = vi.spyOn(s.friends.commands, 'invitationRecords').mockReturnValue([]);
    for (const name of ['FriendConfirmationListVar', 'ConfirmationListVar']) expect(s.host.uiCommand(test(name)), name).toBe(false);
    held.mockReturnValue([{ accountId: 43, accountName: 'Carol', addType: 0 }]);
    for (const name of ['FriendConfirmationListVar', 'ConfirmationListVar']) expect(s.host.uiCommand(test(name)), name).toBe(true);
    s.close();
  });
});
