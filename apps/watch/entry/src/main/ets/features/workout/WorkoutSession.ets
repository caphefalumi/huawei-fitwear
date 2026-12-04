/**
 * Workout state for W1b–W4. Time is passed in so the logic stays testable.
 * Set order, supersets and skipping follow the phone so both can run one workout.
 */
import {
  LiveReps,
  mergeLogs,
  PlanExercise,
  SharedSession,
  sessionSlots,
  Slot,
  SOURCE_HAND,
  SOURCE_SHOWN,
  SOURCE_WRIST,
  WorkoutPlan,
} from '../link/SyncProtocol';

export const REST_EXTENSION_MS: number = 15000;
/** A shared rest this close to the running one is the same rest. */
const RING_ECHO_MS: number = 2000;
export const IDLE_PROMPT_MS: number = 10 * 60 * 1000;
export const IDLE_ANSWER_MS: number = 60 * 1000;

export const REST_DAY_NAME: string = 'Rest day';

export interface SetRecord {
  exercise: number;
  set: number;
  reps: number;
  /** Where the count came from, one of the SOURCE constants. */
  source: number;
  /** When it was logged, in seconds after the workout started. */
  at: number;
}

export enum WorkoutStatus {
  IDLE,
  ACTIVE,
  DONE,
  ENDED_EARLY,
}

export enum WorkoutPhase {
  SET,
  REST,
}

export enum TickEvent {
  NONE,
  REST_OVER,
  STILL_TRAINING,
  AUTO_ENDED,
}

export interface SessionSnapshot {
  planKey: string;
  id: string;
  rev: number;
  startedAt: number;
  closed: boolean;
  /** Left out by builds before a workout could be left on the phone. */
  leftOnPhone?: boolean;
  /** Left out by builds before Done on the watch saved the workout on the phone. */
  saveRequested?: boolean;
  endedAt: number;
  status: WorkoutStatus;
  phase: WorkoutPhase;
  paused: boolean;
  position: number;
  reps: number;
  /** Left out by builds before hand edits were kept apart from the wrist's count. */
  counted?: number;
  edits?: number;
  manual?: boolean;
  restLeftMs: number;
  restEndsAt: number;
  activeMs: number;
  runningSince: number;
  lastActivityAt: number;
  records: SetRecord[];
  skipped: number[];
}

@ObservedV2
export class WorkoutSession {
  readonly plan: WorkoutPlan;
  private readonly slots: Slot[];
  @Trace id: string = '';
  @Trace rev: number = 0;
  @Trace status: WorkoutStatus = WorkoutStatus.IDLE;
  @Trace phase: WorkoutPhase = WorkoutPhase.SET;
  @Trace paused: boolean = false;
  @Trace askingStillTraining: boolean = false;
  @Trace position: number = 0;
  /** The count Done set records: the wrist's count, plus or minus the wearer's corrections. */
  @Trace reps: number = 0;
  @Trace counted: number = 0;
  /** Hand edits of this set here or on the phone; a phone edit counts only if it has seen more. */
  @Trace edits: number = 0;
  /** The count was corrected by hand, here or on the phone; the wrist's reps still add to it. */
  @Trace manual: boolean = false;
  @Trace restLeftMs: number = 0;
  /** What a full rest ring stands for; set when the rest's end moves, as on the phone. */
  @Trace restSpanMs: number = 0;
  @Trace records: SetRecord[] = [];
  @Trace skipped: number[] = [];
  @Trace activeMs: number = 0;
  private startedAt: number = 0;
  private endedAt: number = 0;
  private closed: boolean = false;
  /** Unfinished and left on the phone: the wearer is offered to continue it, not shown a summary. */
  @Trace leftOnPhone: boolean = false;
  // Done was tapped on the summary: the phone should save this workout.
  private saveRequested: boolean = false;
  private restEndsAt: number = 0;
  private runningSince: number = 0;
  private lastActivityAt: number = 0;
  private askedAt: number = 0;

