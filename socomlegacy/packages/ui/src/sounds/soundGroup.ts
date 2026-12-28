import { fadd, fdiv, fmul } from '../text/f32';

/** A `sounds.rdr` `GROUPS` group as its load leaves it (`FUN_00347f00`): the members found, their `WEIGHT`s, `DYNAMIC_WEIGHTS`. */
export interface SoundGroupDefinition { name: string; dynamic: number; members: { name: string; weight: number }[] }

/**
 * The weighted pick of a sound group (research 302 section 6, research 122 section 11; reading, pending review), one
 * implementation for the match's recording groups and the menus' `GROUPS/UI`: the weights normalised at the load
 * (`FUN_00347d40` D:L244775-244828; a sum of 0 gives each 1/n), the first member whose cumulative weight is above the
 * draw taken, its weight multiplied by `DYNAMIC_WEIGHTS` and the set normalised again (`FUN_00348710` D:L245161-245203;
 * the same in the three plays with arguments, `FUN_003482e0`, `FUN_00348450` and `FUN_003485c0`). The caller runs the
 * member's own play. The weights last as long as the group's object. The original draws from its shared `rand()`; the
 * page's draw is its own (research 302: no parity of the random sequence).
 */
export class SoundGroup {
  private weights: number[];
  constructor(readonly definition: SoundGroupDefinition) { this.weights = definition.members.map((m) => Math.fround(m.weight)); this.normalize(); }
  private normalize(): void {
    let sum = 0;
    for (const w of this.weights) sum = fadd(sum, w);
    if (sum === 0) this.weights.fill(fdiv(1, this.weights.length));
    else { const scale = fdiv(1, sum); this.weights = this.weights.map((w) => fmul(w, scale)); }
  }
  /** The member `random` (0 to 1) picks, or null when no cumulative weight is above it. */
  pick(random: number): string | null {
    const sample = Math.fround(random);
    let cumulative = 0;
    for (let i = 0; i < this.weights.length; i++) {
      cumulative = fadd(cumulative, this.weights[i]!);
      if (cumulative > sample) {
        this.weights[i] = fmul(this.weights[i]!, this.definition.dynamic);
        this.normalize();
        return this.definition.members[i]!.name;
      }
    }
    return null;
  }
}
