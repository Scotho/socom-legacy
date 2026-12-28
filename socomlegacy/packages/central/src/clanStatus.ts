// The clan service's two status tables (`./clans`), apart from its HTTP side: the ladder
// reads them without bundling the match server.

/** The statuses the clan pairs answer, as `MediusCallbackStatus` numbers them (`RT.Common/Types.cs:78, :80, :99, :100, :104, :136-137`). */
export const CLAN_STATUS = {
  Success: 0, NoResult: 1, AlreadyLeaderOfClan: -992, NotClanLeader: -990, ClanNotFound: -971, ClanNameInUse: -970, Fail: -966,
} as const;

/** `MediusPlayerStatus` (`Types.cs:155-163`): a roster row's connect status. */
export const PLAYER_STATUS = { Disconnected: 0, InAuthWorld: 1, InChatWorld: 2, InGameWorld: 3, InOtherUniverse: 4 } as const;