  constructor(plan: WorkoutPlan) {
    this.plan = plan;
    this.slots = sessionSlots(plan.exercises);
  }

  get exerciseIndex(): number {
    return this.slots[this.position].exercise;
  }

  get setIndex(): number {
    return this.slots[this.position].set;
  }

  get exercise(): PlanExercise {
    return this.plan.exercises[this.exerciseIndex];
  }

  get totalReps(): number {
    let total = 0;
    this.records.forEach((record: SetRecord) => {
      if (this.plan.exercises[record.exercise].unit === 'reps') {
        total += record.reps;
      }
    });
    return total;
  }

  /** Something would be lost by starting over. */
  get hasProgress(): boolean {
    return this.position > 0 || this.reps > 0 || this.records.length > 0 || this.skipped.length > 0;
  }

  get isClosed(): boolean {
    return this.closed;
  }

  /** Done was tapped, and the phone has not saved the workout yet: it must not be replaced. */
  get savePending(): boolean {
    return this.saveRequested && !this.closed;
  }

  get exercisesDone(): number {
    return this.plan.exercises.filter(
      (item: PlanExercise, index: number) =>
        this.records.filter((record: SetRecord) => record.exercise === index).length >= item.sets,
    ).length;
  }

  start(now: number, id: string): void {
    if (this.slots.length === 0) {
      return;
    }
    this.id = id;
    this.rev = 1;
    this.startedAt = now;
    this.closed = false;
    this.leftOnPhone = false;
    this.saveRequested = false;
    this.records = [];
    this.skipped = [];
    this.activeMs = 0;
    this.moveTo(0);
    this.activate(now);
  }

  reopen(now: number): void {
    if (this.status === WorkoutStatus.ENDED_EARLY && !this.closed) {
      this.rev++;
      this.leftOnPhone = false;
      this.saveRequested = false;
      this.moveTo(this.position);
      this.activate(now);
    }
  }

  /**
   * A hand correction with the buttons, for when the wrist missed or added a rep.
   * Returns true on the change that first reaches the target, for a single vibration.
   */
  changeReps(delta: number, now: number): boolean {
    if (!this.isCounting()) {
      return false;
    }
    this.lastActivityAt = now;
    this.edits++;
    this.manual = true;
    return this.setReps(Math.max(0, this.reps + delta));
  }

  /**
   * Reps counted from the wrist by IMU-RepNet. They always move the count: after a hand
   * correction they add to the corrected number, so fixing one miscount keeps the model counting.
   */
  addCounted(delta: number, now: number): boolean {
    if (!this.isCounting()) {
      return false;
    }
    this.lastActivityAt = now;
    this.counted = Math.max(0, this.counted + delta);
    return this.setReps(this.manual ? Math.max(0, this.reps + delta) : this.counted);
  }

  /**
   * Takes the phone's hand edit of the set on screen, if it has seen every edit made here. One of a
   * set already finished here corrects the log instead.
   */
  applyLive(live: LiveReps, now: number): boolean {
    if (live.pos !== this.position || this.phase !== WorkoutPhase.SET) {
      return this.correctFinished(live, now);
    }
    if (
      this.status !== WorkoutStatus.ACTIVE ||
      this.phase !== WorkoutPhase.SET ||
      live.id !== this.id ||
      live.edits <= this.edits
    ) {
      return false;
    }
    this.lastActivityAt = now;
    this.edits = live.edits;
    this.manual = live.manual;
    // Going back to the wrist's count takes the latest one here, not the phone's copy.
    this.reps = live.manual ? live.reps : this.counted;
    return true;
  }

