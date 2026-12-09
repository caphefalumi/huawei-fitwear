import { describe, expect, it } from '@ohos/hypium';
import { MERGE_CASES } from './MergeCases';
import {
  DayInfo,
  encodeFrames,
  FavoriteMeal,
  FoodLog,
  FrameAssembler,
  HeartRateBatch,
  LiveReps,
  MAX_HELLO_CHARS,
  mergeLogs,
  mergeSessions,
  SharedSession,
  SyncMessage,
  WorkoutPlan,
} from '../main/ets/features/link/SyncProtocol';
import { FoodDay, isoDay } from '../main/ets/features/quicklog/FoodDay';
import { encodeState, restoreState } from '../main/ets/features/storage/SavedState';
import {
  IDLE_ANSWER_MS,
  IDLE_PROMPT_MS,
  TickEvent,
  WorkoutPhase,
  WorkoutSession,
  WorkoutStatus,
} from '../main/ets/features/workout/WorkoutSession';

interface MergeCase {
  name: string;
  a: SharedSession;
  b: SharedSession;
  merged: SharedSession;
}

/** What two devices must agree on, as one string; the order of the log does not matter. */
function content(session: SharedSession): string {
  return JSON.stringify([
    session.id,
    session.rev,
    session.status,
    session.pos,
    session.at,
    session.end,
    session.rest,
    mergeLogs(session.log, []),
    session.skip,
  ]);
}

const PLAN: WorkoutPlan = {
  name: 'Push',
  minutes: 10,
  exercises: [
    { key: 'a', name: 'A', sets: 2, reps: 3, unit: 'reps', rest: 60, superset: '' },
    { key: 'b', name: 'B', sets: 1, reps: 3, unit: 'reps', rest: 60, superset: '' },
  ],
};

const SUPERSET: WorkoutPlan = {
  name: 'Pair',
  minutes: 5,
  exercises: [
    { key: 'a', name: 'A', sets: 2, reps: 3, unit: 'reps', rest: 30, superset: 'p' },
    { key: 'b', name: 'B', sets: 2, reps: 3, unit: 'reps', rest: 30, superset: 'p' },
  ],
};

/**
 * Envelopes in hex, written and read the same way by apps/mobile's protocol test. AT needs more
 * than 32 bits.
 */
const AT: number = 1764320000000;
const HELLO_HEX: string = '0a17080a120270311a0fc49069e1bb876e2074686fe1baa169';
// The first hello of a link, committing to the key of KEY_HEX; the welcome that answers it.
const OPENING_HEX: string =
  '0a29080a120270311a0fc49069e1bb876e2074686fe1baa16922105737958cc7d7b90f705609c55af8691e';
const WELCOME_KEY_HEX: string =
  '1228080a220277313220493e82fc74464a59268817623d2053c5eb8e2cc4a988b4fee179ec6b010d531d';
const KEY_HEX: string = '4a220a2007a37cbc142093c8b755dc1b10e86cb426374ad16aa853ed0bdfc0b2b86d1c7c';
const WELCOME_HEX: string = '120c080a10011a026b3122027731';
const REFUSED_HEX: string = '1208080a220277312801';
const PLAN_HEX: string =
  '1a300a026b31120450757368180a22220a0b62656e63682d7072657373120b42656e6368207072657373180220082801303c';
const SESSION_HEX: string = '221f0a036f6e6510021a045075736820012880f0aacdac3338014a05000008011e';
const DAY_HEX: string =
  '32420a0a323032362d30332d30321202753118d00f2207086410c801183c286432060801100218033a016142170a150a026d3112045269636518f4032206080a10141805';
const TOTALS_HEX: string =
  '32290a0a323032362d30332d30321202753118d00f2207086410c801183c286432060801100218033a0161';
