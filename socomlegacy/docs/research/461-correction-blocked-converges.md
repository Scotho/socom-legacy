# 461 -- CORRECTION-BLOCKED-CONVERGES: a still page's spread its own walk takes back (a game-wide netcode adaptation)

**Track and level.** Product of the port's netcode: a browser adaptation (OT.R27), with no original -- the PS2 game
predicts no client mover and corrects nothing. GAME-WIDE: it changes how EVERY still page's blocked smoothed correction
resolves, on every map and in every stance; it is not part of the prone step-down (R0004-MOVER row 2 (e), research 391
s9.7 item 12, which split it out after the fourth delta of `f207e91d8f`). Branch `agent/correction-converges`, lane-mover-7,
2026-12-15; reading, pending review.

## 1. The fault it answers

The page predicts its own body and the room corrects it: an error under `SNAP_DISTANCE` (24 u) is spread over
`SMOOTH_TICKS` (6) installments, each a translation of the page's body (`NetClient.reconcileFeet`, `applyCorrection`).
The page's WALK then ticks the translated body, and where the straight path between the page and the room's feet crosses
the page's own geometry the walk takes the installments back: its walls push the body out of a railing it was translated
into, or its floor pick stands the feet on another floor at a column the path crosses. A STILL page then never reaches the
room: the next snapshots measure the same error again, spread it again, and the walk takes it back again. On next's own
sources at MP72's railing (856.23, 91.95, 1682.20), corrected 4-6 u across it, a crouched or standing page is rocked
between two places 2.30-3.00 u short of the room for as long as it stands still, over the room's acks 0 to 12 behind
(the review of `2c31f6550e`'s measurement: 2.33-3.00 u on next's own sources, 2.30-3.00 u with this row's judgement cut
out; at acks 6 alone, 2.58-2.92 u, as pinned in `test/proneStepDownHoldMaps.test.ts` on `agent/r4-prone`); it reaches the
room only when the player moves.

## 2. The mechanism (`NetClient.judgeSpread`, viewer `net/client.ts`)

- **One judgement per spread.** When a correction starts a spread with no judgement pending, the client notes the command
  it was heard at (`spreadHeard`) and the command that judges it, `judgeAt = spreadHeard + SMOOTH_TICKS + 1`: the first
  whose prediction shows every installment's outcome (the walls take an installment back on the tick after it is laid).
  Corrections heard before the judging snapshot are spread and judged with it (their acks lie inside the judged spread, so
  they measure the same take-back); without that, acks later than the spread's length were never judged. **Judged again
  (the review of e036f3b903, (1)):** a spread still running after its judgement declined -- the room still finding the
  page short, each correction merging into it and restarting its installments, so it never ends -- is armed a new
  judgement at the first snapshot that finds it so (`judgeSpread`; `reconcileFeet` arms one only for a spread that starts
  with none running). Before it, a judgement declined while the room still moved left a page its walls hold short of the
  room come to rest for good.
- **Decided on the ack (G1).** At the room's first snapshot whose ack is at or past `judgeAt`: the room's feet at the
  acked command against the page's own feet at that same command -- the mover's feet as that command was sent (the
  history entry keeps `body`). Above `CORRECTION_BLOCKED_EPSILON_ADAPTATION` (0.25 u) it may fire. The review of
  e036f3b903, (2): until then the page's feet were read as "its prediction there less the correction it still owed
  there", the owed amount recorded once at the send; the corrections merged after the send shift that prediction
  (`reconcileFeet`) without being added to it, so the page's feet were overstated by them and the remainder measured
  shrank as the lag grew -- at acks 6 behind a page held 0.3-1.2 u short was never laid (the independent reader's table,
  reproduced: 0.5 u 0.46 u off, 0.8-1.2 u 0.74-1.11 u off; 0.3 u never laid at acks 2-12). Measured on `body` (the
  same as adding each merged correction to the owed of the entries it shifts), the blocked page reaches the room by one
  lay at every ack lag 0-12 and every remainder 0.3-8 u.
