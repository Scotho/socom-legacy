import { noInput, PAD_FLAGS, type Input, type PadFlag } from './gamepad';

/** Browser input ownership for Weapon Exchange: consumed controls stay consumed until release.
 * This is a port safeguard, not an extra original-game action or repeat rule (research 300).
 */
export class ExchangeInput {
  private held = new Set<PadFlag>();
  private keys = new Set<string>();

  frame(input: Input, menu: boolean): Input {
    const out = menu ? noInput() : { ...input };
    // The buttons alone: a mark of how one is held (`stanceOff`, OT.R107; `stanceTimed`, `pairedReload`) is no lane of its own,
    // and is absent, never false, on release, so one taken here would never be given back.
    for (const name of PAD_FLAGS) {
      if (menu && input[name]) this.held.add(name);
      if (this.held.has(name)) {
        Object.assign(out, { [name]: false });
        if (!input[name]) this.held.delete(name);
      }
    }
    if (input.stancePressure !== undefined && !out.stance) out.stancePressure = 0;
    return out;
  }

  key(code: string, down: boolean, menu: boolean, repeat = false): boolean {
    const taken = menu || this.keys.has(code);
    // A repeat of a gameplay-owned key must still release that old hold in its original listener.
    if (down && taken && !repeat) this.keys.add(code);
    if (!down) this.keys.delete(code);
    return taken;
  }

  blur(): void { this.keys.clear(); }
}
