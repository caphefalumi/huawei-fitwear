/**
 * IMU-RepNet rep counter. Feed raw 100 Hz rows [acc x, y, z in m/s² with gravity,
 * gyro x, y, z in rad/s] and start a new counter, or reset this one, at every set.
 *
 * `referenceCount` is the model bundle's deploy/reference_counter.py, ported line by line.
 * It counts any rhythm, even one small arm movement, and it can go down: every newer window
 * re-scores the last seconds. `count`, the number to show, counts only inside sets the model
 * has found, so one arm movement never counts. A set is found two ways:
 * - the bundle's set gate opens (mean periodicity of a window's newest 2 s at least 0.9) and
 *   stays open 2.5 s, or one rep if that is longer; a gate that closes sooner adds nothing;
 * - or, with the gate shut, the model has counted 2.5 reps of moving wrist in the last 12.8 s,
 *   in steps whose averaged periodicity is at least 0.5, or such steps fill that time: 2.5 reps
 *   of 6 s do not fit in it.
 *   The gate reads only a window's newest 2 s, which holds less than one slow rep, and a watch
 *   other than the training one can score it lower; reps still count then.
 * A set counts from where the model's averaged periodicity first reaches 0.5, at least 4 s
 * before the gate opened. It ends when the gate falls below 0.5 (a set found by its reps also
 * stays while reps keep coming), 1 s before the last window that found it going on. If it is
 * found again within 10 s, it goes on where it was: a slow rep that dips the gate loses nothing.
 * - it leaves out the newest second, which later windows still re-score;
 * - it never goes down;
 * - steps where the wrist moves less than the exercise's reps do at that pace add nothing
 *   (RepProfile).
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
// From imu_repnet.json of checkpoint repnet-seed43, which repnet-slow keeps; another model may
// bring its own values.
const FLOOR_ACC: number = 0.2;
const FLOOR_GYR: number = 0.05;
const THETA: number = 0.0;
const OFFSET: number = 0.7;
/**
 * Set gate: mean periodicity of a window's newest 2 s. The bundle opens it at 0.8 for
 * repnet-seed43. repnet-slow is surer of a set, so 0.9 finds one just as soon and lets less
 * rest-time movement through.
 */
const GATE_TOKENS: number = 20;
const GATE_ON: number = 0.9;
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
 * A set's edges: averaged periodicity at least this. An open set reaches back while it holds, as
 * far as one window, so a slow set found late keeps its first reps.
 */
const SET_PERIODICITY: number = 0.5;
/** The furthest back a set reaches when it is found: one window, 12.8 s. */
const LOOKBACK_TOKENS: number = 128;
/**
 * A set found by the gate counts once the gate has stayed open 2.5 s, or about one rep if that
 * is longer, so that one slow arm movement does not count. Chosen on MM-Fit's tuning workouts:
 * shorter lets rest-time movement through, longer shows a set's first reps later.
 */
const CONFIRM_TOKENS: number = 25;
/**
 * With the gate shut, a set is found once the model counts this many reps in LOOKBACK_TOKENS,
 * in steps whose averaged periodicity reaches SET_PERIODICITY.
 */
const FOUND_REPS: number = 2.5;
/**
 * Slow reps are found by filling the time instead: the averaged periodicity of the steps
 * FOUND_REPS counts in, summed over all of LOOKBACK_TOKENS, reaches this share of it.
 */
const FOUND_SHARE: number = 0.8;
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
/**
 * A token counts only if the wrist moved enough over about one rep ending with it: 2 s, or the
 * model's rep time there if that is longer, up to 6.4 s. In 2 s, a slow rep moves the wrist
 * hardly more than resting does.
 */
const MOTION_SAMPLES: number = 40;
const REP_SAMPLES_MAX: number = 128;
/** The least motion of the slowest reps, just above a still wrist's 0.15 m/s² and 0.02 rad/s. */
const STILL_ACC: number = 0.2;
const STILL_GYR: number = 0.03;

export interface RepNetOutput {
  periodicity: Float32Array;
  rate: Float32Array;
}

export interface RepModel {
  run: (window: Float32Array) => Promise<RepNetOutput>;
}