- **Only for a still body (G1, G2).** The commands since the spread was heard carry no move of the page's own (the stick at
  rest; no Jump, Action, ActionHeld, Lean or Stance press; the stance word unchanged), AND the body was grounded and in no
  motion of its own on every one of them: `NetWalk.stillOver(from, to)`, answered by `WalkMode` from what it records with
  each kept command (`Walker.ownMotion()`: in the air, a full-body one-shot owning the body -- an action (a knock, a fall,
  a landing, a transition), the kit's hold, the victory dance, a traversal's own clip --, a door's clip pushed on top, the
  floor contact's push, a slide, a foot plant's step, the moves driving a traversal), false where a command of the span
  is not kept. The hold, the dance, the door's clip and the floor push were added by the review of e036f3b903, (3): each
  moves a body under still commands, and a lay judged while the page alone moved by one (the room not yet past the ack)
  laid it back to where the room had it -- on MP72's railing at acks 12 behind, a lay inside the page's crouched reload and
  inside its dance.
  `ownMotion` is a read, asked for the page only (tested: a walker asked it every tick steps exactly as one never asked;
  no source under the match package or `net/moverSim.ts` names it). A falling, knocked, sliding or turning body is
  spread as before: the room re-measures a moving body every snapshot.
- **The amount.** The span holding still to the newest command, the body moved after the ack only as its walls rocked
  it, and the room's body (same commands) is still at the ack's feet: so the remainder is laid from the page's feet NOW,
  in one nudge (clip, stance and speed kept), the correction still being spread dropped, the predictions after the ack no
  longer compared (they carried the dropped correction), counted in `blockedCorrections` (beside `corrections`, as
  `reseats`; `ReplayClient` answers 0). Laying the ack's own remainder on a body the walls had rocked since landed it
  short and took four lays at each railing case (the hub, 2026-12-15T15:24Z).
- **The room's body at rest (C1 of the review of `2c31f6550e`; the gate this row's soundness rests on).** The amount
  "the room's feet at the ack less the page's feet now" is exact if and only if the room's feet at the ack ARE its feet
  now. So no lay is made unless, in every snapshot acking a command from the spread's start to the deciding ack (at least
  `CORRECTION_ROOM_REST_SNAPSHOTS_ADAPTATION`, 2, of them; the 7 commands of a spread hold about 4 at 30 snapshots a
  second), the room's own state shows the same feet within `CORRECTION_ROOM_REST_EPSILON_ADAPTATION` (0.01 u) and no
  velocity. Whatever moves the room's body -- a floor contact's push, a door's push on top, a knock, a hold clip or the
  dance, a slide, a fall -- shows there, whether or not the page's walk counts it as a motion of its own: the review found
  `ownMotion()` blind to the floor contact's push (7.99 u over 26 ticks), a door's push on top (7.18 u over 103), the hold
  clips and the dance (since counted, the review of e036f3b903 (3)), and a lay judged during one of them landed the page
  where the room WAS. The page's own gates
  (the commands, `stillOver`/`ownMotion`) stay as second gates -- they stop a lay on a page moving by itself while the
  room rests -- but the row's soundness rests on the room-at-rest test, not on `ownMotion` being complete.
- **Every drop of a correction drops its judgement**: a respawn, a placing, a resume, a reseat, LATER 528's drop, the
  walk given back; and (the review of e036f3b903) ANY replay (`replayed`, (4): after the spread's sixth installment too,
  before its deciding ack, when no correction is left to drop -- else the first comparable snapshot after the run had its
  new error laid whole), a round's turn (`newEpoch`, (5)) and a hand-over to another walk (`rebind`, (5): the game
  lobby's and the Forge's), the last two with the room's states heard; at a hand-over the old walk is told nothing is
  pending, so its walker's rise hold and rise count no longer read this client's correction.

## 3. What the player sees (for the owner's judgement)

- **Today on next, without it**: at MP72's railing a still page corrected across it stays 2.30-3.00 u off the room's
  body over acks 0-12 behind, rocking, until the player moves (then the walk carries him round and the corrections
  converge).
