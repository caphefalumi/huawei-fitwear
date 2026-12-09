import { describe, expect, it } from '@ohos/hypium';
import {
  HeartRateAlarm,
  HeartRateBuffer,
  HR_CLEAR_MS,
  HR_GAP_MS,
  HR_HIGH_MS,
  HR_HYSTERESIS_BPM,
  isPlausibleBpm,
  MAX_BATCH,
} from '../main/ets/features/health/HeartRateAlarm';
import { HeartRateBatch } from '../main/ets/features/link/SyncProtocol';

const LIMIT: number = 180;
const AT: number = 1764320000000;

/** One reading a second from `from` for `ms`; returns whether the warning changed on any of them. */
function feed(alarm: HeartRateAlarm, bpm: number, from: number, ms: number): boolean {
  let changed = false;
  for (let at = from; at <= from + ms; at += 1000) {
    changed = alarm.push(bpm, at) || changed;
  }
  return changed;
}

export default function heartRateTest() {
  describe('HeartRateAlarm', () => {
    it('warns only once the heart rate has stayed at the limit', 0, () => {
      const alarm = new HeartRateAlarm(LIMIT);
      expect(feed(alarm, LIMIT, AT, HR_HIGH_MS - 1000)).assertFalse();
      expect(alarm.high).assertFalse();
      expect(alarm.push(LIMIT + 2, AT + HR_HIGH_MS)).assertTrue();
      expect(alarm.high).assertTrue();
      // Still high: nothing new to say.
      expect(alarm.push(LIMIT + 5, AT + HR_HIGH_MS + 1000)).assertFalse();
    });

    it('ignores a single spike', 0, () => {
      const alarm = new HeartRateAlarm(LIMIT);
      feed(alarm, LIMIT + 20, AT, 3000);
      feed(alarm, LIMIT - 30, AT + 4000, HR_HIGH_MS);
      expect(alarm.high).assertFalse();
    });

    it('ends the warning only once clearly below the limit for a while', 0, () => {
      const alarm = new HeartRateAlarm(LIMIT);
      feed(alarm, LIMIT, AT, HR_HIGH_MS);
      expect(alarm.high).assertTrue();
      let at = AT + HR_HIGH_MS + 1000;
      // Just under the limit is not clearly below it.
      expect(feed(alarm, LIMIT - HR_HYSTERESIS_BPM, at, HR_CLEAR_MS * 2)).assertFalse();
      expect(alarm.high).assertTrue();
      at += HR_CLEAR_MS * 2 + 1000;
      expect(feed(alarm, LIMIT - HR_HYSTERESIS_BPM - 1, at, HR_CLEAR_MS)).assertTrue();
      expect(alarm.high).assertFalse();
    });

    it('starts over after a gap in the readings', 0, () => {
      const alarm = new HeartRateAlarm(LIMIT);
      feed(alarm, LIMIT, AT, HR_HIGH_MS - 2000);
      const later = AT + HR_HIGH_MS - 2000 + HR_GAP_MS + 1000;
      expect(alarm.push(LIMIT, later)).assertFalse();
      expect(alarm.push(LIMIT, later + 2000)).assertFalse();
      expect(alarm.high).assertFalse();
    });

    it('drops readings that are implausible or out of order', 0, () => {
      expect(isPlausibleBpm(24)).assertFalse();
      expect(isPlausibleBpm(251)).assertFalse();
      expect(isPlausibleBpm(Number.NaN)).assertFalse();
      expect(isPlausibleBpm(60)).assertTrue();
      const alarm = new HeartRateAlarm(LIMIT);
      feed(alarm, 300, AT, HR_HIGH_MS * 2);
      expect(alarm.high).assertFalse();
      alarm.push(LIMIT, AT + HR_HIGH_MS * 3);
      expect(alarm.push(LIMIT, AT)).assertFalse();
    });

    it('never warns with the limit off, and turning it off ends a warning', 0, () => {
      const off = new HeartRateAlarm(0);
      feed(off, 240, AT, HR_HIGH_MS * 3);
      expect(off.high).assertFalse();
      const alarm = new HeartRateAlarm(LIMIT);
      feed(alarm, LIMIT, AT, HR_HIGH_MS);
      expect(alarm.high).assertTrue();
      alarm.setLimit(0);
      expect(alarm.push(LIMIT, AT + HR_HIGH_MS + 1000)).assertTrue();
      expect(alarm.high).assertFalse();
      expect(alarm.clear()).assertFalse();
    });
  });

  describe('HeartRateBuffer', () => {
    it('hands each reading to the phone once', 0, () => {
      const buffer = new HeartRateBuffer('one');
      expect(buffer.take(false, LIMIT, false)).assertUndefined();
      buffer.add(150, AT);
      buffer.add(182, AT + 1000);
      const batch = buffer.take(true, LIMIT, false) as HeartRateBatch;
      const expected: HeartRateBatch = {
        id: 'one',
        bpm: [150, 182],
        at: [AT, AT + 1000],
        high: true,
        limit: LIMIT,
      };
      expect(JSON.stringify(batch)).assertEqual(JSON.stringify(expected));
      expect(buffer.size).assertEqual(0);
      expect(buffer.take(true, LIMIT, false)).assertUndefined();
    });

    it('sends an empty batch when forced, so the phone learns a warning ended', 0, () => {
      const buffer = new HeartRateBuffer('one');
      const batch = buffer.take(false, LIMIT, true) as HeartRateBatch;
      expect(batch.bpm.length).assertEqual(0);
      expect(batch.high).assertFalse();
      expect(new HeartRateBuffer('').take(false, LIMIT, true)).assertUndefined();
    });

    it('keeps the newest readings while the phone is away', 0, () => {
      const buffer = new HeartRateBuffer('one');
      for (let i = 0; i < MAX_BATCH + 10; i++) {
        buffer.add(100 + i, AT + i * 1000);
      }
      const batch = buffer.take(false, LIMIT, false) as HeartRateBatch;
      expect(batch.bpm.length).assertEqual(MAX_BATCH);
      expect(batch.bpm[0]).assertEqual(110);
      expect(batch.at[MAX_BATCH - 1]).assertEqual(AT + (MAX_BATCH + 9) * 1000);
    });
  });
}
