import { keyboardSite } from './keyboardTesting';
import { featureKeys, holdKeyMatches, storedFeatureBinds, type KeyTrigger } from './padExtras';
/**
 * The scoreboard's keyboard hold (socomlegacy/docs/research/87-hud.md §12): its key held shows the multiplayer round's
 * scoreboard, as SELECT held does on the console (the pad's `scoreboard` lane, `./gamepad`). The key is taken from the
 * browser's focus walk only while walking, so the page's controls stay reachable by keyboard in flight.
 *
 * LATER 2020 (product track; a browser adaptation, OT.R28 / OT.R169; MISSION OT.R192; the owner, 2026-12-04: "show
 * scoreboard (defaults to tab)"): the key is the "Show scoreboard" page bind (`./padExtras` `scoreboard`, Tab by default,
 * read at each press so a rebind applies at once; cleared, no key holds), a HOLD and never a toggle, heard in every build
 * with no controller and no page opt-in (`keyboardGate.test.ts` `OT_R192_PAGE_BINDS`). It shows the board, a HUD view;
 * no input lane is fed. A key aimed at a text field is the field's. The development keyboard site stays under the gate.
 */
export class ScoreboardKeys {
  private held_ = false;
  /**
   * The bound keys held (their codes), so a release ends the hold whatever the modifiers then. LATER 2207: one code per
   * key, so with both binds set, the other key tapped while one is held no longer ends the hold; the last one up does.
   */
  private readonly heldCodes = new Set<string>();
  /** LATER 2020: the damage report key (its code) pressed while the board was held, till let go. */
  private reportCode: string | null = null;
  /**
   * LATER 2020 (box aw2020-ebac26f68, J3 :322): a report press not yet read by `hold()`, kept past its keyup -- `hold()` is
   * read once a frame, and a tap whose keydown and keyup both land before the next read is still one press.
   */
  private reportTap = false;
  private bound: EventTarget | null = null;

  /**
   * `keys`: the bound keys (LATER 2020; absent, the stored "Show scoreboard" bind's); `reportKeys`, the "Damage report"
   * bind's (absent, the stored one's; D by default, yielding to a D held elsewhere).
   */
  constructor(private readonly enabled: () => boolean, private readonly keys: () => readonly KeyTrigger[] = () => featureKeys(storedFeatureBinds(), 'scoreboard'),
    private readonly reportKeys: () => readonly KeyTrigger[] = () => featureKeys(storedFeatureBinds(), 'damageReport')) {}

  /** Whether the bound key is held now (and walking). */
  held(): boolean { return this.held_ && this.enabled(); }

  /**
   * LATER 2020 (Tab + D; `./damagePanel` `damagePanelFrame`'s `select`): the board held, and the damage report key pressed
   * while it was held and not let go since, or a tap since the last read (seen once). Only a press under the board counts:
   * a D held from before is no press. Read once a frame (it takes the tap).
   */
  hold(): { select: boolean; report: boolean } {
    const select = this.held();
    const report = select && (this.reportCode !== null || this.reportTap);
    this.reportTap = false;
    return { select, report };
  }

  /**
   * RB-8 (OT.R114, RB.R4): `kbm`, a page's opt-in (the test room's `kbmAllowed`), was the keys' gate in a release; since
   * LATER 2020 the hold is every build's and `kbm` is kept for the callers' form only (asked by none, held by none).
   */
  bindKey(target: EventTarget = globalThis, kbm: (() => boolean) | null = null): void {
    this.unbindKey();
    void kbm;
    if (import.meta.env.DEV) keyboardSite('s2u-kb-scoreboard');        // OT.R29: the development keyboard's marker only

    // LATER 2020 (OT.R192's page binds): the bound hold, every build.
    target.addEventListener('keydown', this.onDown as EventListener);
    target.addEventListener('keyup', this.onUp as EventListener);
    target.addEventListener('blur', this.onBlur);
    this.bound = target;
  }

  unbindKey(): void {
    this.bound?.removeEventListener('keydown', this.onDown as EventListener);
    this.bound?.removeEventListener('keyup', this.onUp as EventListener);
    this.bound?.removeEventListener('blur', this.onBlur);
    this.bound = null;
    this.letGo();
  }

  /** The hold ended: no key held, no report press kept. */
  private letGo(): void { this.held_ = false; this.heldCodes.clear(); this.reportCode = null; this.reportTap = false; }

  /** Check the listener's live gate without consuming a pending damage report tap. */
  takes(e: KeyboardEvent): boolean { return this.bound !== null && this.match(e) !== null; }

  private match(e: KeyboardEvent): 'board' | 'report' | null {
    if (textField(e.target) || !this.enabled()) return null;
    if (this.keys().some(t => holdKeyMatches(t, e))) return 'board';
    return this.held_ && !e.repeat && this.reportKeys().some(t => holdKeyMatches(t, e)) ? 'report' : null;
  }

  private readonly onDown = (e: KeyboardEvent): void => {
    const action = this.match(e);
    if (action === 'board') {
      e.preventDefault();
      this.held_ = true; this.heldCodes.add(e.code);
      return;
    }
    // LATER 2020: the damage report key, read only while the board is held (the gate acts only in the report's window)
    if (action === 'report') {
      e.preventDefault();
      this.reportCode = e.code; this.reportTap = true;
    }
  };

  private readonly onUp = (e: KeyboardEvent): void => {
    if (this.heldCodes.delete(e.code) && this.heldCodes.size === 0) this.letGo();
    if (e.code === this.reportCode) this.reportCode = null;
  };

  /** A window that loses the focus never sees the key come up: the hold ends with it. */
  private readonly onBlur = (): void => { this.letGo(); };
}

/** A key aimed at a text field (an input, a textarea, a select, an editable element) is the field's. */
function textField(t: EventTarget | null): boolean {
  const el = t as { tagName?: unknown; isContentEditable?: unknown } | null;
  if (!el || typeof el.tagName !== 'string') return false;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName.toUpperCase()) || el.isContentEditable === true;
}
