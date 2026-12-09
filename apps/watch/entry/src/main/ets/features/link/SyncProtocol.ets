/**
 * Phone ↔ watch workout sync. Every message is a protobuf Envelope; proto/ holds the schema. The
 * types here are the app's own, converted when frames are built and read.
 * Mirrors apps/mobile/src/features/watch/protocol.ts — change both together.
 */
import { KEY_BYTES, COMMIT_BYTES, SEALED } from './SecureLink';
import { voochealth } from './SyncProto';

/**
 * What both apps must run: the phone says it in its hello, the watch in its welcome. Raise it in both apps when one can no longer read the other.
 */
export const SYNC_VERSION: number = 10;
/** The most bytes read from a phone not yet allowed: enough for any hello. */
export const MAX_HELLO_CHARS: number = 256;
const MAX_MESSAGE_CHARS: number = 16000;
const MAX_EXERCISES: number = 30;
const MAX_SETS: number = 20;
const HEADER_CHARS: number = 13;
/** Numbers per finished set in `Session.finished_sets`. */
const LOG_FIELDS: number = 5;
const MAX_LOGGED_AFTER_S: number = 10000000;
/**
 * Where a finished set's count came from; the higher one wins a merge. Shown is a count nobody
 * counted on this device, wrist the watch's sensor count, hand one set by a person.
 */
export const SOURCE_SHOWN: number = 0;
export const SOURCE_WRIST: number = 1;
export const SOURCE_HAND: number = 2;
export const MAX_FOOD_LOGS: number = 20;
const MAX_FAVORITES: number = 5;
const MAX_APPLIED: number = 40;
const MAX_NUTRIENT: number = 1000000;

export interface PlanExercise {
  key: string;
  name: string;
  sets: number;
  reps: number;
  unit: string;
  rest: number;
  /** Adjacent exercises with the same non-empty value are a superset. */
  superset: string;
}

export interface WorkoutPlan {
  name: string;
  minutes: number;
  exercises: PlanExercise[];
  /** The heart rate to warn at, in bpm, from the wearer's age or setting; 0 or absent for none. */
  hrLimit?: number;
}

/** The wearer's heart rate readings since the last batch, oldest first, for the phone. */
export interface HeartRateBatch {
  id: string;
  bpm: number[];
  at: number[];
  /** The watch is warning the wearer that their heart rate has stayed above `limit`. */
  high: boolean;
  limit: number;
}

export interface SharedSession {
  id: string;
  /** Raised on every change; the higher one wins a merge, except for the log, merged per set. */
  rev: number;
  plan: string;
  /** 'active', 'done' (finished, not yet saved), 'left' (unfinished, left on the phone), 'saved' (Done tapped on the watch, for the phone to save) or 'closed' (saved or discarded). */
  status: string;
  at: number;
  end: number;
  pos: number;
  rest: number;
  /** One [exercise, set, reps, source, seconds after the start] per finished set. */
  log: number[][];
  skip: number[];
}

/**
 * The set on screen while it is counted, sent on every change, and by the phone on each hand
 * edit there. Never merged into the session: it is gone once the set is done.
 *
 * A hand edit on either device corrects the count, and the wrist's later reps add to the
 * corrected number. The edit with more `edits` wins, and the watch wins a tie.
 */
export interface LiveReps {
  id: string;
  pos: number;
  reps: number;
  /** Counted from the wrist, not with the buttons or the crown. From the phone, always false. */
  auto: boolean;
  counted: number;
  edits: number;
  /** `reps` was corrected by hand; the wrist's later reps add to it. */
  manual: boolean;
}

export interface Macros {
  protein: number;
  carbs: number;
  fat: number;
}

export interface FavoriteMeal {
  ref: string;
  name: string;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
}

export interface DayInfo {
  date: string;
  owner: string;
  kcalTarget: number;
  target: Macros;
  kcalEaten: number;
  eaten: Macros;
  /** The phone leaves it out while unchanged; FoodDay then keeps its own. */
  favorites?: FavoriteMeal[];
  applied: string[];
}