- **With it**: one pop of the remainder, 2.48-2.79 u, mostly in x, about `SMOOTH_TICKS` + 1 + the ack lag after the
  correction is heard (the fourth delta's reviewer measured the sizes at `f207e91d8f`, whose lay amount this head keeps).
  Across the reviewer's candidates: MP72 10 whole lays of 1,898 still corrections (the six railing cases, one each, and
  the four at MP72's raised floor, 1261.77, 42.52, 1119.13, crouched and standing, 4 and 6 u across and 6.18 u up), MP6
  1 (LATER 2666's platform pop laid down), MP2 0, the synthetic ramp 0; every one reaches the room and stays. The four at
  the raised floor were laid by the `f207e91d8f` cut (1.20-1.46 u then), stopped firing at `e036f3b903` and fire again
  with (2)'s measure: their spreads, re-measured and merged, are still short at the deciding ack, and "converged by
  themselves" there was the old measure crediting the merged corrections. Their lay sizes at this head are not
  re-measured (the sweep counts lays, not sizes).
- **A room still moving at the first judgement** (the review of e036f3b903, (1)): no lay while it moves; once it rests,
  one, at the room -- on MP72's railing with the room's first fifteen snapshots carrying a velocity, crouched and standing
  at acks 0, 6 and 12, the twin room's own velocity zero at rest.
- **A knock heard late at the railing** (the reviewer of `4f2c43de8e`, measured; older than this row, on next today): a
  knock the page hears 12 commands late while it stands blocked at MP72's railing is replayed from the page's stale
  blocked position, so the page ends up to 48.4 u from the room for 87 ticks (3.3 u for 34 ticks at the mild end) with no
  judgement; with this row (the lay made before the knock, the replay starting from the room's place) 1.2-4.4 u for
  14-43 ticks, less in every case measured. Filed for its own row (KNOCK-HEARD-LATE-AT-A-RAILING).
- **Never**: in 2,000 ticks of walking on MP72, MP2 and MP6 under the room's snapshots with a divergence every 50 ticks;
  in 2,000 ticks of a still page under jitter under the epsilon; for a fall with the stick let go, a knock's flight, or a
  turn in place with the foot plant's clips loaded (each laid back up its path before G1's fix).
- **G3, bounded as named**: with the room's place jittered over the epsilon at the railing, at most one lay a spread, each
  at most 0.3 u, at most 3 in 300 ticks (the head measured 0); no hysteresis, so a blocked spread never waits a second
  judgement.

## 4. Adaptations

| name | value | what it holds | level |
|---|---|---|---|
| `CORRECTION_BLOCKED_EPSILON_ADAPTATION` (`net/client.ts`) | `0.25` | §2: the remainder, measured on the ack, above which a still page's spread the walk took back is laid whole once (`NetClient.judgeSpread`); a quarter unit, well under a body's radius (3.5) and over the walls' and picks' rounding | adaptation (the port's netcode, OT.R27); held by `test/correctionConverges.test.ts` and `test/proneStepDownHoldMaps.test.ts` |
| `CORRECTION_ROOM_REST_EPSILON_ADAPTATION` (`net/client.ts`) | `0.01` | §2: the room's feet unchanged within it, in every own state heard from the spread's start to the deciding ack, for a lay (`NetClient.roomAtRest`) | adaptation (OT.R27); held by `test/correctionConverges.test.ts` (C1) |
| `CORRECTION_ROOM_REST_SNAPSHOTS_ADAPTATION` (`net/client.ts`) | `2` | §2: at least this many of the room's own states in that span (the deciding one with them): below it the room's rest is not measured at all | adaptation (OT.R27); held by `test/correctionConverges.test.ts` (C1) |

## 5. The state this row keeps (C4), what clears it, and what holds it

| State | Where | Kept by a replay? | Cleared where | Held by |
|---|---|---|---|---|
| The judged spread (`judgeAt`, `spreadHeard`) | the client | -- (the client's) | the judging snapshot (laid or not, and re-armed at the next snapshot while the spread still runs); every drop of a correction (a respawn, a placing, a resume, a reseat, LATER 528's drop, the walk given back); any replay; a round's turn; a hand-over to another walk | the railing cases at acks 0, 6, 12; the newer correction; the moving page; the review of e036f3b903's (1), (4), (5) |
| The page's own feet at each command (`Sent.body`, the mover's as it was sent; replaced `Sent.owed`) | the client's history | -- | ages out with the history (`HISTORY`) | C2's two cases (the decision on the ack); the review of e036f3b903's (2) |
| The room's own states heard (`roomSeen`: ack, feet, velocity) | the client | -- | the newest 32 kept; the span read by ack; a round's turn; a hand-over to another walk | C1's moving-room cases and the room at rest; the review of e036f3b903's (5) |
| A motion of the body's own, per kept command (`KeptCommand.own`) | the walk | rewritten as the replay runs each command again | ages out with the kept commands (`KEPT_COMMANDS`) | G1 (the fall, the knock), G2 (the turn) |
| The last tick's foot-plant step moved the feet (`Walker.plantMoved_`) | the walker (page and room alike; only the page reads it) | in the kept state | rewritten every tick where the plant's step is taken | G2 (turning with the plant's clips loaded); `ownMotion` a read |
| The last ground tick moved by a door's clip pushed on top, or by the floor contact's push (`Walker.topPushMoved_`, `Walker.floorPushMoved_`) | the walker (page and room alike; only the page reads them) | in the kept state | rewritten every ground tick that reaches the door's branch (`step60`) or the plant's (`slideOrMove`) | the review of e036f3b903's (3) (the walker's moving ticks); `ownMotion` a read |

## 6. Tests

`test/correctionConverges.test.ts`: G1 (the reviewer's fall at acks 6 and 12, the knock's flight at acks 0, 6, 12: 0
lays), G2 (turning in place with `seal_step` and `seal_stand` loaded: the plant moves the body, 0 lays), G3's bound,
`ownMotion` a read and the page's only; V1 (each half of the room-at-rest gate held by a case of its own: the feet
unchanged with a velocity -- the first snapshot of a slide or a push -- lays nothing, red under the mutant that drops the
velocity half; the feet moved with no velocity lays nothing); C1 (a whole lay only while the room's body rests: the room at rest gives one, a
room moving by a floor push, a door's push on top, a hold clip, the dance or a slide gives none; end to end, the prone
step-down's floor push shared by page and room lays nothing and is never farther than with the guarantee cut out); C2
(the decision is the ack's: under the epsilon at the ack but over it at the newest feet, no lay; the reverse, one lay --
both red under the mutant that decides on the newest feet). `test/proneStepDownHoldMaps.test.ts` (this branch's): every still correction of
the reviewer's MP72, MP2 and MP6 candidates and the ramp reaches the room and stays; the railing cases at acks 0, 6, 12
by one lay each; a page that moves during the spread: none; a newer correction before the deciding snapshot: one
judgement, one lay; converged and stays after a whole lay; zero lays walking and still under jitter on each map. Red at
`f207e91d8f` (G1, G2): 929b7696a8; green at f3d815fba9. Red at `2c31f6550e` (C1): 6a72b63379; green with the room-at-rest
gate.

The review of e036f3b903 (the C106 row's second reader, and the independent reader's measurement of (1) and (2)), each
red at `e036f3b903` and green with its cure, in `test/correctionConverges.test.ts`: (1) C1's moving-room cases now ask
for no lay while the room moves and ONE once it rests (they had asked for none at all, the livelock's answer), and on
MP72's railing through a real WalkMode with the twin room's own feet and velocity (`netTwin`'s snapshot carries the
room's velocity, as `room.ts` sends its walker's own), a room moving through the first spread then resting is reached
by one lay; (2) one lay at the first judging snapshot for 0.5-1.2 u at acks 0, 6, 12, and the sweep of every lag 0-12
and every remainder 0.3-8 u, each reached by one lay (the claim "a correction always converges", for a still page its
walls hold and a resting room, as shown); (3) on MP72's railing at acks 12 behind no lay inside the page's own crouched
reload or its dance, and the walker answering a motion of its own on every tick a hold, the dance, a door's kick clip on
top or the prone floor push moves it; (4) a replay after the sixth installment: the first comparable snapshot's error
spread, not laid; (5) a hand-over and a round's turn leave no judgement, no room states and no pending rise on the old
walk. C2's "over the epsilon at the ack" case held the page through ack 15, its deciding ack is 16: held through 16
since (2). `test/proneStepDownHoldMaps.test.ts`: the moving page lays nothing while it moves, at most one after (one,
reached); (6) MP6's prone own-pick case is held again to no larger pop than a page told nothing (`d2af430fb1`'s bound,
lost by the merge `2c31f6550e`), in the sweep and by a test of its own (7.965 u against 8.149 u).
