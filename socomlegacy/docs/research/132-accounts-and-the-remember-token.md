# 130 -- Accounts and personas on the service side: the hash, the console's statuses, the remember token (SVC-03)

Written 2026-10-02 for SVC-03 (`../roadmap/06-online-services.md`, "SVC-03 -- Accounts and personas (the service
side)"), on the online path the owner set the same day (Main menu -> Online -> LOGIN -> DNAS -> ... -> the match's
start). The ruling is R7 with its section 7 item 5 (`../specs/2026-10-01-web-r7-account-and-card-design.md`): a plain
name and password, an argon2id (or scrypt) hash on the server, SAVE PASSWORD: YES a remember token in an HttpOnly
cookie, never the password. Built on SVC-04's store (research 131). The code is `packages/central/src/accounts.ts`
(the operations) and `packages/central/src/accountHttp.ts` (the login endpoint); the test is
`packages/central/test/accounts.test.ts`. Sources: the retail decompilation r0001 (`D:L<line>`), the disc's
`RUN/LOCALE/STATES/UIMNLOC.ZAR` (`UIMnLOC.rdr`, through `parseLocTable`), our Horizon's sources (`RT.Common/Types.cs`,
`RT.Common/Constants.cs`, `Server.Medius/Medius/MAS.cs` under `server/horizon-server/` of `SOCOM_PC_ROOT`) and research
97. **No server was contacted** (R293): the tests run the service and its endpoint on 127.0.0.1 in a temporary
directory; every name and password in them is invented.

## 0. Answers

| # | finding | consequence | section |
|---|---|---|---|
| R132.1 | **The login callback tells three failures apart** (a reading): `FUN_002eefa0`, the AccountLogin callback, on a failure (D:L191163-191182) posts its state 10 for -998 `MediusAccountNotFound`, raises MP_PLAYER_LOGGED_IN for -997 `MediusAccountLoggedIn` and MP_INVALID_PASSWORD for -978 `MediusInvalidPassword`, and MP_MEDIUS_ERROR "Login Failure" for any other status. Research 97 R97.5 named this callback among the lobby's few that test codes | the service answers a wrong password or token with -978, an unknown name with -998, a second login with -997, the attempt limit with -995 (an "other") | §2 |
| R132.2 | **The persona connect errors** are `dlgNetConnect`'s UIMnLOC 542-547 (`tools/dump-dialogs.ts --msg-users 540 548`; 548 is named by no dialog): 543 "The account information you provided is already logged in ..." (`_543_AccountInfoAlready_MSG`), 544 "... could not be registered due to questionable content in the name ..." (`_544_PlayerNameQuestable_MSG`), 545 "The password supplied does not match the registered password for this player name ..." (`_545_PasswordNotMatch_MSG`), 546 "Could not connect to the SOCOM II server ...", 547 "A valid link could not be established ...". Which event opens which text is the dialog's script (ONL-07); by their words 543 is MP_PLAYER_LOGGED_IN's and 545 MP_INVALID_PASSWORD's | the service's -997 and -978 are what bring up 543 and 545; 544 follows the registration's text filter (§2), SVC's filter task, not this one | §2 |
| R132.3 | **Registration reads success or failure only**: `FUN_002eeb50` (D:L190984-191012) on success logs in again (`AccountLoginAfterRegister`, `FUN_002eec10`), on any failure posts its state 6; before it, `FUN_002eea70` (D:L190950-190982) refuses a name the text filter scores below 0 with MP_FILTER_FAILURE | a create for a taken name answers -999 `MediusAccountAlreadyExists` (the block's acceptance; our Horizon's, MAS.cs:425), a create whose fields do not fit -994 `MediusRegistrationFailed`; the console reads both as a failure | §2 |
| R132.4 | **The widths**: the login request (`FUN_002eede0` D:L191136-191140, 0x66 bytes) carries the name in +0x26:32 and the password in +0x46:32; ACCOUNTNAME_MAXLEN and PASSWORD_MAXLEN are 32 (`Constants.cs:11`, `:16`); the builders put the NUL at width - 1 (research 131 R131.1) | a name or password past 31 bytes, or empty, is refused (create: -994; login: -978) | §2 |

## 1. What is built

This part isn't published.

## 2. The console's statuses: the readings

The client reads every status through `FUN_002f42d0`, `status == 0` in retail (research 97 §1.3), and on a failure
raises an `MP_*` event or moves its login state machine (`FUN_002ed460`, D:L190161-190200: the handler of state n at
`+4n`; state 3 the text filter and registration `FUN_002ee9b0`, state 7 the login `FUN_002eede0`, states 6 and 10 two
labels Ghidra did not make functions of, `LAB_002ee6d0` and `LAB_002ee6c0`). The login path:

| step | request | callback | what the callback does with the status |
|---|---|---|---|
| filter the new name | `FUN_00648678` (D:L190943) | `FUN_002eea70` D:L190950-190982 | result < 0: MP_FILTER_FAILURE, state 6; else the registration |
| register | `FUN_00648140` (D:L190977), name and password 32 bytes each | `FUN_002eeb50` D:L190984-191012 | success: AccountLogin again (`FUN_00647f48`, cb `FUN_002eec10` D:L191015-191090); failure: state 6 |
| log in | `FUN_00647f48` (D:L191140), 0x66 bytes: +0x26:32 the name, +0x46:32 the password | `FUN_002eefa0` D:L191147-191283 | -998: state 10; -997: MP_PLAYER_LOGGED_IN; -978: MP_INVALID_PASSWORD; else MP_MEDIUS_ERROR "Login Failure" (D:L191163-191182); success: the session's data copied, state 16 (D:L191275-191276) |

The labels and events are the ELF's strings (`0x3f4a40` AccountRegistration, `0x3f4a60` AccountLoginAfterRegister,
`0x3f4a80` AccountLogin, `0x3f4a90` MP_PLAYER_LOGGED_IN, `0x3f4860` MP_INVALID_PASSWORD, `0x3f49e0` MP_MEDIUS_ERROR,
`0x3f4aa8` "Login Failure", `0x3f4a20` MP_FILTER_FAILURE); the numbers are `MediusCallbackStatus`'s
(`Types.cs:68-136`). 

This part isn't published.

## 3. The service

This part isn't published.