export interface FoodLog {
  id: string;
  ref: string;
  owner: string;
  at: number;
}

export interface SyncMessage {
  /**
   * 'hello', 'key', 'plan', 'day' (phone), 'welcome', 'food', 'hr' (watch), 'reps' or 'session'
   * (both).
   */
  t: string;
  v?: number;
  phone?: string;
  name?: string;
  id?: number;
  ok?: boolean;
  plan?: WorkoutPlan;
  /**
   * A plan's ID, made by the phone. With 'plan': that plan's. With 'welcome': the plan the watch
   * holds, so the phone need not send it again; empty when it holds none from this phone.
   */
  key?: string;
  watch?: string;
  refused?: string;
  /**
   * With 'hello': a commitment to the phone's public key, left out in a sealed hello. With 'key':
   * the phone's public key. With 'welcome': the watch's, in the one that answers a first hello.
   */
  commit?: Uint8Array;
  pub?: Uint8Array;
  session?: SharedSession;
  live?: LiveReps;
  day?: DayInfo;
  logs?: FoodLog[];
  hr?: HeartRateBatch;
}

export interface Slot {
  exercise: number;
  set: number;
}

export interface MergeResult {
  session: SharedSession;
  changed: boolean;
  /** The sender is out of date and should be sent the merged session. */
  reply: boolean;
}

/** Set-by-set order, alternating superset members within a round (same as the phone). */
export function sessionSlots(exercises: PlanExercise[]): Slot[] {
  const slots: Slot[] = [];
  let index = 0;
  while (index < exercises.length) {
    const first = exercises[index];
    let end = index + 1;
    while (
      first.superset !== '' &&
      end < exercises.length &&
      exercises[end].superset === first.superset
    ) {
      end++;
    }
    let rounds = 0;
    for (let member = index; member < end; member++) {
      rounds = Math.max(rounds, exercises[member].sets);
    }
    for (let set = 0; set < rounds; set++) {
      for (let member = index; member < end; member++) {
        if (set < exercises[member].sets) {
          const slot: Slot = { exercise: member, set: set };
          slots.push(slot);
        }
      }
    }
    index = end;
  }
  return slots;
}

const STATUSES: string[] = ['active', 'done', 'closed', 'left', 'saved'];

/** Zeros and empty values are left out of protobuf, as proto3 does; protobuf.js writes any set. */
function count(value: number): number | undefined {
  return value !== 0 ? value : undefined;
}

function text(value: string): string | undefined {
  return value !== '' ? value : undefined;
}

function refusalOf(refused: string | undefined): voochealth.watch.v1.Refusal | undefined {
  if (refused === 'paired-elsewhere') {
    return voochealth.watch.v1.Refusal.REFUSAL_PAIRED_ELSEWHERE;
  }
  return refused === 'unpaired' ? voochealth.watch.v1.Refusal.REFUSAL_UNPAIRED : undefined;
}

