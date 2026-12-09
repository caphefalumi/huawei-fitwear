import { HeartRateBatch } from '../link/SyncProtocol';

/** How long the heart rate must stay at or above the limit before the watch warns. */
export const HR_HIGH_MS: number = 10000;
/** How long it must stay clearly below the limit before the warning ends. */
export const HR_CLEAR_MS: number = 10000;
/** "Clearly below": this many bpm under the limit, so a reading at the edge does not flicker. */
export const HR_HYSTERESIS_BPM: number = 5;
/** A gap this long between readings (the watch slipped, or the sensor stopped) starts over. */
export const HR_GAP_MS: number = 15000;
/** The limit used when the phone sends none: the estimated maximum of a 33-year-old. */
export const DEFAULT_HR_LIMIT: number = 185;
/** Readings a wrist sensor can really give; anything else is noise or no contact. */
export const MIN_BPM: number = 25;
export const MAX_BPM: number = 250;
/** Readings per batch for the phone; the phone takes at most 120. */
export const MAX_BATCH: number = 60;

export function isPlausibleBpm(bpm: number): boolean {
  return Number.isFinite(bpm) && bpm >= MIN_BPM && bpm <= MAX_BPM;
}

/**
 * Decides when to warn that the heart rate is too high, from readings in time order: once it has
 * stayed at or above the limit for HR_HIGH_MS, until it has stayed HR_HYSTERESIS_BPM under the
 * limit for HR_CLEAR_MS. Garmin and Samsung Health warn the same way, after a sustained reading,
 * so one noisy reading never buzzes the wrist.
 */
export class HeartRateAlarm {
  high: boolean = false;
  private limit: number = 0;
  private aboveSince: number = 0;
  private belowSince: number = 0;
  private lastAt: number = 0;

  constructor(limit: number) {
    this.setLimit(limit);
  }

  /** 0 turns the warning off. */
  setLimit(limit: number): void {
    this.limit = limit > 0 ? Math.round(limit) : 0;
    this.aboveSince = 0;
    this.belowSince = 0;
  }

  getLimit(): number {
    return this.limit;
  }

  /** Ends a warning under way; returns true if there was one. */
  clear(): boolean {
    return this.settle(false);
  }

  /** Takes a reading; returns true when the warning starts or ends. */
  push(bpm: number, at: number): boolean {
    if (!isPlausibleBpm(bpm) || at <= this.lastAt) {
      return false;
    }
    if (this.lastAt !== 0 && at - this.lastAt > HR_GAP_MS) {
      this.aboveSince = 0;
      this.belowSince = 0;
    }
    this.lastAt = at;
    if (this.limit === 0) {
      return this.settle(false);
    }
    if (bpm >= this.limit) {
      this.belowSince = 0;
      if (this.aboveSince === 0) {
        this.aboveSince = at;
      }
      return !this.high && at - this.aboveSince >= HR_HIGH_MS ? this.settle(true) : false;
    }
    this.aboveSince = 0;
    if (bpm >= this.limit - HR_HYSTERESIS_BPM) {
      // At the edge: neither rising into a warning nor clearly over it.
      this.belowSince = 0;
      return false;
    }
    if (!this.high) {
      return false;
    }
    if (this.belowSince === 0) {
      this.belowSince = at;
    }
    return at - this.belowSince >= HR_CLEAR_MS ? this.settle(false) : false;
  }

  private settle(high: boolean): boolean {
    this.aboveSince = 0;
    this.belowSince = 0;
    if (this.high === high) {
      return false;
    }
    this.high = high;
    return true;
  }
}

/** The readings of one workout waiting for the phone, at most MAX_BATCH, newest kept. */
export class HeartRateBuffer {
  readonly sessionId: string;
  private bpm: number[] = [];
  private at: number[] = [];

  constructor(sessionId: string) {
    this.sessionId = sessionId;
  }

  get size(): number {
    return this.bpm.length;
  }

  add(bpm: number, at: number): void {
    if (this.bpm.length >= MAX_BATCH) {
      // The phone has been away a while: keep the newest readings.
      this.bpm.shift();
      this.at.shift();
    }
    this.bpm.push(bpm);
    this.at.push(at);
  }

  /** The readings so far, emptying the buffer; undefined when there is nothing to say. */
  take(high: boolean, limit: number, force: boolean): HeartRateBatch | undefined {
    if (this.sessionId === '' || (this.bpm.length === 0 && !force)) {
      return undefined;
    }
    const batch: HeartRateBatch = {
      id: this.sessionId,
      bpm: this.bpm,
      at: this.at,
      high: high,
      limit: limit,
    };
    this.bpm = [];
    this.at = [];
    return batch;
  }
}
