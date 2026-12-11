import { assignTeam } from '../../../viewer/src/net/lobby';
import type { Team } from '../../../viewer/src/net/protocol';

/**
 * The sides the original's joiner rule gives `n` players joining an empty room in order (`assignTeam`: research 91
 * section 7, `FUN_002bc620` D:L161359-161395, a reading): 1 T, 2 S, 3 S, 4 T, 5 S, 6 T, ... The port's own rule departs
 * on the tie (`JOIN_TIE_SIDE_ADAPTATION`, `placeJoiner`: T, S, T, S, ...). The shared room helpers' tests were written
 * for this seating and test something else (the damage report, the shot cases, the creator's rules), so they hand each
 * seat this side as a forced side (`Room.hello`'s `as.side`). A forced side changes only the side the seat takes
 * (`Lobby.join`), so the ids, the join order and every frame are as they were before the adaptation.
 */
export function originalSeating(n: number): Team[] {
  const sides: Team[] = [];
  const counts = { seal: 0, terrorist: 0 };
  for (let i = 0; i < n; i++) {
    const side = assignTeam(counts.seal, counts.terrorist);
    if (side === null) throw new Error(`originalSeating: no side for player ${i + 1} of ${n}`);
    sides.push(side);
    counts[side]++;
  }
  return sides;
}