function toEnvelope(message: SyncMessage): voochealth.watch.v1.IEnvelope | undefined {
  if (message.t === 'welcome') {
    const welcome: voochealth.watch.v1.IWelcome = {
      syncVersion: count(message.v as number),
      accepted: message.ok ? true : undefined,
      planKey: text(message.key ?? ''),
      watchId: text(message.watch ?? ''),
      refusal: refusalOf(message.refused),
      publicKey: message.pub,
    };
    const envelope: voochealth.watch.v1.IEnvelope = { welcome: welcome };
    return envelope;
  }
  if (message.t === 'session') {
    const session = message.session as SharedSession;
    const log: number[] = [];
    session.log.forEach((entry: number[]) => {
      log.push(entry[0], entry[1], entry[2], entry[3], entry[4]);
    });
    const out: voochealth.watch.v1.ISession = {
      id: text(session.id),
      revision: count(session.rev),
      planName: text(session.plan),
      // The schema's 0 is "unspecified", so the first status is 1.
      status: count(STATUSES.indexOf(session.status) + 1),
      startedAtMs: count(session.at),
      endedAtMs: count(session.end),
      position: count(session.pos),
      restRemainingMs: count(session.rest),
      finishedSets: log,
      skippedExerciseIndexes: session.skip,
    };
    const envelope: voochealth.watch.v1.IEnvelope = { session: out };
    return envelope;
  }
  if (message.t === 'reps') {
    const live = message.live as LiveReps;
    const reps: voochealth.watch.v1.IRepCount = {
      sessionId: text(live.id),
      position: count(live.pos),
      reps: count(live.reps),
      fromWrist: live.auto ? true : undefined,
      wristReps: count(live.counted),
      edits: count(live.edits),
      manual: live.manual ? true : undefined,
    };
    const envelope: voochealth.watch.v1.IEnvelope = { repCount: reps };
    return envelope;
  }
  if (message.t === 'food') {
    const logs = (message.logs as FoodLog[]).map((log: FoodLog): voochealth.watch.v1.IFoodLog => {
      const item: voochealth.watch.v1.IFoodLog = {
        id: text(log.id),
        mealId: text(log.ref),
        ownerId: text(log.owner),
        loggedAtMs: count(log.at),
      };
      return item;
    });
    const batch: voochealth.watch.v1.IFoodLogBatch = { logs: logs };
    const envelope: voochealth.watch.v1.IEnvelope = { foodLogBatch: batch };
    return envelope;
  }
  if (message.t === 'hr') {
    const hr = message.hr as HeartRateBatch;
    const out: voochealth.watch.v1.IHeartRate = {
      sessionId: text(hr.id),
      bpm: hr.bpm,
      atMs: hr.at,
      high: hr.high ? true : undefined,
      limitBpm: count(hr.limit),
    };
    const envelope: voochealth.watch.v1.IEnvelope = { heartRate: out };
    return envelope;
  }
  if (message.t === 'ack') {
    const ack: voochealth.watch.v1.IAck = { frameId: count(message.id as number) };
    const envelope: voochealth.watch.v1.IEnvelope = { ack: ack };
    return envelope;
  }
  return undefined;
}

function toProto(envelope: voochealth.watch.v1.IEnvelope): string {
  const bytes: Uint8Array = voochealth.watch.v1.Envelope.encode(envelope).finish();
  let out = '';
  for (let index = 0; index < bytes.length; index++) {
    out += String.fromCharCode(bytes[index]);
  }
  return out;
}

function macrosOf(macros: voochealth.watch.v1.IMacros | null | undefined): Macros {
  const read: Macros = {
    protein: macros?.proteinG ?? 0,
    carbs: macros?.carbsG ?? 0,
    fat: macros?.fatG ?? 0,
  };
  return read;
}

function statusOf(status: number): string {
  return STATUSES[status - 1] ?? '';
}

function unitOf(unit: number): string {
  if (unit === voochealth.watch.v1.ExerciseUnit.EXERCISE_UNIT_SECONDS) {
    return 'seconds';
  }
  return unit === voochealth.watch.v1.ExerciseUnit.EXERCISE_UNIT_REPS ? 'reps' : '';
}

/**
 * The app's message in protobuf bytes, before the usual checks; undefined if they do not decode.
 * 64-bit fields may decode as BigInt on this runtime, hence Number().
 */
