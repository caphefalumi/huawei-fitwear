/**
 * IMU-RepNet rep counter. Feed raw 100 Hz rows [acc x, y, z in m/s² with gravity,
 * gyro x, y, z in rad/s] and start a new counter, or reset this one, at every set.
 *
 * `referenceCount` is the model bundle's deploy/reference_counter.py, ported line by line.
 * It counts any rhythm, even one small arm movement, and it can go down: every newer window
 * re-scores the last seconds. `count`, the number to show, counts only inside sets the model
 * has found, so one or two arm movements never count. A set is found two ways:
 * - the bundle's set gate opens (mean periodicity of a window's newest 2 s at least 0.8) and
 *   stays open 2.5 s; a gate that closes sooner adds nothing;
 * - or, with the gate shut, the model has counted 2.5 reps of moving wrist in the last 12.8 s,
 *   in steps whose averaged periodicity is at least 0.5.
 *   The gate reads only a window's newest 2 s, which holds less than one slow rep, and a watch
 *   other than the training one can score it lower; reps still count then.
 * A set counts from where the model's averaged periodicity first reaches 0.5, at least 4 s
 * before the gate opened. It ends when the gate falls below 0.5 (a set found by its reps also
 * stays while reps keep coming), 1 s before the last window that found it going on. If it is
 * found again within 10 s, it goes on where it was: a slow rep that dips the gate loses nothing.
 * - it leaves out the newest second, which later windows still re-score;
 * - it never goes down;
 * - steps where the wrist moves less than the exercise's reps do add nothing (RepProfile).
 * docs/watch/rep-counting.md has how these values were chosen.
 */
import { RepProfile } from './RepProfiles';

/** 5 raw samples make one input sample: 100 Hz to 20 Hz. */
const BLOCK: number = 5;
/** Input samples per window: 12.8 s at 20 Hz. */
const WINDOW: number = 256;
const SAMPLES_PER_TOKEN: number = 2;
/** Each token is 0.1 s; the model returns one value per token. */
export const REPNET_TOKENS: number = WINDOW / SAMPLES_PER_TOKEN;
const TOKEN_SECONDS: number = 0.1;
const CHANNELS: number = 6;
// From imu_repnet.json of checkpoint repnet-seed43; a retrained model brings its own values.
const FLOOR_ACC: number = 0.2;
const FLOOR_GYR: number = 0.05;
const THETA: number = 0.0;
const OFFSET: number = 0.7;
// Set gate (imu_repnet.json "gate"): mean periodicity of a window's newest 2 s.
const GATE_TOKENS: number = 20;
const GATE_ON: number = 0.8;
/**
 * The gate closes below this. The bundle uses 0.6; 0.5 keeps slow sets, whose reps dip the
 * gate between them, from closing mid-set.
 */
const GATE_OFF: number = 0.5;
/** A set ends 1 s before the last window that still found it going on. */
const GATE_TAIL_TOKENS: number = 10;
/** A set found by the gate starts at least 4 s before it opened (imu_repnet.json backfill_s). */
const BACKFILL_TOKENS: number = 40;
/**
 * A set's edges: averaged periodicity at least this. A set found by the gate reaches back
 * past 4 s while it holds, as far as one window, so a slow set the gate finds late keeps its
 * first reps.
 */
const SET_PERIODICITY: number = 0.5;
/** The furthest back a set reaches when it is found: one window, 12.8 s. */
const LOOKBACK_TOKENS: number = 128;
/**
 * A set found by the gate counts once the gate has stayed open 2.5 s. Chosen on MM-Fit's
 * tuning workouts: shorter lets rest-time movement through, longer shows a set's first reps
 * later.
 */
const CONFIRM_TOKENS: number = 25;
/**
 * With the gate shut, a set is found once the model counts this many reps in LOOKBACK_TOKENS,
 * in steps whose averaged periodicity reaches SET_PERIODICITY.
 */