  doneSet(now: number): void {
    if (!this.isCounting()) {
      return;
    }
    this.lastActivityAt = now;
    this.rev++;
    const slot = this.slots[this.position];
    const finished = this.exercise;
    this.putRecord(this.recordOf(slot, this.reps, this.countSource(), now));
    const next = this.nextSlot((_candidate: Slot) => true);
    if (next < 0) {
      this.finish(WorkoutStatus.DONE, now);
      return;
    }
    this.moveTo(next);
    const following = this.slots[next];
    const sameRound =
      finished.superset !== '' &&
      this.plan.exercises[following.exercise].superset === finished.superset &&
      following.set === slot.set;
    if (!sameRound && finished.rest > 0) {
      this.phase = WorkoutPhase.REST;
      this.restLeftMs = finished.rest * 1000;
      this.restEndsAt = now + this.restLeftMs;
      this.restartRing();
    }
  }

  skipRest(now: number): void {
    this.lastActivityAt = now;
    this.rev++;
    this.moveTo(this.position);
  }

  extendRest(now: number): void {
    this.lastActivityAt = now;
    this.rev++;
    this.restLeftMs += REST_EXTENSION_MS;
    this.restEndsAt += REST_EXTENSION_MS;
    this.restLeftMs = Math.max(0, this.restEndsAt - now);
    this.restartRing();
  }

  pause(now: number): void {
    if (this.status !== WorkoutStatus.ACTIVE || this.paused) {
      return;
    }
    this.lastActivityAt = now;
    this.stopClock(now);
    if (this.phase === WorkoutPhase.REST) {
      this.restLeftMs = Math.max(0, this.restEndsAt - now);
    }
    this.paused = true;
  }

  resume(now: number): void {
    if (this.status !== WorkoutStatus.ACTIVE || !this.paused) {
      return;
    }
    this.lastActivityAt = now;
    this.runningSince = now;
    this.restEndsAt = now + this.restLeftMs;
    this.paused = false;
    if (this.phase === WorkoutPhase.REST) {
      // The phone kept counting while the watch was paused.
      this.rev++;
    }
  }

  skipExercise(now: number): void {
    if (this.status !== WorkoutStatus.ACTIVE) {
      return;
    }
    this.lastActivityAt = now;
    this.rev++;
    const current = this.exerciseIndex;
    this.skipped = this.skipped.concat([current]);
    const next = this.nextSlot((candidate: Slot) => candidate.exercise !== current);
    if (next < 0) {
      this.finish(WorkoutStatus.DONE, now);
      return;
    }
    this.moveTo(next);
    this.resume(now);
  }

  end(now: number): void {
    this.rev++;
    this.finish(WorkoutStatus.ENDED_EARLY, now);
  }

  stillTraining(now: number): void {
    this.askingStillTraining = false;
    this.lastActivityAt = now;
  }

  /** Done on the summary: the phone saves the finished workout, then sends it back closed. */
  requestSave(): void {
    if (this.status === WorkoutStatus.ACTIVE || this.status === WorkoutStatus.IDLE || this.closed) {
      return;
    }
    this.saveRequested = true;
    this.rev++;
  }

  shared(now: number): SharedSession | undefined {
    if (this.id === '') {
      return undefined;
    }
    let rest = 0;
    if (this.status === WorkoutStatus.ACTIVE && this.phase === WorkoutPhase.REST) {
      rest = Math.round(this.paused ? this.restLeftMs : Math.max(0, this.restEndsAt - now));
    }
    let status = this.status === WorkoutStatus.ACTIVE ? 'active' : 'done';
    if (this.leftOnPhone) {
      // Still unfinished: reporting it as done would send the phone to its summary.
      status = 'left';
    } else if (this.saveRequested && status === 'done') {
      status = 'saved';
    }
    if (this.closed) {
      status = 'closed';
    }
    const session: SharedSession = {
      id: this.id,
      rev: this.rev,
      plan: this.plan.name,
      status: status,
      at: this.startedAt,
      end: status === 'active' ? 0 : this.endedAt,
      pos: this.position,
      rest: rest,
      log: this.records.map((record: SetRecord) => this.entryOf(record)),
      skip: this.skipped,
    };
    return session;
  }