function fromProto(bytes: string): SyncMessage | undefined {
  const buffer = new Uint8Array(bytes.length);
  for (let index = 0; index < bytes.length; index++) {
    buffer[index] = bytes.charCodeAt(index);
  }
  let envelope: voochealth.watch.v1.Envelope;
  try {
    envelope = voochealth.watch.v1.Envelope.decode(buffer);
  } catch {
    return undefined;
  }
  // The watch only ever receives these. Decoded fields left out read as zero or empty.
  const hello = envelope.hello;
  if (hello) {
    const message: SyncMessage = {
      t: 'hello',
      v: hello.syncVersion ?? 0,
      phone: hello.phoneId ?? '',
      name: hello.phoneName ?? '',
      commit: hello.keyCommit ?? new Uint8Array(0),
    };
    return message;
  }
  const key = envelope.key;
  if (key) {
    const message: SyncMessage = { t: 'key', pub: key.publicKey ?? new Uint8Array(0) };
    return message;
  }
  const plan = envelope.plan;
  if (plan) {
    const exercises = (plan.exercises ?? []).map(
      (item: voochealth.watch.v1.IExercise): PlanExercise => {
        const exercise: PlanExercise = {
          key: item.key ?? '',
          name: item.name ?? '',
          sets: item.sets ?? 0,
          reps: item.target ?? 0,
          unit: unitOf(item.unit ?? 0),
          rest: item.restSeconds ?? 0,
          superset: item.superset ?? '',
        };
        return exercise;
      },
    );
    const read: WorkoutPlan = {
      name: plan.name ?? '',
      minutes: plan.minutes ?? 0,
      exercises: exercises,
      hrLimit: plan.heartRateLimitBpm ?? 0,
    };
    const message: SyncMessage = { t: 'plan', plan: read, key: plan.key ?? '' };
    return message;
  }
  const session = envelope.session;
  if (session) {
    const flat = session.finishedSets ?? [];
    if (flat.length % LOG_FIELDS !== 0) {
      return undefined;
    }
    const log: number[][] = [];
    for (let index = 0; index < flat.length; index += LOG_FIELDS) {
      log.push(flat.slice(index, index + LOG_FIELDS));
    }
    const read: SharedSession = {
      id: session.id ?? '',
      rev: session.revision ?? 0,
      plan: session.planName ?? '',
      status: statusOf(session.status ?? 0),
      at: Number(session.startedAtMs ?? 0),
      end: Number(session.endedAtMs ?? 0),
      pos: session.position ?? 0,
      rest: session.restRemainingMs ?? 0,
      log: log,
      skip: (session.skippedExerciseIndexes ?? []).slice(),
    };
    const message: SyncMessage = { t: 'session', session: read };
    return message;
  }
  const day = envelope.day;
  if (day) {
    const read: DayInfo = {
      date: day.date ?? '',
      owner: day.ownerId ?? '',
      kcalTarget: day.kcalTarget ?? 0,
      target: macrosOf(day.target),
      kcalEaten: day.kcalEaten ?? 0,
      eaten: macrosOf(day.eaten),
      applied: (day.appliedLogIds ?? []).slice(),
    };
    const list = day.favorites;
    if (list) {
      read.favorites = (list.favorites ?? []).map(
        (food: voochealth.watch.v1.IFavorite): FavoriteMeal => {
          const macros = macrosOf(food.macros);
          const meal: FavoriteMeal = {
            ref: food.mealId ?? '',
            name: food.name ?? '',
            kcal: food.kcal ?? 0,
            protein: macros.protein,
            carbs: macros.carbs,
            fat: macros.fat,
          };
          return meal;
        },
      );
    }
    const message: SyncMessage = { t: 'day', day: read };
    return message;
  }
  const count = envelope.repCount;
  if (count) {
    const live: LiveReps = {
      id: count.sessionId ?? '',
      pos: count.position ?? 0,
      reps: count.reps ?? 0,
      auto: count.fromWrist ?? false,
      counted: count.wristReps ?? 0,
      edits: count.edits ?? 0,
      manual: count.manual ?? false,
    };
    const message: SyncMessage = { t: 'reps', live: live };
    return message;
  }
  const ack = envelope.ack;
  if (ack) {
    const message: SyncMessage = { t: 'ack', id: ack.frameId ?? 0 };
    return message;
  }
  return undefined;
}

/**
 * Splits a message into frames "#id.index.total#bytes" of at most maxBytes, one per byte. No
 * frames for a message the watch never sends.
 */
export function encodeFrames(message: SyncMessage, maxBytes: number, id: number): string[] {
  return splitFrames(encodeBody(message), maxBytes, id);
}