const FOUND_REPS: number = 2.5;
/** A set found by its reps stays while this many reps fall in the last KEEP_TOKENS. */
const KEEP_REPS: number = 0.8;
const KEEP_TOKENS: number = 60;
/** A set found again within 10 s of ending goes on where it was. */
const RESUME_TOKENS: number = 100;
/** The newest second is left out of the shown count. */
const DISPLAY_LAG_TOKENS: number = 10;
/**
 * A set finished while the gate is open is recorded without only its newest 0.5 s, so a
 * Done set tapped right after the last rep keeps it.
 */
const FINAL_LAG_TOKENS: number = 5;
/** A token counts only if the wrist moved enough in the 2 s ending with it. */
const MOTION_SAMPLES: number = 40;

export interface RepNetOutput {
  /** Probability that each token is inside a set; the newest token is last. */
  periodicity: Float32Array;
  /** Expected reps per second at each token. */
  rate: Float32Array;
}

/** Runs the model on one normalized [1, 6, 256] window, channel by channel. */
export interface RepModel {
  run: (window: Float32Array) => Promise<RepNetOutput>;
}

export class RepCounter {
  private readonly model: RepModel;
  /** How reps of the set's exercise move the wrist. */
  readonly profile: RepProfile;
  /** Raw rows that do not fill a block of five yet. */
  private pending: number[][] = [];
  /** This set's 20 Hz samples, row by row, rounded to float32 as in the reference. */
  private input: Float32Array = new Float32Array(CHANNELS * 1024);
  private inputLength: number = 0;
  /** Input samples covered by the last window. */
  private lastEnd: number = 0;
  /** Per-token sums over every window that covered the token. */
  private sumP: number[] = [];
  private sumRate: number[] = [];
  private seen: number[] = [];
  /** Per token: the wrist moved like a rep in the 2 s ending with it. */
  private moving: boolean[] = [];
  /** The set's first 2 s have arrived, so its first tokens are judged for good. */
  private firstTokensJudged: boolean = false;
  /** A set is open: found by the gate or by its reps, and not ended yet. */
  private gateOpen: boolean = false;
  /** The open set was found by its reps, not by the gate. */
  private foundByReps: boolean = false;
  /** End token of the last window that found the set going on. */
  private lastOn: number = 0;
  /** Ended sets that count, as [first token, end token). */
  private stretches: number[][] = [];
  /** First token of the open set. */
  private stretchStart: number = 0;
  /** End token of the window that opened the set. */
  private openedAt: number = 0;
  /** The open set counts: its gate stayed open long enough, or its reps found it. */
  private confirmed: boolean = false;
  /** End token of the window that ended the last counted set; -1 before any. */
  private endedAt: number = -1;
  /** First token of the last counted set, where it goes on if found again soon. */
  private endedStart: number = 0;
  /** End token of the last window. */
  private endToken: number = 0;
  /** Changes on reset, so a window still running from before is dropped. */
  private generation: number = 0;
  private running: boolean = false;
  /** The count to show; it never goes down. */
  count: number = 0;
  /** The bundle's reference count, for checks and logs. */
  referenceCount: number = 0;
  /** The value the set gate last decided on, for logs. */
  gateSignal: number = 0;

  constructor(model: RepModel, profile: RepProfile) {
    this.model = model;
    this.profile = profile;
  }

  reset(): void {
    this.pending = [];
    this.inputLength = 0;
    this.lastEnd = 0;
    this.sumP = [];
    this.sumRate = [];
    this.seen = [];
    this.moving = [];
    this.firstTokensJudged = false;
    this.gateOpen = false;
    this.foundByReps = false;
    this.lastOn = 0;
    this.stretches = [];
    this.stretchStart = 0;
    this.openedAt = 0;
    this.confirmed = false;
    this.endedAt = -1;
    this.endedStart = 0;
    this.endToken = 0;
    this.count = 0;
    this.referenceCount = 0;
    this.gateSignal = 0;
    this.generation++;
    this.running = false;
  }

  /** Appends raw 100 Hz rows; an unfinished block waits for the next rows. */
  push(rows: number[][]): void {
    rows.forEach((row: number[]) => {
      this.pending.push(row);
      if (this.pending.length === BLOCK) {
        this.appendBlock();
        this.pending = [];
      }
    });
  }