  applyShared(shared: SharedSession, now: number): boolean {
    const fits =
      shared.plan === this.plan.name &&
      shared.pos < this.slots.length &&
      shared.log.every((entry: number[]) => {
        const item = this.plan.exercises[entry[0]];
        return item !== undefined && entry[1] < item.sets;
      });
    if (!fits) {
      return false;
    }
    const isNew = shared.id !== this.id;
    if (isNew) {
      this.activeMs = 0;
      this.runningSince = 0;
      this.status = WorkoutStatus.IDLE;
      this.leftOnPhone = false;
      this.saveRequested = false;
    }
    const moved = isNew || shared.pos !== this.position;
    const pending = this.unfinishedEntry(shared, now);
    const log = pending === undefined ? shared.log : mergeLogs(shared.log, [pending]);
    this.id = shared.id;
    // Logging the set under way changes the workout, so it goes back to the phone.
    this.rev = pending === undefined ? shared.rev : shared.rev + 1;
    this.startedAt = shared.at;
    this.closed = shared.status === 'closed';
    this.records = log.map((entry: number[]) => {
      const record: SetRecord = {
        exercise: entry[0],
        set: entry[1],
        reps: entry[2],
        source: entry[3],
        at: entry[4],
      };
      return record;
    });
    this.skipped = shared.skip;
    this.position = shared.pos;
    if (moved) {
      this.resetCount();
    }
    this.lastActivityAt = now;
    this.askingStillTraining = false;
    if (shared.status === 'active') {
      this.leftOnPhone = false;
      if (this.status !== WorkoutStatus.ACTIVE) {
        this.status = WorkoutStatus.ACTIVE;
        this.paused = false;
        // A workout begun on the phone counts from its start.
        this.runningSince = this.activeMs === 0 ? Math.min(shared.at, now) : now;
      }
      // An echo of the running rest must not refill its ring.
      const sameRest =
        !moved &&
        this.phase === WorkoutPhase.REST &&
        Math.abs(shared.rest - this.restLeftMs) < RING_ECHO_MS;
      this.phase = shared.rest > 0 ? WorkoutPhase.REST : WorkoutPhase.SET;
      this.restLeftMs = shared.rest;
      this.restEndsAt = now + shared.rest;
      if (!sameRest) {
        this.restartRing();
      }
    } else if (shared.status === 'done' || shared.status === 'left' || shared.status === 'saved') {
      if (this.status === WorkoutStatus.ACTIVE || this.status === WorkoutStatus.IDLE) {
        if (isNew) {
          this.runningSince = 0;
        }
        const complete = this.records.length >= this.slots.length;
        this.finish(complete ? WorkoutStatus.DONE : WorkoutStatus.ENDED_EARLY, shared.end || now);
        this.leftOnPhone = !complete && shared.status === 'left';
      }
      // Our own Done, merged on the phone: keep saying so until the phone sends it back closed.
      if (shared.status === 'saved') {
        this.saveRequested = true;
      }
    } else if (shared.status === 'closed' && this.status !== WorkoutStatus.IDLE) {
      // Saved or discarded on the phone: nothing is left to continue or to summarise.
      // A `saved` echo of our own Done is not this: the phone has not saved it yet.
      this.finish(WorkoutStatus.IDLE, now);
      this.leftOnPhone = false;
      this.saveRequested = false;
    }
    return true;
  }

  snapshot(): SessionSnapshot {
    return {
      planKey: this.planKey(),
      id: this.id,
      rev: this.rev,
      startedAt: this.startedAt,
      closed: this.closed,
      leftOnPhone: this.leftOnPhone,
      saveRequested: this.saveRequested,
      endedAt: this.endedAt,
      status: this.status,
      phase: this.phase,
      paused: this.paused,
      position: this.position,
      reps: this.reps,
      counted: this.counted,
      edits: this.edits,
      manual: this.manual,
      // A running rest is described by its end time, so the snapshot stays still between taps.
      restLeftMs: this.paused ? this.restLeftMs : 0,
      restEndsAt: this.restEndsAt,
      activeMs: this.activeMs,
      runningSince: this.runningSince,
      lastActivityAt: this.lastActivityAt,
      records: this.records,
      skipped: this.skipped,
    };
  }