/** The message as protobuf bytes, one per character; empty for a message the watch never sends. */
export function encodeBody(message: SyncMessage): string {
  const envelope = toEnvelope(message);
  return envelope !== undefined ? toProto(envelope) : '';
}

/** Frames for a body that is protobuf, or sealed. */
export function splitFrames(body: string, maxBytes: number, id: number): string[] {
  const size = Math.max(1, maxBytes - HEADER_CHARS);
  const total = Math.ceil(body.length / size);
  const frames: string[] = [];
  for (let index = 0; index < total; index++) {
    const part = body.slice(index * size, (index + 1) * size);
    frames.push(`#${id % 1000}.${index}.${total}#${part}`);
  }
  return frames;
}

export class FrameAssembler {
  lastId: number = -1;
  /** Whether the last message returned came sealed, as opposed to in the clear. */
  lastSealed: boolean = false;
  private id: number = -1;
  private next: number = 0;
  private text: string = '';
  private open: ((sealed: string) => string | undefined) | undefined = undefined;

  /**
   * `open` unseals a sealed message, returning what was inside or undefined if it does not open.
   * Without it, a sealed message is dropped.
   */
  constructor(open?: (sealed: string) => string | undefined) {
    this.open = open;
  }

  push(frame: string, maxChars: number = MAX_MESSAGE_CHARS): SyncMessage | undefined {
    const headerEnd = frame.indexOf('#', 1);
    if (!frame.startsWith('#') || headerEnd < 0) {
      return undefined;
    }
    const header = frame.slice(1, headerEnd).split('.');
    const id = Number(header[0]);
    const index = Number(header[1]);
    const total = Number(header[2]);
    if (index === 0) {
      this.id = id;
      this.next = 0;
      this.text = '';
    }
    if (id !== this.id || index !== this.next) {
      this.id = -1;
      return undefined;
    }
    this.text += frame.slice(headerEnd + 1);
    this.next++;
    // The limit protects the decoder from strangers: a sealed message has proved who sent it.
    const limit = this.text.charCodeAt(0) === SEALED ? MAX_MESSAGE_CHARS : maxChars;
    if (this.text.length > limit) {
      this.id = -1;
      return undefined;
    }
    if (this.next < total) {
      return undefined;
    }
    this.lastId = this.id;
    this.id = -1;
    this.lastSealed = this.text.charCodeAt(0) === SEALED;
    if (!this.lastSealed) {
      return readMessage(this.text);
    }
    const body = this.open !== undefined ? this.open(this.text) : undefined;
    return body !== undefined ? readMessage(body) : undefined;
  }
}

function isCount(value: number, max: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= max;
}

function isText(value: string, max: number): boolean {
  return typeof value === 'string' && value.length <= max;
}

export function isPlan(plan: WorkoutPlan): boolean {
  return (
    isText(plan.name, 60) &&
    isCount(plan.minutes, 600) &&
    (plan.hrLimit === undefined || isCount(plan.hrLimit, 250)) &&
    Array.isArray(plan.exercises) &&
    plan.exercises.length <= MAX_EXERCISES &&
    plan.exercises.every(
      (item: PlanExercise) =>
        isText(item.key, 60) &&
        isText(item.name, 60) &&
        isText(item.superset, 60) &&
        isCount(item.sets, MAX_SETS) &&
        item.sets > 0 &&
        isCount(item.reps, 1000) &&
        isCount(item.rest, 3600) &&
        (item.unit === 'reps' || item.unit === 'seconds'),
    )
  );
}

