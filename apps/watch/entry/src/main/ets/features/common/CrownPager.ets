/** How far the crown turns for one page. */
export const CROWN_STEP_DEGREES: number = 30;

/**
 * How long a page the crown asked for counts as where the pager is. Longer than the slide, so
 * turning on during one counts from where it is heading rather than where it started.
 */
export const CROWN_SETTLE_MS: number = 500;

/** Turns crown movement into page numbers for one vertical pager, without waiting for slides. */
export class CrownPager {
  private degrees: number = 0;
  private target: number = 0;
  private askedAt: number = -CROWN_SETTLE_MS;

  /**
   * The page to move to, or -1 to stay. `current` is the page the pager last reported. A fast turn
   * moves several pages at once.
   */
  turn(degree: number, current: number, first: number, last: number, now: number): number {
    this.degrees += degree;
    const steps = Math.trunc(this.degrees / CROWN_STEP_DEGREES);
    if (steps === 0) {
      return -1;
    }
    this.degrees -= steps * CROWN_STEP_DEGREES;
    const from = now - this.askedAt < CROWN_SETTLE_MS ? this.target : current;
    const page = Math.min(last, Math.max(first, from + steps));
    if (page === from) {
      return -1;
    }
    this.target = page;
    this.askedAt = now;
    return page;
  }

  /** The turn ended: a part step is not carried into the next one. */
  release(): void {
    this.degrees = 0;
  }

  /** A swipe or a new screen moved the pager, so the page asked for no longer says where it is. */
  forget(): void {
    this.degrees = 0;
    this.askedAt = -CROWN_SETTLE_MS;
  }
}