  /** Returns false, changing nothing, if the snapshot does not fit the current plan. */
  restore(saved: SessionSnapshot, now: number): boolean {
    if (
      saved.planKey !== this.planKey() ||
      !Array.isArray(saved.records) ||
      !Array.isArray(saved.skipped) ||
      !(saved.position >= 0) ||
      saved.position >= Math.max(1, this.slots.length)
    ) {
      return false;
    }
    this.id = saved.id;
    this.rev = saved.rev;
    this.startedAt = saved.startedAt;
    this.closed = saved.closed;
    this.leftOnPhone = saved.leftOnPhone ?? false;
    this.saveRequested = saved.saveRequested ?? false;
    this.endedAt = saved.endedAt;
    this.status = saved.status;
    this.phase = saved.phase;
    this.paused = saved.paused;
    this.position = saved.position;
    this.reps = saved.reps;
    // A count from an older build may hold edits, so it is kept as it was.
    this.counted = saved.counted ?? saved.reps;
    this.edits = saved.edits ?? 0;
    this.manual = saved.manual ?? false;
    this.restEndsAt = saved.restEndsAt;
    if (saved.phase !== WorkoutPhase.REST) {
      this.restLeftMs = 0;
    } else {
      this.restLeftMs = saved.paused ? saved.restLeftMs : Math.max(0, saved.restEndsAt - now);
      this.restartRing();
    }
    this.activeMs = saved.activeMs;
    this.runningSince = saved.runningSince;
    this.lastActivityAt = saved.lastActivityAt;
    // Records saved by an older build name no source.
    this.records = saved.records.map((old: SetRecord) => {
      const record: SetRecord = {
        exercise: old.exercise,
        set: old.set,
        reps: old.reps,
        source: old.source ?? SOURCE_SHOWN,
        at: old.at ?? 0,
      };
      return record;
    });
    this.skipped = saved.skipped;
    this.askingStillTraining = false;
    // The app was closed mid-workout: come back paused, without counting the time away.
    if (this.status === WorkoutStatus.ACTIVE) {
      this.stopClock(this.lastActivityAt);
      this.paused = true;
      this.lastActivityAt = now;
    }
    return true;
  }

  tick(now: number): TickEvent {
    if (this.status !== WorkoutStatus.ACTIVE) {
      return TickEvent.NONE;
    }
    if (this.askingStillTraining) {
      if (now - this.askedAt < IDLE_ANSWER_MS) {
        return TickEvent.NONE;
      }
      // Idle time after the last rep or tap is not workout time.
      this.rev++;
      this.finish(WorkoutStatus.ENDED_EARLY, this.lastActivityAt);
      return TickEvent.AUTO_ENDED;
    }
    if (now - this.lastActivityAt >= IDLE_PROMPT_MS) {
      this.askingStillTraining = true;
      this.askedAt = now;
      return TickEvent.STILL_TRAINING;
    }
    if (!this.paused && this.phase === WorkoutPhase.REST) {
      this.restLeftMs = Math.max(0, this.restEndsAt - now);
      if (this.restLeftMs === 0) {
        this.moveTo(this.position);
        return TickEvent.REST_OVER;
      }
    }
    return TickEvent.NONE;
  }

  private secondsIn(now: number): number {
    return Math.max(0, Math.round((now - this.startedAt) / 1000));
  }

  /** The source of the count on screen. */
  private countSource(): number {
    if (this.manual) {
      return SOURCE_HAND;
    }
    return this.counted > 0 ? SOURCE_WRIST : SOURCE_SHOWN;
  }

  private recordOf(slot: Slot, reps: number, source: number, now: number): SetRecord {
    const record: SetRecord = {
      exercise: slot.exercise,
      set: slot.set,
      reps: reps,
      source: source,
      at: this.secondsIn(now),
    };
    return record;
  }