  /**
   * Runs one window ending at the newest whole token if a token arrived since the last
   * run, then returns the count to show. Does nothing while a window is already running.
   */
  async update(): Promise<number> {
    const end = this.inputLength - (this.inputLength % SAMPLES_PER_TOKEN);
    if (end <= this.lastEnd || this.running) {
      return this.count;
    }
    this.lastEnd = end;
    const generation = this.generation;
    this.running = true;
    try {
      const output = await this.model.run(this.window(end));
      if (generation === this.generation) {
        const endToken = end / SAMPLES_PER_TOKEN;
        this.add(endToken, output);
        this.referenceCount = Math.floor(this.realCount() + OFFSET);
        this.show(endToken, output.periodicity);
      }
    } finally {
      if (generation === this.generation) {
        this.running = false;
      }
    }
    return this.count;
  }

  /** 20 Hz input samples received so far. */
  sampleCount(): number {
    return this.inputLength;
  }

  /** Input samples from `from` on, six values each, for traces that replay the set offline. */
  samplesFrom(from: number): number[] {
    const values: number[] = [];
    for (let i = Math.max(from, 0) * CHANNELS; i < this.inputLength * CHANNELS; i++) {
      values.push(this.input[i]);
    }
    return values;
  }

  /** Whether a set is being counted now, for logs. */
  inSet(): boolean {
    return this.gateOpen && this.confirmed;
  }

  /** The unrounded reference count, for logs: every token, as the bundle counts. */
  realCount(): number {
    let total = 0;
    for (let token = 0; token < this.seen.length; token++) {
      const n = Math.max(this.seen[token], 1);
      const p = this.sumP[token] / n;
      if (p >= THETA) {
        total += p * (this.sumRate[token] / n);
      }
    }
    return total * TOKEN_SECONDS;
  }

  /**
   * The count to record if the set is finished now; never below the shown count. While a
   * confirmed stretch is open, it takes its reps up to 0.5 s ago, before they show.
   */
  finalCount(): number {
    if (!this.gateOpen || !this.confirmed) {
      return this.count;
    }
    const recent = Math.floor(this.density(this.endToken - FINAL_LAG_TOKENS, true) + OFFSET);
    return Math.max(this.count, recent);
  }

  /** Applies the gate and display rules after a window ending at endToken. */
  private show(endToken: number, periodicity: Float32Array): void {
    this.endToken = endToken;
    this.judgeMotion();
    let recent = 0;
    for (let k = periodicity.length - GATE_TOKENS; k < periodicity.length; k++) {
      recent += periodicity[k];
    }
    recent /= GATE_TOKENS;
    this.gateSignal = recent;
    if (!this.gateOpen) {
      this.find(endToken, recent);
    } else if (
      recent < GATE_OFF &&
      !(this.foundByReps && this.repsIn(endToken - KEEP_TOKENS, endToken, THETA) >= KEEP_REPS)
    ) {
      this.endSet();
    }
    if (this.gateOpen) {
      this.lastOn = endToken;
      if (endToken - this.openedAt >= CONFIRM_TOKENS) {
        this.confirmed = true;
      }
      if (this.confirmed) {
        this.raise(this.density(endToken - DISPLAY_LAG_TOKENS, true));
      }
    }
  }

  /** Opens a set if the gate or the reps of the last window find one. */
  private find(endToken: number, recent: number): void {
    // A set found again within 10 s of ending goes on where it was, and counts at once.
    const resumes = this.endedAt >= 0 && endToken - this.endedAt <= RESUME_TOKENS;
    // Tokens of the last counted set are not evidence of a new one.
    const since = Math.max(this.endedAt, 0);
    const from = Math.max(endToken - LOOKBACK_TOKENS, since);
    let start: number;
    if (recent >= GATE_ON) {
      start = Math.max(endToken - BACKFILL_TOKENS, 0);
      while (start > from && this.periodicityAt(start - 1) >= SET_PERIODICITY) {
        start--;
      }
      this.foundByReps = false;
      this.confirmed = resumes;
    } else if (this.repsIn(from, endToken, SET_PERIODICITY) >= FOUND_REPS) {
      start = from;
      while (start < endToken && this.periodicityAt(start) < SET_PERIODICITY) {
        start++;
      }
      if (start === endToken) {
        start = from;
      }
      this.foundByReps = true;
      this.confirmed = true;
    } else {
      return;
    }
    this.gateOpen = true;
    this.openedAt = endToken;
    this.stretchStart = resumes ? this.endedStart : start;
  }