function isSession(session: SharedSession): boolean {
  return (
    isText(session.id, 64) &&
    session.id !== '' &&
    isCount(session.rev, 1000000) &&
    isText(session.plan, 60) &&
    STATUSES.indexOf(session.status) >= 0 &&
    Number.isFinite(session.at) &&
    Number.isFinite(session.end) &&
    isCount(session.pos, MAX_EXERCISES * MAX_SETS) &&
    isCount(session.rest, 3600000) &&
    Array.isArray(session.log) &&
    session.log.length <= MAX_EXERCISES * MAX_SETS &&
    session.log.every(
      (entry: number[]) =>
        Array.isArray(entry) &&
        entry.length === LOG_FIELDS &&
        isCount(entry[0], MAX_EXERCISES) &&
        isCount(entry[1], MAX_SETS) &&
        isCount(entry[2], 10000) &&
        isCount(entry[3], SOURCE_HAND) &&
        isCount(entry[4], MAX_LOGGED_AFTER_S),
    ) &&
    Array.isArray(session.skip) &&
    session.skip.length <= MAX_EXERCISES &&
    session.skip.every((index: number) => isCount(index, MAX_EXERCISES))
  );
}

function isLive(live: LiveReps): boolean {
  return (
    isText(live.id, 64) &&
    live.id !== '' &&
    isCount(live.pos, MAX_EXERCISES * MAX_SETS) &&
    isCount(live.reps, 10000) &&
    typeof live.auto === 'boolean' &&
    isCount(live.counted, 10000) &&
    isCount(live.edits, 1000000) &&
    typeof live.manual === 'boolean'
  );
}

function isMacros(macros: Macros): boolean {
  return (
    isCount(macros.protein, MAX_NUTRIENT) &&
    isCount(macros.carbs, MAX_NUTRIENT) &&
    isCount(macros.fat, MAX_NUTRIENT)
  );
}

export function isDay(day: DayInfo): boolean {
  return (
    isText(day.date, 10) &&
    isText(day.owner, 64) &&
    isCount(day.kcalTarget, MAX_NUTRIENT) &&
    isCount(day.kcalEaten, MAX_NUTRIENT) &&
    isMacros(day.target) &&
    isMacros(day.eaten) &&
    (day.favorites === undefined || isFavorites(day.favorites)) &&
    Array.isArray(day.applied) &&
    day.applied.length <= MAX_APPLIED &&
    day.applied.every((id: string) => isText(id, 64))
  );
}

function isFavorites(favorites: FavoriteMeal[]): boolean {
  return (
    Array.isArray(favorites) &&
    favorites.length <= MAX_FAVORITES &&
    favorites.every(
      (food: FavoriteMeal) =>
        isText(food.ref, 64) &&
        food.ref !== '' &&
        isText(food.name, 60) &&
        isCount(food.kcal, MAX_NUTRIENT) &&
        isCount(food.protein, MAX_NUTRIENT) &&
        isCount(food.carbs, MAX_NUTRIENT) &&
        isCount(food.fat, MAX_NUTRIENT),
    )
  );
}

/** Input from the radio is untrusted: anything malformed is ignored. */
function readMessage(bytes: string): SyncMessage | undefined {
  try {
    const read = fromProto(bytes);
    return read === undefined ? undefined : checkMessage(read);
  } catch {
    return undefined;
  }
}

/** The message if it is valid. May throw on a malformed one, so call it inside a try. */
function checkMessage(message: SyncMessage): SyncMessage | undefined {
  if (message.t === 'hello') {
    const commit = message.commit as Uint8Array;
    return isText(message.phone as string, 64) &&
      message.phone !== '' &&
      (commit.length === 0 || commit.length === COMMIT_BYTES)
      ? message
      : undefined;
  }
  if (message.t === 'key') {
    return (message.pub as Uint8Array).length === KEY_BYTES ? message : undefined;
  }
  if (message.t === 'plan') {
    return isPlan(message.plan as WorkoutPlan) && isText(message.key as string, 16)
      ? message
      : undefined;
  }
  if (message.t === 'session') {
    return isSession(message.session as SharedSession) ? message : undefined;
  }
  if (message.t === 'reps') {
    return isLive(message.live as LiveReps) ? message : undefined;
  }
  if (message.t === 'day') {
    return isDay(message.day as DayInfo) ? message : undefined;
  }
  if (message.t === 'ack') {
    return isCount(message.id as number, 999) ? message : undefined;
  }
  return undefined;
}