const FOOD_HEX: string = '3a180a160a056c6f672d3112026d311a0275312080f0aacdac33';
const REPS_HEX: string = '2a110a036f6e65100118042001280530013801';
const EDIT_HEX: string = '2a0d0a036f6e651001180630023801';
const ACK_HEX: string = '4202082a';
// Two heart rate readings with the warning on, and the plan of PLAN_HEX with a 180 bpm limit.
const HR_HEX: string = '521e0a036f6e6512049601b6011a0c80f0aacdac33e8f7aacdac33200128b401';
const PLAN_LIMIT_HEX: string =
  '1a330a026b31120450757368180a22220a0b62656e63682d7072657373120b42656e6368207072657373180220082801303c28b401';

function frame(hex: string, id: number = 1): string {
  let out = `#${id}.0.1#`;
  for (let index = 0; index < hex.length; index += 2) {
    out += String.fromCharCode(parseInt(hex.slice(index, index + 2), 16));
  }
  return out;
}

function hexBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let index = 0; index < out.length; index++) {
    out[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return out;
}

function bytesHex(bytes: Uint8Array): string {
  let out = '';
  for (let index = 0; index < bytes.length; index++) {
    out += (bytes[index] < 16 ? '0' : '') + bytes[index].toString(16);
  }
  return out;
}

const RICE: FavoriteMeal = {
  ref: 'm1',
  name: 'Rice',
  kcal: 500,
  protein: 10,
  carbs: 20,
  fat: 5,
};

function info(date: string, applied: string[] = [], owner: string = 'u1'): DayInfo {
  return {
    date: date,
    owner: owner,
    kcalTarget: 2000,
    kcalEaten: 100,
    target: { protein: 100, carbs: 200, fat: 60 },
    eaten: { protein: 1, carbs: 2, fat: 3 },
    favorites: [RICE],
    applied: applied,
  };
}

function emptyDay(now: number = Date.now()): FoodDay {
  return new FoodDay(now);
}

function loadedDay(now: number): FoodDay {
  const day = emptyDay(now);
  day.apply(info(isoDay(now)));
  return day;
}

function started(plan: WorkoutPlan = PLAN): WorkoutSession {
  const session = new WorkoutSession(plan);
  session.start(1000, 'one');
  return session;
}

/** The workout as the other device sends it next. ArkTS has no object spread. */
function sentAgain(shared: SharedSession, rev: number, status: string, end: number): SharedSession {
  const next: SharedSession = {
    id: shared.id,
    rev: rev,
    plan: shared.plan,
    status: status,
    at: shared.at,
    end: end,
    pos: shared.pos,
    rest: shared.rest,
    log: shared.log,
    skip: shared.skip,
  };
  return next;
}

export default function workoutSessionTest() {
  describe('WorkoutSession', () => {
    it('signals the target once and never goes below zero', 0, () => {
      const session = started();
      session.changeReps(-1, 1000);
      expect(session.reps).assertEqual(0);
      expect(session.changeReps(2, 1000)).assertFalse();
      expect(session.changeReps(1, 1000)).assertTrue();
      expect(session.changeReps(1, 1000)).assertFalse();
    });

    it('adds wrist reps on top of a hand correction', 0, () => {
      const session = started();
      session.addCounted(2, 1000);
      expect(session.reps).assertEqual(2);
      expect(session.manual).assertFalse();
      session.changeReps(1, 1000);
      expect(session.reps).assertEqual(3);
      expect(session.edits).assertEqual(1);
      // The wrist keeps counting on top of the corrected number.
      session.addCounted(2, 1000);
      expect(session.reps).assertEqual(5);
      expect(session.counted).assertEqual(4);
      expect(session.manual).assertTrue();
      session.doneSet(2000);
      expect(session.records[0].reps).assertEqual(5);
      // The next set counts from the wrist again.
      session.skipRest(2000);
      expect(session.manual).assertFalse();
      expect(session.counted).assertEqual(0);
      session.addCounted(1, 3000);
      expect(session.reps).assertEqual(1);
    });

    it('takes a hand edit from the phone only if it has seen every edit here', 0, () => {
      const session = started();
      session.addCounted(5, 1000);
      const edit: LiveReps = {
        id: 'one',
        pos: 0,
        reps: 7,
        auto: false,
        counted: 0,
        edits: 1,
        manual: true,
      };
      expect(session.applyLive(edit, 1000)).assertTrue();
      expect(session.reps).assertEqual(7);
      session.addCounted(1, 1000);
      expect(session.reps).assertEqual(8);
      // Sent again after a drop, or for another set: nothing changes.
      expect(session.applyLive(edit, 1000)).assertFalse();
      const otherSet: LiveReps = {
        id: 'one',
        pos: 1,
        reps: 1,
        auto: false,
        counted: 0,
        edits: 9,
        manual: true,
      };
      expect(session.applyLive(otherSet, 1000)).assertFalse();
      // Edited here at the same time: the watch wins the tie.
      session.changeReps(1, 1000);
      const tied: LiveReps = {
        id: 'one',
        pos: 0,
        reps: 2,
        auto: false,
        counted: 0,
        edits: 2,
        manual: true,
      };
      expect(session.applyLive(tied, 1000)).assertFalse();
      expect(session.reps).assertEqual(9);
      // Back to the wrist's count, as counted here.
      const wrist: LiveReps = {
        id: 'one',
        pos: 0,
        reps: 5,
        auto: false,
        counted: 0,
        edits: 3,
        manual: false,
      };
      expect(session.applyLive(wrist, 1000)).assertTrue();
      expect(session.reps).assertEqual(6);
      session.addCounted(1, 1000);
      expect(session.reps).assertEqual(7);
    });

    it('walks every set then finishes', 0, () => {
      const session = started();
      session.changeReps(3, 1000);
      session.doneSet(2000);
      expect(session.phase).assertEqual(WorkoutPhase.REST);
      expect(session.tick(62000)).assertEqual(TickEvent.REST_OVER);
      session.doneSet(63000);
      expect(session.exerciseIndex).assertEqual(1);
      session.skipRest(64000);
      session.doneSet(121000);
      expect(session.status).assertEqual(WorkoutStatus.DONE);
      expect(session.records.length).assertEqual(3);
      expect(session.exercisesDone).assertEqual(2);
      expect(session.activeMs).assertEqual(120000);
    });

    it('alternates a superset and rests only after each round', 0, () => {
      const session = started(SUPERSET);
      session.doneSet(2000);
      expect(session.exerciseIndex).assertEqual(1);
      expect(session.phase).assertEqual(WorkoutPhase.SET);
      session.doneSet(3000);
      expect(session.exerciseIndex).assertEqual(0);
      expect(session.setIndex).assertEqual(1);
      expect(session.phase).assertEqual(WorkoutPhase.REST);
    });

    it('drains the rest ring from the new time as soon as 15 s is added', 0, () => {
      const session = started();
      session.doneSet(2000);
      expect(session.restSpanMs).assertEqual(60000);
      session.extendRest(7000);
      expect(session.restLeftMs).assertEqual(70000);
      expect(session.restSpanMs).assertEqual(70000);
      session.tick(8000);
      expect(session.restLeftMs).assertEqual(69000);
      expect(session.restSpanMs).assertEqual(70000);
    });

    it('freezes rest and workout time while paused', 0, () => {
      const session = started();
      session.doneSet(2000);
      session.pause(12000);
      expect(session.tick(100000)).assertEqual(TickEvent.NONE);
      expect(session.restLeftMs).assertEqual(50000);
      session.resume(100000);
      session.tick(110000);
      expect(session.restLeftMs).assertEqual(40000);
      session.end(110000);
      expect(session.activeMs).assertEqual(21000);
    });

    it('keeps finished sets across skip, early end and continue', 0, () => {
      const session = started();
      session.doneSet(2000);
      session.skipExercise(4000);
      expect(session.exerciseIndex).assertEqual(1);
      expect(session.exercisesDone).assertEqual(0);
      session.end(5000);
      expect(session.status).assertEqual(WorkoutStatus.ENDED_EARLY);
      expect(session.records.length).assertEqual(1);
      session.reopen(6000);
      expect(session.status).assertEqual(WorkoutStatus.ACTIVE);
      expect(session.exerciseIndex).assertEqual(1);
    });

    it('asks after idling, then ends without counting the idle time', 0, () => {
      const session = started();
      session.changeReps(1, 5000);
      const asked = 5000 + IDLE_PROMPT_MS;
      expect(session.tick(asked)).assertEqual(TickEvent.STILL_TRAINING);
      expect(session.tick(asked + IDLE_ANSWER_MS)).assertEqual(TickEvent.AUTO_ENDED);
      expect(session.activeMs).assertEqual(4000);
    });
  });

  describe('Sync', () => {
    it('writes protobuf exactly as the phone test reads it', 0, () => {
      const session: SharedSession = {
        id: 'one',
        rev: 2,
        plan: 'Push',
        status: 'active',
        at: AT,
        end: 0,
        pos: 1,
        rest: 0,
        log: [[0, 0, 8, 1, 30]],
        skip: [],
      };
      const log: FoodLog = { id: 'log-1', ref: 'm1', owner: 'u1', at: AT };
      const live: LiveReps = {
        id: 'one',
        pos: 1,
        reps: 4,
        auto: true,
        counted: 5,
        edits: 1,
        manual: true,
      };
      const proto = (message: SyncMessage, id: number): string => encodeFrames(message, 180, id)[0];
      const welcome: SyncMessage = { t: 'welcome', v: 10, ok: true, key: 'k1', watch: 'w1' };
      expect(proto(welcome, 1)).assertEqual(frame(WELCOME_HEX));
      const refused: SyncMessage = {
        t: 'welcome',
        v: 10,
        ok: false,
        watch: 'w1',
        refused: 'paired-elsewhere',
      };
      expect(proto(refused, 2)).assertEqual(frame(REFUSED_HEX, 2));
      const withKey: SyncMessage = {
        t: 'welcome',
        v: 10,
        ok: false,
        watch: 'w1',
        pub: hexBytes(WELCOME_KEY_HEX.slice(20)),
      };
      expect(proto(withKey, 3)).assertEqual(frame(WELCOME_KEY_HEX, 3));
      expect(proto({ t: 'session', session: session }, 9)).assertEqual(frame(SESSION_HEX, 9));
      expect(proto({ t: 'food', logs: [log] }, 11)).assertEqual(frame(FOOD_HEX, 11));
      expect(proto({ t: 'reps', live: live }, 12)).assertEqual(frame(REPS_HEX, 12));
      expect(proto({ t: 'ack', id: 42 }, 13)).assertEqual(frame(ACK_HEX, 13));
      const hr: HeartRateBatch = {
        id: 'one',
        bpm: [150, 182],
        at: [AT, AT + 1000],
        high: true,
        limit: 180,
      };
      expect(proto({ t: 'hr', hr: hr }, 14)).assertEqual(frame(HR_HEX, 14));
    });

    it('reads the protobuf the phone writes, and rejects broken bytes', 0, () => {
      const hello = new FrameAssembler().push(frame(HELLO_HEX), MAX_HELLO_CHARS);
      expect(hello?.v).assertEqual(10);
      expect(hello?.phone).assertEqual('p1');
      expect(hello?.name).assertEqual('Điện thoại');
      expect((hello?.commit as Uint8Array).length).assertEqual(0);
      const opening = new FrameAssembler().push(frame(OPENING_HEX), MAX_HELLO_CHARS);
      expect(opening?.t).assertEqual('hello');
      expect(bytesHex(opening?.commit as Uint8Array)).assertEqual(
        '5737958cc7d7b90f705609c55af8691e',
      );
      const key = new FrameAssembler().push(frame(KEY_HEX), MAX_HELLO_CHARS);
      expect(key?.t).assertEqual('key');
      expect(bytesHex(key?.pub as Uint8Array)).assertEqual(KEY_HEX.slice(8));
      // A key of the wrong size is of no use.
      expect(
        new FrameAssembler().push(frame(KEY_HEX.replace('0a20', '0a1f').slice(0, -2))),
      ).assertUndefined();
      const plan = new FrameAssembler().push(frame(PLAN_HEX));
      const exercise = (plan?.plan as WorkoutPlan).exercises[0];
      expect(exercise.name).assertEqual('Bench press');
      expect(exercise.unit).assertEqual('reps');
      expect(exercise.rest).assertEqual(60);
      expect(plan?.key).assertEqual('k1');
      // No limit: the wearer turned the warning off on the phone.
      expect((plan?.plan as WorkoutPlan).hrLimit).assertEqual(0);
      const limited = new FrameAssembler().push(frame(PLAN_LIMIT_HEX))?.plan as WorkoutPlan;
      expect(limited.hrLimit).assertEqual(180);
      expect(limited.exercises[0].name).assertEqual('Bench press');
      const whole = frame(SESSION_HEX);
      const session = new FrameAssembler().push(whole)?.session as SharedSession;
      expect(session.at).assertEqual(AT);
      expect(typeof session.at).assertEqual('number');
      expect(session.status).assertEqual('active');
      expect(JSON.stringify(session.log)).assertEqual('[[0,0,8,1,30]]');
      const day = new FrameAssembler().push(frame(DAY_HEX))?.day as DayInfo;
      expect(day.eaten.fat).assertEqual(3);
      expect((day.favorites as FavoriteMeal[])[0].carbs).assertEqual(20);
      const totals = new FrameAssembler().push(frame(TOTALS_HEX));
      expect(totals?.day?.favorites).assertUndefined();
      const edit = new FrameAssembler().push(frame(EDIT_HEX))?.live as LiveReps;
      expect(JSON.stringify(edit)).assertEqual(
        '{"id":"one","pos":1,"reps":6,"auto":false,"counted":0,"edits":2,"manual":true}',
      );
      expect(new FrameAssembler().push(whole.slice(0, whole.length - 1))).assertUndefined();
      expect(new FrameAssembler().push(frame('ffffff'))).assertUndefined();
      expect(new FrameAssembler().push('#1.0.1#')).assertUndefined();
      expect(new FrameAssembler().push('VoocHealth Watch Ready')).assertUndefined();
    });

    it('reads an ack and remembers which message to ack', 0, () => {
      const assembler = new FrameAssembler();
      expect(assembler.push(frame(ACK_HEX, 12))?.id).assertEqual(42);
      expect(assembler.lastId).assertEqual(12);
      expect(assembler.push(frame('420308e807', 13))).assertUndefined();
    });

    it('rejects a plan with an exercise without sets, or with too many', 0, () => {
      ['18002008', '18152008'].forEach((sets: string) => {
        const bad = frame(PLAN_HEX.replace('18022008', sets));
        expect(new FrameAssembler().push(bad)).assertUndefined();
      });
    });

    it('drops a message longer than allowed', 0, () => {
      expect(new FrameAssembler().push(frame(DAY_HEX), 20)).assertUndefined();
    });

    it('splits protobuf into frames and puts it back together', 0, () => {
      const log: number[][] = [];
      for (let index = 0; index < 60; index++) {
        log.push([index % 30, index % 3, 10, 1, index]);
      }
      const session: SharedSession = {
        id: 'one',
        rev: 2,
        plan: 'Push',
        status: 'done',
        at: AT,
        end: AT + 1,
        pos: 59,
        rest: 0,
        log: log,
        skip: [2],
      };
      const frames = encodeFrames({ t: 'session', session: session }, 40, 5);
      expect(frames.length > 3).assertTrue();
      expect(frames.every((part: string) => part.length <= 40)).assertTrue();
      const assembler = new FrameAssembler();
      let read: SyncMessage | undefined = undefined;
      frames.forEach((part: string) => {
        read = assembler.push(part);
      });
      const back = (read as SyncMessage | undefined)?.session as SharedSession;
      expect(JSON.stringify(back)).assertEqual(JSON.stringify(session));
    });

    it('mirrors a workout started and trained on the other device', 0, () => {
      const phone = started();
      phone.changeReps(3, 1500);
      phone.doneSet(2000);
      const watch = new WorkoutSession(PLAN);
      const first = mergeSessions(watch.shared(2000), phone.shared(2000) as SharedSession);
      expect(first.changed).assertTrue();
      expect(first.reply).assertFalse();
      watch.applyShared(first.session, 12000);
      expect(watch.status).assertEqual(WorkoutStatus.ACTIVE);
      expect(watch.records.length).assertEqual(1);
      expect(watch.phase).assertEqual(WorkoutPhase.REST);
      expect(watch.restLeftMs).assertEqual(60000);
    });

    it('never loses a set when both devices changed, and converges', 0, () => {
      const a = started();
      const b = new WorkoutSession(PLAN);
      b.applyShared(a.shared(1000) as SharedSession, 1000);
      a.doneSet(2000);
      b.skipExercise(2000);
      b.doneSet(3000);
      const merged = mergeSessions(a.shared(4000), b.shared(4000) as SharedSession);
      expect(merged.session.log.length).assertEqual(2);
      expect(merged.reply).assertTrue();
      const back = mergeSessions(b.shared(4000), merged.session);
      expect(back.reply).assertFalse();
    });

    // The phone runs the same cases, so the two merges cannot drift apart.
    it('merges every shared case as the phone does, from either side', 0, () => {
      const cases = JSON.parse(MERGE_CASES) as MergeCase[];
      cases.forEach((item: MergeCase) => {
        const merged = mergeSessions(item.a, item.b).session;
        expect(content(merged)).assertEqual(content(item.merged));
        expect(content(mergeSessions(item.b, item.a).session)).assertEqual(content(item.merged));
        expect(content(mergeSessions(item.a, item.a).session)).assertEqual(content(item.a));
        expect(content(mergeSessions(merged, item.b).session)).assertEqual(content(merged));
        expect(content(mergeSessions(merged, item.a).session)).assertEqual(content(merged));
      });
    });

    it('logs the reps under way before the phone moves the workout past the set', 0, () => {
      const watch = started();
      watch.addCounted(2, 20000);
      const behind = watch.shared(21000) as SharedSession;
      const ahead: SharedSession = {
        id: behind.id,
        rev: behind.rev + 1,
        plan: behind.plan,
        status: 'active',
        at: behind.at,
        end: 0,
        pos: 1,
        rest: 0,
        // The phone logged the count it last saw before the link dropped.
        log: [[0, 0, 1, 0, 10]],
        skip: [],
      };
      expect(watch.applyShared(mergeSessions(behind, ahead).session, 30000)).assertTrue();
      expect(watch.position).assertEqual(1);
      expect(watch.records.length).assertEqual(1);
      expect(watch.records[0].reps).assertEqual(2);
      expect(watch.records[0].source).assertEqual(1);
      expect(watch.rev).assertEqual(ahead.rev + 1);
    });

    it('corrects a finished set the phone edited by hand', 0, () => {
      const watch = started();
      watch.addCounted(3, 1500);
      watch.doneSet(2000);
      const before = watch.rev;
      const edit: LiveReps = {
        id: watch.id,
        pos: 0,
        reps: 5,
        auto: false,
        counted: 0,
        edits: 1,
        manual: true,
      };
      expect(watch.applyLive(edit, 3000)).assertTrue();
      expect(watch.records[0].reps).assertEqual(5);
      expect(watch.records[0].source).assertEqual(2);
      expect(watch.rev).assertEqual(before + 1);
      expect(watch.applyLive(edit, 4000)).assertFalse();
    });

    it('keeps the finish time of a workout synced later', 0, () => {
      const watch = started();
      watch.doneSet(2000);
      watch.end(5000);
      expect(watch.shared(900000)?.end).assertEqual(5000);
    });

    it('closes a workout the phone saved', 0, () => {
      const watch = started();
      const saved = watch.shared(2000) as SharedSession;
      const closed: SharedSession = {
        id: saved.id,
        rev: saved.rev + 1,
        plan: saved.plan,
        status: 'closed',
        at: saved.at,
        end: 3000,
        pos: 0,
        rest: 0,
        log: [],
        skip: [],
      };
      watch.applyShared(mergeSessions(watch.shared(3000), closed).session, 3000);
      expect(watch.status).assertEqual(WorkoutStatus.IDLE);
      expect(watch.shared(3000)?.status).assertEqual('closed');
    });

    it('reports a workout left on the phone as left, not done, so the phone keeps it', 0, () => {
      const watch = started();
      watch.doneSet(2000);
      const shared = watch.shared(2000) as SharedSession;
      watch.applyShared(sentAgain(shared, shared.rev + 1, 'left', 2500), 2500);
      expect(watch.leftOnPhone).assertTrue();
      const echo = watch.shared(2600) as SharedSession;
      expect(echo.status).assertEqual('left');
    });

    it('drops a workout left on the phone once the phone saves it', 0, () => {
      const watch = started();
      const saved = watch.shared(2000) as SharedSession;
      watch.applyShared(sentAgain(saved, saved.rev + 1, 'left', 2500), 2500);
      expect(watch.leftOnPhone).assertTrue();
      const closed: SharedSession = sentAgain(saved, saved.rev + 2, 'closed', 3000);
      watch.applyShared(closed, 3000);
      expect(watch.status).assertEqual(WorkoutStatus.IDLE);
      expect(watch.leftOnPhone).assertFalse();
      expect(watch.isClosed).assertTrue();
    });

    it('asks the phone to save a finished workout, and waits for its closed', 0, () => {
      const watch = started();
      watch.end(5000);
      watch.requestSave();
      const asked = watch.shared(6000) as SharedSession;
      expect(asked.status).assertEqual('saved');
      watch.applyShared(asked, 6000);
      expect(watch.status).assertEqual(WorkoutStatus.ENDED_EARLY);
      expect(watch.savePending).assertTrue();
      expect(watch.shared(6100)?.status).assertEqual('saved');
      watch.applyShared(sentAgain(asked, asked.rev + 1, 'closed', 7000), 7000);
      expect(watch.status).assertEqual(WorkoutStatus.IDLE);
      expect(watch.savePending).assertFalse();
    });

    it('keeps asking the phone to save after the watch app restarts', 0, () => {
      const watch = started();
      watch.end(5000);
      watch.requestSave();
      const back = new WorkoutSession(PLAN);
      expect(back.restore(watch.snapshot(), 8000)).assertTrue();
      expect(back.savePending).assertTrue();
      expect(back.shared(8000)?.status).assertEqual('saved');
    });

    it('takes back its own Done from the phone even after losing it', 0, () => {
      const watch = started();
      watch.end(5000);
      const shared = watch.shared(5000) as SharedSession;
      watch.applyShared(sentAgain(shared, shared.rev + 1, 'saved', shared.end), 6000);
      expect(watch.savePending).assertTrue();
      expect(watch.shared(6000)?.status).assertEqual('saved');
    });
  });

  describe('FoodDay', () => {
    const noon = new Date(2026, 0, 10, 12, 0, 0).getTime();

    it('shows nothing and logs nothing before the phone has sent its figures', 0, () => {
      const day = emptyDay(noon);
      expect(day.hasData).assertFalse();
      expect(day.log(RICE, 'a', noon)).assertFalse();
    });

    it('has no meals to log for a new account until one is logged on the phone', 0, () => {
      const day = emptyDay(noon);
      const fresh = info('2026-01-10');
      fresh.favorites = [];
      day.apply(fresh);
      expect(day.hasData).assertTrue();
      expect(day.favorites.length).assertEqual(0);
      day.apply(info('2026-01-10'));
      expect(day.favorites.length).assertEqual(1);
      // An empty list clears the meals; only a list left out keeps them.
      day.apply(fresh);
      expect(day.favorites.length).assertEqual(0);
    });

    it('adds a quick log to the totals and undoes it', 0, () => {
      const day = loadedDay(noon);
      expect(day.log(RICE, 'a', noon)).assertTrue();
      expect(day.kcalEaten).assertEqual(600);
      expect(day.eaten.carbs).assertEqual(22);
      expect(day.waiting(RICE)).assertEqual(1);
      day.undoLast();
      expect(day.kcalEaten).assertEqual(100);
    });

    it('sends a quick log only once it can no longer be undone', 0, () => {
      const day = loadedDay(noon);
      day.log(RICE, 'a', noon);
      expect(day.due(noon + 1000).length).assertEqual(0);
      const due = day.due(noon + 2000);
      expect(due.length).assertEqual(1);
      expect(due[0].ref).assertEqual('m1');
      expect(due[0].owner).assertEqual('u1');
    });

    it('keeps a log until the phone totals include it, without counting it twice', 0, () => {
      const day = loadedDay(noon);
      day.log(RICE, 'a', noon);
      day.apply(info(isoDay(noon)));
      expect(day.kcalEaten).assertEqual(600);
      day.apply(info(isoDay(noon), ['a']));
      expect(day.pending.length).assertEqual(0);
      expect(day.kcalEaten).assertEqual(100);
    });

    it('drops another account logs and yesterday totals', 0, () => {
      const day = loadedDay(noon);
      day.log(RICE, 'a', noon);
      day.apply(info(isoDay(noon), [], 'u2'));
      expect(day.pending.length).assertEqual(0);
      day.today = isoDay(noon + 24 * 60 * 60 * 1000);
      expect(day.kcalEaten).assertEqual(0);
      expect(day.kcalTarget).assertEqual(2000);
    });

    it('keeps its favorites when a day leaves them out, but not for another account', 0, () => {
      const day = loadedDay(noon);
      const totals = info(isoDay(noon));
      totals.favorites = undefined;
      totals.kcalEaten = 900;
      day.apply(totals);
      expect(day.kcalEaten).assertEqual(900);
      expect(day.favorites.length).assertEqual(1);
      const other = info(isoDay(noon), [], 'u2');
      other.favorites = undefined;
      day.apply(other);
      expect(day.favorites.length).assertEqual(0);
    });
  });

  describe('SavedState', () => {
    const noon = new Date(2026, 0, 10, 12, 0, 0).getTime();
    const nextDay = noon + 24 * 60 * 60 * 1000;
    const none: WorkoutPlan = { name: '', minutes: 0, exercises: [] };

    it('restores a workout in progress, its plan and the nutrition figures', 0, () => {
      const session = new WorkoutSession(PLAN);
      const day = emptyDay(noon);
      day.apply(info(isoDay(noon)));
      session.start(noon, 'one');
      session.doneSet(noon + 1000);
      day.log(RICE, 'a', noon);
      const saved = encodeState(session, day, false, noon + 1000);

      const restoredDay = emptyDay(noon);
      const restored = restoreState(saved, none, restoredDay, noon + 11000).session;
      expect(restored.plan.name).assertEqual('Push');
      expect(restored.status).assertEqual(WorkoutStatus.ACTIVE);
      expect(restored.records.length).assertEqual(1);
      expect(restored.paused).assertTrue();
      expect(restored.restLeftMs).assertEqual(50000);
      expect(restoredDay.kcalEaten).assertEqual(600);
    });

    it('brings an interrupted workout back paused and keeps unsent quick logs', 0, () => {
      const session = new WorkoutSession(PLAN);
      const day = emptyDay(noon);
      day.apply(info(isoDay(noon)));
      session.start(noon, 'one');
      session.changeReps(1, noon + 5000);
      day.log(RICE, 'a', noon);
      const saved = encodeState(session, day, false, noon + 5000);

      const restoredDay = emptyDay(nextDay);
      const restored = restoreState(saved, none, restoredDay, nextDay).session;
      expect(restored.status).assertEqual(WorkoutStatus.ACTIVE);
      expect(restored.paused).assertTrue();
      expect(restored.hasProgress).assertTrue();
      expect(restored.manual).assertTrue();
      expect(restored.edits).assertEqual(1);
      expect(restored.activeMs).assertEqual(5000);
      expect(restored.tick(nextDay + 1000)).assertEqual(TickEvent.NONE);
      expect(restoredDay.kcalEaten).assertEqual(0);
      expect(restoredDay.pending.length).assertEqual(1);
    });

    it('ignores damaged data', 0, () => {
      const restored = restoreState('{oops', none, emptyDay(), noon).session;
      expect(restored.status).assertEqual(WorkoutStatus.IDLE);
      expect(restored.plan.exercises.length).assertEqual(0);
    });
  });
}