  /** Ends the open set; a counted one keeps its reps up to 1 s before it was last found. */
  private endSet(): void {
    this.gateOpen = false;
    if (!this.confirmed) {
      return;
    }
    let stop = Math.max(this.lastOn - GATE_TAIL_TOKENS, this.stretchStart);
    if (this.foundByReps) {
      // Found by its reps, it stayed while they were within reach: end at its last periodic step.
      while (stop > this.stretchStart && this.periodicityAt(stop - 1) < SET_PERIODICITY) {
        stop--;
      }
    }
    this.stretches.push([this.stretchStart, stop]);
    this.raise(this.density(stop, false));
    this.endedAt = this.endToken;
    this.endedStart = this.stretchStart;
  }

  /** Periodicity of a token averaged over every window that covered it. */
  private periodicityAt(token: number): number {
    return this.sumP[token] / Math.max(this.seen[token], 1);
  }

  /**
   * Reps the model counts in tokens [from, to) where the wrist moved like a rep and the
   * averaged periodicity is at least minPeriodicity.
   */
  private repsIn(from: number, to: number, minPeriodicity: number): number {
    let total = 0;
    const end = Math.min(to, this.seen.length);
    for (let token = Math.max(from, 0); token < end; token++) {
      if (!this.moving[token]) {
        continue;
      }
      const n = Math.max(this.seen[token], 1);
      const p = this.sumP[token] / n;
      if (p >= minPeriodicity) {
        total += p * (this.sumRate[token] / n);
      }
    }
    return total * TOKEN_SECONDS;
  }

  private raise(reps: number): void {
    this.count = Math.max(this.count, Math.floor(reps + OFFSET));
  }

  /**
   * Reps in counted tokens before `upto`: the sum of averaged periodicity × rate. Counted
   * tokens lie in a closed stretch, or in the open one if `open`, and the wrist moved like a
   * rep in them.
   */
  private density(upto: number, open: boolean): number {
    let total = 0;
    const end = Math.min(upto, this.seen.length);
    for (let token = 0; token < end; token++) {
      if (!this.moving[token] || !this.inStretch(token, open)) {
        continue;
      }
      const n = Math.max(this.seen[token], 1);
      const p = this.sumP[token] / n;
      if (p >= THETA) {
        total += p * (this.sumRate[token] / n);
      }
    }
    return total * TOKEN_SECONDS;
  }

  private inStretch(token: number, open: boolean): boolean {
    if (open && this.gateOpen && token >= this.stretchStart) {
      return true;
    }
    return this.stretches.some((stretch: number[]) => token >= stretch[0] && token < stretch[1]);
  }

  /**
   * Marks each token moving or still by the 2 s of input ending with it. Tokens in the
   * set's first 2 s are judged on those first 2 s, again each time until all have arrived.
   */
  private judgeMotion(): void {
    let first: boolean | undefined = undefined;
    for (let token = 0; token < this.seen.length; token++) {
      const end = (token + 1) * SAMPLES_PER_TOKEN;
      const early = end < MOTION_SAMPLES;
      if (token < this.moving.length && (!early || this.firstTokensJudged)) {
        continue;
      }
      let moved: boolean;
      if (early) {
        if (first === undefined) {
          first = this.hasMotion(0, Math.min(MOTION_SAMPLES, this.inputLength));
        }
        moved = first;
      } else {
        moved = this.hasMotion(end - MOTION_SAMPLES, end);
      }
      if (token < this.moving.length) {
        this.moving[token] = moved;
      } else {
        this.moving.push(moved);
      }
    }
    if (this.inputLength >= MOTION_SAMPLES) {
      this.firstTokensJudged = true;
    }
  }