  private entryOf(record: SetRecord): number[] {
    return [record.exercise, record.set, record.reps, record.source, record.at];
  }

  private putRecord(record: SetRecord): void {
    this.records = this.records
      .filter((old: SetRecord) => old.exercise !== record.exercise || old.set !== record.set)
      .concat([record]);
  }

  /**
   * The reps counted in the set under way when the phone is moving the workout past it, to be
   * logged first so they are not lost. Undefined if there are none, or the phone's are as good.
   */
  private unfinishedEntry(shared: SharedSession, now: number): number[] | undefined {
    if (
      shared.id !== this.id ||
      shared.status === 'closed' ||
      (shared.pos === this.position && shared.status === 'active') ||
      this.status !== WorkoutStatus.ACTIVE ||
      this.phase !== WorkoutPhase.SET ||
      this.reps === 0 ||
      shared.skip.indexOf(this.exerciseIndex) >= 0
    ) {
      return undefined;
    }
    const slot = this.slots[this.position];
    const source = this.countSource();
    const logged = shared.log.some(
      (entry: number[]) =>
        entry[0] === slot.exercise && entry[1] === slot.set && entry[3] >= source,
    );
    return logged ? undefined : this.entryOf(this.recordOf(slot, this.reps, source, now));
  }

  /** A hand edit made on the phone of a set finished here. A hand edit made here stands. */
  private correctFinished(live: LiveReps, now: number): boolean {
    const slot = this.slots[live.pos];
    if (live.id !== this.id || !live.manual || this.closed || slot === undefined) {
      return false;
    }
    const done = this.records.find(
      (record: SetRecord) => record.exercise === slot.exercise && record.set === slot.set,
    );
    if (done === undefined || done.source >= SOURCE_HAND || done.reps === live.reps) {
      return false;
    }
    this.rev++;
    this.putRecord(this.recordOf(slot, live.reps, SOURCE_HAND, now));
    return true;
  }

  private planKey(): string {
    return JSON.stringify(this.plan);
  }

  private isCounting(): boolean {
    return this.status === WorkoutStatus.ACTIVE && !this.paused && this.phase === WorkoutPhase.SET;
  }

  private activate(now: number): void {
    this.status = WorkoutStatus.ACTIVE;
    this.paused = false;
    this.askingStillTraining = false;
    this.runningSince = now;
    this.lastActivityAt = now;
  }

  /** Fills the ring with the time left, or part of it if that is under the last set's rest. */
  private restartRing(): void {
    const done = this.slots[Math.max(this.position - 1, 0)];
    const base = done === undefined ? 0 : this.plan.exercises[done.exercise].rest * 1000;
    this.restSpanMs = Math.max(this.restLeftMs, base, 1);
  }

  private moveTo(position: number): void {
    this.position = position;
    this.resetCount();
    this.restLeftMs = 0;
    this.phase = WorkoutPhase.SET;
  }

  private resetCount(): void {
    this.reps = 0;
    this.counted = 0;
    this.edits = 0;
    this.manual = false;
  }

  private setReps(value: number): boolean {
    const before = this.reps;
    this.reps = value;
    return before < this.exercise.reps && value >= this.exercise.reps;
  }

  private nextSlot(accept: (slot: Slot) => boolean): number {
    for (let index = this.position + 1; index < this.slots.length; index++) {
      const slot = this.slots[index];
      if (this.skipped.indexOf(slot.exercise) < 0 && accept(slot)) {
        return index;
      }
    }
    return -1;
  }

  private stopClock(at: number): void {
    if (this.runningSince > 0) {
      this.activeMs += Math.max(0, at - this.runningSince);
      this.runningSince = 0;
    }
  }

  private finish(status: WorkoutStatus, at: number): void {
    this.stopClock(at);
    this.endedAt = at;
    this.paused = false;
    this.askingStillTraining = false;
    this.status = status;
  }
}