export class RepCounter {
  private readonly model: RepModel;
  readonly profile: RepProfile;
  private pending: number[][] = [];
  /** This set's 20 Hz samples, row by row, rounded to float32 as in the reference. */
  private input: Float32Array = new Float32Array(CHANNELS * 1024);
  private inputLength: number = 0;
  private lastEnd: number = 0;
  private sumP: number[] = [];
  private sumRate: number[] = [];
  private seen: number[] = [];
  private moving: boolean[] = [];
  /** The set's first 2 s have arrived, so its first tokens are judged for good. */
  private firstTokensJudged: boolean = false;
  private gateOpen: boolean = false;
  private foundByReps: boolean = false;
  private lastOn: number = 0;
  private stretches: number[][] = [];
  private stretchStart: number = 0;
  private openedAt: number = 0;
  /** The open set counts: its gate stayed open long enough, or its reps found it. */
  private confirmed: boolean = false;
  private endedAt: number = -1;
  private endedStart: number = 0;
  private endToken: number = 0;
  /** Changes on reset, so a window still running from before is dropped. */
  private generation: number = 0;
  private running: boolean = false;
  count: number = 0;
  referenceCount: number = 0;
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

  sampleCount(): number {
    return this.inputLength;
  }

  samplesFrom(from: number): number[] {
    const values: number[] = [];
    for (let i = Math.max(from, 0) * CHANNELS; i < this.inputLength * CHANNELS; i++) {
      values.push(this.input[i]);
    }
    return values;
  }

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
      this.reachBack(endToken);
      const rep = this.repSamples(endToken - 1) / SAMPLES_PER_TOKEN;
      if (endToken - this.openedAt >= Math.max(CONFIRM_TOKENS, rep)) {
        this.confirmed = true;
      }
      if (this.confirmed) {
        this.raise(this.density(endToken - DISPLAY_LAG_TOKENS, true));
      }
    }
  }

  private find(endToken: number, recent: number): void {
    // A set found again within 10 s of ending goes on where it was, and counts at once.
    const resumes = this.endedAt >= 0 && endToken - this.endedAt <= RESUME_TOKENS;
    // Tokens of the last counted set are not evidence of a new one.
    const since = Math.max(this.endedAt, 0);
    const from = Math.max(endToken - LOOKBACK_TOKENS, since);
    let start: number;
    if (recent >= GATE_ON) {
      start = Math.max(endToken - BACKFILL_TOKENS, 0);
      this.foundByReps = false;
      this.confirmed = resumes;
    } else if (
      this.repsIn(from, endToken, SET_PERIODICITY) >= FOUND_REPS ||
      this.periodicShare(from, endToken) >= FOUND_SHARE
    ) {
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

  /**
   * Moves the open set's start back over steps whose averaged periodicity is, or has become, at
   * least SET_PERIODICITY: the model is often unsure of a slow first rep until the second.
   */
  private reachBack(endToken: number): void {
    const from = Math.max(endToken - LOOKBACK_TOKENS, this.endedAt, 0);
    while (
      this.stretchStart > from &&
      this.periodicityAt(this.stretchStart - 1) >= SET_PERIODICITY
    ) {
      this.stretchStart--;
    }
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

  /**
   * How full of a set the last LOOKBACK_TOKENS are, up to 1: the averaged periodicity of the
   * steps in [from, to) that repsIn would count at SET_PERIODICITY.
   */
  private periodicShare(from: number, to: number): number {
    let total = 0;
    for (let token = from; token < Math.min(to, this.seen.length); token++) {
      const p = this.periodicityAt(token);
      if (this.moving[token] && p >= SET_PERIODICITY) {
        total += p;
      }
    }
    return total / LOOKBACK_TOKENS;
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
   * Marks each token moving or still by the input of about one rep ending with it. Tokens in
   * the set's first 2 s are judged on those first 2 s, again each time until all have arrived.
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
        moved = this.hasMotion(Math.max(end - this.repSamples(token), 0), end);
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

  /** Input samples in about one rep at the token's averaged rate, from 2 s to 6.4 s. */
  private repSamples(token: number): number {
    const rate = this.sumRate[token] / Math.max(this.seen[token], 1);
    const samples = SAMPLES_PER_TOKEN / (TOKEN_SECONDS * Math.max(rate, 0.01));
    return Math.min(Math.max(Math.round(samples), MOTION_SAMPLES), REP_SAMPLES_MAX);
  }

  /**
   * The wrist moved like a rep in input samples [start, end), by pooled std of acc or of gyro.
   * The profile holds for reps of up to 2 s. Done f times slower, a rep turns the wrist f times
   * slower and accelerates it f² less, so the thresholds come down the same way.
   */
  private hasMotion(start: number, end: number): boolean {
    const pace = Math.min(MOTION_SAMPLES / (end - start), 1);
    const minAcc = Math.max(this.profile.minAcc * pace * pace, STILL_ACC);
    const minGyr = Math.max(this.profile.minGyr * pace, STILL_GYR);
    return this.spread(start, end, 0) >= minAcc || this.spread(start, end, 3) >= minGyr;
  }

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