  /** The wrist moved like a rep in input samples [start, end), by pooled std of acc or of gyro. */
  private hasMotion(start: number, end: number): boolean {
    return (
      this.spread(start, end, 0) >= this.profile.minAcc ||
      this.spread(start, end, 3) >= this.profile.minGyr
    );
  }

  /** Population std of three channels together after centering each, from the input. */
  private spread(start: number, end: number, first: number): number {
    const n = end - start;
    if (n < 2) {
      return 0;
    }
    const means: number[] = [0, 0, 0];
    for (let t = start; t < end; t++) {
      for (let c = 0; c < 3; c++) {
        means[c] += this.input[t * CHANNELS + first + c];
      }
    }
    let sum = 0;
    for (let t = start; t < end; t++) {
      for (let c = 0; c < 3; c++) {
        sum += this.input[t * CHANNELS + first + c] - means[c] / n;
      }
    }
    const mean = sum / (3 * n);
    let squares = 0;
    for (let t = start; t < end; t++) {
      for (let c = 0; c < 3; c++) {
        const d = this.input[t * CHANNELS + first + c] - means[c] / n - mean;
        squares += d * d;
      }
    }
    return Math.sqrt(squares / (3 * n));
  }

  /** Averages the five pending rows into one input sample. */
  private appendBlock(): void {
    if (this.input.length < (this.inputLength + 1) * CHANNELS) {
      const grown = new Float32Array(this.input.length * 2);
      grown.set(this.input);
      this.input = grown;
    }
    const at = this.inputLength * CHANNELS;
    for (let c = 0; c < CHANNELS; c++) {
      let sum = 0;
      for (let k = 0; k < BLOCK; k++) {
        sum += this.pending[k][c];
      }
      this.input[at + c] = sum / BLOCK;
    }
    this.inputLength++;
  }

  /**
   * The model input for samples [end - 256, end): centered per channel, acc and gyro each
   * divided by one population std over their three axes (with a floor), newest sample at
   * index 255 and exact zeros before the set started.
   */
  private window(end: number): Float32Array {
    const start = Math.max(end - WINDOW, 0);
    const n = end - start;
    const means: number[] = [0, 0, 0, 0, 0, 0];
    for (let t = start; t < end; t++) {
      for (let c = 0; c < CHANNELS; c++) {
        means[c] += this.input[t * CHANNELS + c];
      }
    }
    const centered = new Float64Array(n * CHANNELS);
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < CHANNELS; c++) {
        centered[i * CHANNELS + c] = this.input[(start + i) * CHANNELS + c] - means[c] / n;
      }
    }
    const accScale = Math.max(this.groupStd(centered, n, 0), FLOOR_ACC);
    const gyrScale = Math.max(this.groupStd(centered, n, 3), FLOOR_GYR);
    const window = new Float32Array(CHANNELS * WINDOW);
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < CHANNELS; c++) {
        const scale = c < 3 ? accScale : gyrScale;
        window[c * WINDOW + WINDOW - n + i] = centered[i * CHANNELS + c] / scale;
      }
    }
    return window;
  }

  /** Population std over all values of three channels together (3n values). */
  private groupStd(values: Float64Array, n: number, first: number): number {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      for (let c = first; c < first + 3; c++) {
        sum += values[i * CHANNELS + c];
      }
    }
    const mean = sum / (3 * n);
    let squares = 0;
    for (let i = 0; i < n; i++) {
      for (let c = first; c < first + 3; c++) {
        const d = values[i * CHANNELS + c] - mean;
        squares += d * d;
      }
    }
    return Math.sqrt(squares / (3 * n));
  }

  /** Adds one window whose last token is endToken - 1; tokens before the set are padding. */
  private add(endToken: number, output: RepNetOutput): void {
    while (this.seen.length < endToken) {
      this.sumP.push(0);
      this.sumRate.push(0);
      this.seen.push(0);
    }
    const tokens = output.periodicity.length;
    const first = endToken - tokens;
    for (let k = Math.max(-first, 0); k < tokens; k++) {
      this.sumP[first + k] += output.periodicity[k];
      this.sumRate[first + k] += output.rate[k];
      this.seen[first + k] += 1;
    }
  }
}