/** Positive if `a` is the better record of one set: by source, then the later, then more reps. */
export function compareEntries(a: number[], b: number[]): number {
  if (a[3] !== b[3]) {
    return a[3] - b[3];
  }
  return a[4] !== b[4] ? a[4] - b[4] : a[2] - b[2];
}

/** One entry per set, the best one given, in a fixed order. */
export function mergeLogs(first: number[][], second: number[][]): number[][] {
  const best: Map<number, number[]> = new Map<number, number[]>();
  first.concat(second).forEach((entry: number[]) => {
    const key = entry[0] * 100 + entry[1];
    const kept = best.get(key);
    if (kept === undefined || compareEntries(entry, kept) > 0) {
      best.set(key, entry);
    }
  });
  const keys: number[] = [];
  best.forEach((_: number[], key: number) => {
    keys.push(key);
  });
  keys.sort((a: number, b: number) => a - b);
  return keys.map((key: number) => best.get(key) as number[]);
}

function sameLog(a: number[][], b: number[][]): boolean {
  return (
    a.length === b.length && JSON.stringify(mergeLogs(a, [])) === JSON.stringify(mergeLogs(b, []))
  );
}

function sortedSkip(skip: number[]): number[] {
  return skip.slice().sort((a: number, b: number) => a - b);
}

/** Everything but `rev` and the running rest, which is a different number on each read. */
function sameState(a: SharedSession, b: SharedSession): boolean {
  return (
    a.id === b.id &&
    a.status === b.status &&
    a.pos === b.pos &&
    a.at === b.at &&
    a.end === b.end &&
    sameLog(a.log, b.log) &&
    sortedSkip(a.skip).join() === sortedSkip(b.skip).join()
  );
}

function sameContent(a: SharedSession, b: SharedSession): boolean {
  return a.rev === b.rev && sameState(a, b);
}

function tieKey(session: SharedSession): number[] {
  const head: number[] = [
    session.pos,
    STATUSES.indexOf(session.status),
    session.end,
    session.at,
    session.rest,
    session.skip.length,
  ];
  return head.concat(sortedSkip(session.skip));
}

/**
 * Orders two versions of one workout with the same `rev`. It looks only at their content, so both
 * devices pick the same one.
 */
function compareTied(a: SharedSession, b: SharedSession): number {
  const left = tieKey(a);
  const right = tieKey(b);
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) {
      return left[index] - (index < right.length ? right[index] : -1);
    }
  }
  return 0;
}

/**
 * Merges two versions of the workout under way. For one workout the result does not depend on which
 * device runs it: the newer version wins, finished sets are merged one by one, and 'closed' stays.
 */
export function mergeSessions(
  local: SharedSession | undefined,
  remote: SharedSession,
): MergeResult {
  if (local === undefined || local.id !== remote.id) {
    const adopt =
      local === undefined
        ? remote.status !== 'closed'
        : remote.status !== 'closed' && (local.status === 'closed' || remote.at > local.at);
    const kept = adopt || local === undefined ? remote : local;
    const result: MergeResult = {
      session: kept,
      changed: adopt,
      reply: !adopt && local !== undefined,
    };
    return result;
  }
  const newer = remote.rev !== local.rev ? remote.rev - local.rev : compareTied(remote, local);
  const winner = newer > 0 ? remote : local;
  const closed = local.status === 'closed' || remote.status === 'closed';
  const session: SharedSession = {
    id: winner.id,
    rev: winner.rev,
    plan: winner.plan,
    status: closed ? 'closed' : winner.status,
    at: winner.at,
    end: winner.end,
    pos: winner.pos,
    rest: winner.rest,
    log: mergeLogs(local.log, remote.log),
    skip: winner.skip,
  };
  // A result neither newest version holds is a new one, so its `rev` goes above both.
  const held = [local, remote].some(
    (side: SharedSession) => side.rev === winner.rev && sameState(side, session),
  );
  if (!held) {
    session.rev = winner.rev + 1;
  }
  const result: MergeResult = {
    session: session,
    changed: !sameContent(session, local),
    reply: !sameContent(session, remote),
  };
  return result;
}
