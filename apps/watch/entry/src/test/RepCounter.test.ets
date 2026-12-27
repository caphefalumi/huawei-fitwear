import { describe, expect, it } from '@ohos/hypium';
import { GRID_PERIOD_NS, ImuResampler } from '../main/ets/features/reps/ImuResampler';
import { RepCounter, RepModel, RepNetOutput } from '../main/ets/features/reps/RepCounter';
import { RepProfile, repProfile } from '../main/ets/features/reps/RepProfiles';

// Expected values come from the bundle's reference counter algorithm in NumPy
// (reference_counter.py _block_average, _window, _add, real_count) on the same signal.

const ANY_MOTION: RepProfile = { minAcc: 0.4, minGyr: 0.1 };

function row(i: number): number[] {
  return [
    2.0 * Math.sin(0.07 * i) + 9.0,
    0.8 * Math.cos(0.11 * i) - 1.0,
    0.5 * Math.sin(0.031 * i + 1.0),
    0.01 * Math.sin(0.05 * i),
    0.02 * Math.cos(0.09 * i),
    0.015 * Math.sin(0.13 * i + 0.5),
  ];
}

function rows(from: number, to: number): number[][] {
  const result: number[][] = [];
  for (let i = from; i < to; i++) {
    result.push(row(i));
  }
  return result;
}

/** Samples from..to of slow reps: the forearm tilts by 0.5 rad and back every 5 s. */
function slowTilts(from: number, to: number): number[][] {
  const result: number[][] = [];
  for (let i = from; i < to; i++) {
    const phase = (2 * Math.PI * i) / 500;
    const angle = 0.25 * (1 - Math.cos(phase));
    const turn = 0.1 * Math.PI * Math.sin(phase);
    result.push([9.81 * Math.sin(angle), 0, 9.81 * Math.cos(angle), 0, turn, 0]);
  }
  return result;
}

function rampModel(windows: Float32Array[]): RepModel {
  const periodicity = new Float32Array(128);
  for (let k = 0; k < 128; k++) {
    periodicity[k] = (k + 1) / 128;
  }
  const rate = new Float32Array(128).fill(1.2);
  return {
    run: (window: Float32Array): Promise<RepNetOutput> => {
      windows.push(window);
      const output: RepNetOutput = { periodicity: periodicity, rate: rate };
      return Promise.resolve(output);
    },
  };
}

class ScriptedModel {
  periodicity: number = 1;
  rate: number = 1;

  model(): RepModel {
    return {
      run: (window: Float32Array): Promise<RepNetOutput> => {
        const output: RepNetOutput = {
          periodicity: new Float32Array(128).fill(this.periodicity),
          rate: new Float32Array(128).fill(this.rate),
        };
        return Promise.resolve(output);
      },
    };
  }
}

/** Counts 30 s of slowTilts(), 6 reps, with a lateral raise's profile and a model sure of the set. */
async function countTilts(rate: number): Promise<number> {
  const model = new ScriptedModel();
  model.rate = rate;
  const counter = new RepCounter(model.model(), repProfile('lateral-raise') as RepProfile);
  for (let hop = 0; hop < 60; hop++) {
    counter.push(slowTilts(hop * 50, hop * 50 + 50));
    await counter.update();
  }
  return counter.finalCount();
}

function expectNear(actual: number, expected: number, tolerance: number): void {
  expect(Math.abs(actual - expected)).assertLessOrEqual(tolerance);
}

function column(window: Float32Array, t: number): number[] {
  const values: number[] = [];
  for (let c = 0; c < 6; c++) {
    values.push(window[c * 256 + t]);
  }
  return values;
}

function expectColumn(window: Float32Array, t: number, expected: number[]): void {
  column(window, t).forEach((value: number, c: number) => expectNear(value, expected[c], 1e-5));
}

const BASE: number = 5000000000000;

function accel(ms: number): number[] {
  return [0.1 * ms, 2, -ms];
}

function gyro(ms: number): number[] {
  return [0.01 * ms, -0.5, 0.002 * ms + 1];
}

export default function repCounterTest() {
  describe('RepCounter', () => {
    it('averages blocks across chunks and right-aligns a short window', 0, async () => {
      const windows: Float32Array[] = [];
      const counter = new RepCounter(rampModel(windows), ANY_MOTION);
      for (let start = 0; start < 123; start += 37) {
        counter.push(rows(start, Math.min(start + 37, 123)));
        await counter.update();
      }
      expect(windows.length).assertEqual(4);
      const window = windows[3];
      for (let t = 0; t < 232; t++) {
        column(window, t).forEach((value: number) => expect(value).assertEqual(0));
      }
      expectColumn(
        window,
        232,
        [-0.085675858, 0.820319355, 0.402805656, 0.0183565654, 0.424672991, 0.167523861],
      );
      expectColumn(
        window,
        240,
        [0.0491593108, -0.122142173, 0.330891103, 0.170650348, -0.284306556, -0.129350528],
      );
      expectColumn(
        window,
        255,
        [1.70184541, 0.80122602, -0.639823616, -0.0853033066, -0.143807292, -0.0362771749],
      );
      expect(counter.referenceCount).assertEqual(2);
      expectNear(counter.realCount(), 1.39804693, 1e-6);
    });

    it('fills the window with the newest 256 samples', 0, async () => {
      const windows: Float32Array[] = [];
      const counter = new RepCounter(rampModel(windows), ANY_MOTION);
      counter.push(rows(0, 1500));
      await counter.update();
      expect(windows.length).assertEqual(1);
      expectColumn(
        windows[0],
        0,
        [0.388298601, 0.656312585, 0.543913126, -0.195499733, 0.1713956, -0.258184433],
      );
      expectColumn(
        windows[0],
        100,
        [0.619308591, -0.574055195, -0.56285727, -0.196506515, -0.214287743, 0.0357667357],
      );
      expectColumn(
        windows[0],
        255,
        [-1.98199713, 0.218402848, -0.16974093, -0.10106013, -0.369274586, 0.098664403],
      );
      expect(counter.referenceCount).assertEqual(8);
      expectNear(counter.realCount(), 7.74000031, 1e-6);
    });

    it('matches the reference count after every 0.5 s hop', 0, async () => {
      const counts = [
        1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6, 7, 7, 7, 8, 8, 9, 9, 9, 10, 10, 10, 11, 11, 11, 12, 12, 12,
        13, 13, 13, 14, 14, 14, 14, 15, 15, 15, 16, 16,
      ];
      const reals = [
        0.590625023, 1.1695313, 1.73671882, 2.29218759, 2.83593761, 3.36796888, 3.8882814,
        4.39687517, 4.89375019, 5.37890646, 5.85234398, 6.31406275, 6.76406277, 7.20234404,
        7.62890655, 8.04375032, 8.44687534, 8.8382816, 9.21796912, 9.58593788, 9.9421879,
        10.2867192, 10.6195317, 10.9406254, 11.2500004, 11.5523442, 11.854688, 12.1570317,
        12.4593755, 12.7617193, 13.064063, 13.3664068, 13.6687505, 13.9710943, 14.2734381,
        14.5757818, 14.8781256, 15.1804694, 15.4828131, 15.7851569,
      ];
      const windows: Float32Array[] = [];
      const counter = new RepCounter(rampModel(windows), ANY_MOTION);
      for (let hop = 0; hop < counts.length; hop++) {
        counter.push(rows(hop * 50, hop * 50 + 50));
        await counter.update();
        expect(counter.referenceCount).assertEqual(counts[hop]);
        expectNear(counter.realCount(), reals[hop], 1e-6);
      }
    });

    it('runs the model only when a new 0.1 s token has arrived', 0, async () => {
      const windows: Float32Array[] = [];
      const counter = new RepCounter(rampModel(windows), ANY_MOTION);
      counter.push(rows(0, 9));
      await counter.update();
      expect(windows.length).assertEqual(0);
      counter.push(rows(9, 10));
      await counter.update();
      await counter.update();
      expect(windows.length).assertEqual(1);
    });

    it('drops a window still running when the set restarts', 0, async () => {
      let finish: (output: RepNetOutput) => void = () => {};
      const counter = new RepCounter(
        {
          run: (window: Float32Array): Promise<RepNetOutput> =>
            new Promise<RepNetOutput>((resolve: (output: RepNetOutput) => void) => {
              finish = resolve;
            }),
        },
        ANY_MOTION,
      );
      counter.push(rows(0, 100));
      const running = counter.update();
      counter.reset();
      const output: RepNetOutput = {
        periodicity: new Float32Array(128).fill(1),
        rate: new Float32Array(128).fill(2),
      };
      finish(output);
      expect(await running).assertEqual(0);
      expect(counter.realCount()).assertEqual(0);
      // The new set's first window runs at once: 2 tokens at 0.2 reps each, counted as 1.
      counter.push(rows(0, 20));
      const next = counter.update();
      finish(output);
      await next;
      expect(counter.referenceCount).assertEqual(1);
    });
  });

  // Expected counts come from the display rules replayed in Python on the same script.
  describe('RepCounter display', () => {
    it(
      'shows reps once the set has gone on 2.5 s, each a second after the reference',
      0,
      async () => {
        const model = new ScriptedModel();
        const counter = new RepCounter(model.model(), ANY_MOTION);
        // Every token: periodicity 1, 1 rep/s, so 0.1 rep per 0.1 s token, 5 tokens per hop.
        // The gate opens on the first window and the stretch is confirmed at hop 6.
        for (let hop = 1; hop <= 8; hop++) {
          counter.push(rows((hop - 1) * 50, hop * 50));
          await counter.update();
          expect(counter.referenceCount).assertEqual(Math.floor(0.5 * hop + 0.7));
          expect(counter.count).assertEqual(hop < 6 ? 0 : Math.floor(0.5 * hop - 0.3));
        }
      },
    );

    it('holds the count once the set ends and goes on when the set does', 0, async () => {
      const model = new ScriptedModel();
      const counter = new RepCounter(model.model(), ANY_MOTION);
      let hop = 0;
      const shown: number[] = [];
      const step = async (periodicity: number): Promise<void> => {
        model.periodicity = periodicity;
        counter.push(rows(hop * 50, hop * 50 + 50));
        hop++;
        shown.push(await counter.update());
      };
      for (let i = 0; i < 6; i++) {
        await step(1);
      }
      const referenceAtStop = counter.referenceCount;
      // The set ends: later windows re-score every token low, so the reference drops.
      for (let i = 0; i < 4; i++) {
        await step(0.1);
      }
      expect(counter.referenceCount).assertLess(referenceAtStop);
      expect(shown[9]).assertEqual(shown[5]);
      // It goes on: the gate reopens and counting continues from the held count.
      for (let i = 0; i < 10; i++) {
        await step(1);
      }
      expect(shown[19]).assertLarger(shown[9]);
      for (let i = 1; i < shown.length; i++) {
        expect(shown[i]).assertLargerOrEqual(shown[i - 1]);
      }
    });

    it('records the rep the screen has not shown yet when the set is finished', 0, async () => {
      const model = new ScriptedModel();
      const counter = new RepCounter(model.model(), ANY_MOTION);
      expect(counter.finalCount()).assertEqual(0);
      for (let hop = 0; hop < 6; hop++) {
        counter.push(rows(hop * 50, hop * 50 + 50));
        await counter.update();
      }
      // 30 tokens of 0.1 rep: the screen leaves out 1 s (2.0 + 0.7 → 2), the record only 0.5 s (2.5 + 0.7 → 3).
      expect(counter.count).assertEqual(2);
      expect(counter.finalCount()).assertEqual(3);
      // Once the set has ended, the held count is what gets recorded.
      model.periodicity = 0.1;
      for (let hop = 6; hop < 10; hop++) {
        counter.push(rows(hop * 50, hop * 50 + 50));
        await counter.update();
      }
      expect(counter.finalCount()).assertEqual(counter.count);
    });

    it('counts nothing while the wrist is still', 0, async () => {
      const model = new ScriptedModel();
      model.rate = 2;
      const counter = new RepCounter(model.model(), ANY_MOTION);
      const still: number[][] = [];
      for (let i = 0; i < 50; i++) {
        still.push([0.3, -0.2, 9.8, 0.001, 0, -0.001]);
      }
      for (let hop = 0; hop < 6; hop++) {
        counter.push(still);
        await counter.update();
      }
      // The model alone finds 6 reps in 3 s of stillness; none are shown.
      expect(counter.referenceCount).assertEqual(6);
      expect(counter.count).assertEqual(0);
      for (let hop = 6; hop < 12; hop++) {
        counter.push(rows(hop * 50, hop * 50 + 50));
        await counter.update();
      }
      expect(counter.count).assertLargerOrEqual(1);
      expect(counter.count).assertLess(counter.referenceCount);
    });

    it('counts nothing while the model never finds a set going on', 0, async () => {
      const model = new ScriptedModel();
      // Periodicity 0.4: a rhythm too weak for the gate and for evidence of reps.
      model.periodicity = 0.4;
      const counter = new RepCounter(model.model(), ANY_MOTION);
      for (let hop = 0; hop < 30; hop++) {
        counter.push(rows(hop * 50, hop * 50 + 50));
        await counter.update();
        expect(counter.count).assertEqual(0);
        expect(counter.finalCount()).assertEqual(0);
      }
      expect(counter.referenceCount).assertEqual(6);
    });

    it('counts a set the gate misses once the model has found 2.5 reps', 0, async () => {
      const model = new ScriptedModel();
      // Periodicity 0.7 never opens the 0.9 gate, as on a watch that scores it lower.
      model.periodicity = 0.7;
      const counter = new RepCounter(model.model(), ANY_MOTION);
      const shown: number[] = [];
      const recorded: number[] = [];
      for (let hop = 0; hop < 10; hop++) {
        counter.push(rows(hop * 50, hop * 50 + 50));
        shown.push(await counter.update());
        recorded.push(counter.finalCount());
      }
      expect(JSON.stringify(shown)).assertEqual(JSON.stringify([0, 0, 0, 0, 0, 0, 0, 2, 3, 3]));
      expect(JSON.stringify(recorded)).assertEqual(JSON.stringify([0, 0, 0, 0, 0, 0, 0, 3, 3, 3]));
      expect(counter.referenceCount).assertEqual(4);
    });

    it('finds a slow set the gate misses once it fills the last 12.8 s', 0, async () => {
      const model = new ScriptedModel();
      // At 6 s a rep, 12.8 s hold 2.1 reps, so 2.5 reps never come.
      model.periodicity = 0.85;
      model.rate = 1 / 6;
      const counter = new RepCounter(model.model(), ANY_MOTION);
      for (let hop = 1; hop <= 35; hop++) {
        counter.push(rows((hop - 1) * 50, hop * 50));
        // Periodicity 0.85 over 12.5 of the 12.8 s is 0.83 of it, past the 0.8 needed.
        const expected = hop < 25 ? 0 : hop < 35 ? 2 : 3;
        expect(await counter.update()).assertEqual(expected);
      }
      expect(counter.referenceCount).assertEqual(3);
    });

    it('waits for one rep before a slow set counts', 0, async () => {
      const model = new ScriptedModel();
      // 5 s a rep: the gate opens on the first window and has stayed open 5 s at hop 11.
      model.rate = 0.2;
      const counter = new RepCounter(model.model(), ANY_MOTION);
      for (let hop = 1; hop <= 11; hop++) {
        counter.push(rows((hop - 1) * 50, hop * 50));
        expect(await counter.update()).assertEqual(hop < 11 ? 0 : 1);
      }
    });

    it('counts nothing for one slow arm movement', 0, async () => {
      const model = new ScriptedModel();
      model.rate = 0.2;
      const counter = new RepCounter(model.model(), ANY_MOTION);
      let reference = 0;
      for (let hop = 0; hop < 14; hop++) {
        // The gate stays open for 4.5 s, less than one 5 s rep.
        model.periodicity = hop < 9 ? 1 : 0.1;
        counter.push(rows(hop * 50, hop * 50 + 50));
        await counter.update();
        reference = Math.max(reference, counter.referenceCount);
        expect(counter.finalCount()).assertEqual(0);
      }
      expect(reference).assertEqual(1);
    });

    it('keeps the first rep of a slow set the model was unsure of', 0, async () => {
      const model = new ScriptedModel();
      model.rate = 0.25;
      const counter = new RepCounter(model.model(), ANY_MOTION);
      // For 7 s the model is unsure, then it is sure of the whole window. The gate opens at hop
      // 15 and the set starts 4 s before; as newer windows score the steps before that again,
      // its start moves back to 0.
      for (let hop = 0; hop < 24; hop++) {
        model.periodicity = hop < 14 ? 0.3 : 1;
        counter.push(rows(hop * 50, hop * 50 + 50));
        await counter.update();
      }
      expect(counter.finalCount()).assertEqual(3);
      expect(counter.referenceCount).assertEqual(3);
    });

    it('goes on at once when the set is found again within 10 s', 0, async () => {
      const model = new ScriptedModel();
      const counter = new RepCounter(model.model(), ANY_MOTION);
      const shown: number[] = [];
      // A set, a 1.5 s dip that closes the gate (a slow rep), then the set goes on.
      const script: number[] = [1, 1, 1, 1, 1, 1, 1, 1, 0.3, 0.3, 0.3, 1, 1, 1, 1];
      for (let hop = 0; hop < script.length; hop++) {
        model.periodicity = script[hop];
        counter.push(rows(hop * 50, hop * 50 + 50));
        shown.push(await counter.update());
      }
      // Without going on, the count would wait 2.5 s after the dip.
      expect(JSON.stringify(shown)).assertEqual(
        JSON.stringify([0, 0, 0, 0, 0, 2, 3, 3, 3, 3, 3, 4, 4, 5, 6]),
      );
    });

    it('waits for a new set to confirm after more than 10 s', 0, async () => {
      const model = new ScriptedModel();
      const counter = new RepCounter(model.model(), ANY_MOTION);
      const shown: number[] = [];
      for (let hop = 0; hop < 40; hop++) {
        const resting = hop >= 8 && hop < 32;
        model.periodicity = resting ? 0.3 : 1;
        model.rate = resting ? 0.05 : 1;
        counter.push(rows(hop * 50, hop * 50 + 50));
        shown.push(await counter.update());
      }
      // 12 s of rest: the next set shows 2.5 s after its gate opens at hop 33. This model scores
      // the whole window alike, so the set also reaches back into the rest.
      expect(shown[36]).assertEqual(3);
      expect(JSON.stringify(shown.slice(37))).assertEqual(JSON.stringify([5, 6, 7]));
    });

    it('drops a burst of rhythm that ends before 2.5 s', 0, async () => {
      const model = new ScriptedModel();
      const counter = new RepCounter(model.model(), ANY_MOTION);
      let reference = 0;
      for (let hop = 0; hop < 8; hop++) {
        // The gate opens on the first window and closes at hop 5, before the stretch is confirmed.
        model.periodicity = hop < 4 ? 1 : 0.1;
        counter.push(rows(hop * 50, hop * 50 + 50));
        await counter.update();
        reference = Math.max(reference, counter.referenceCount);
        expect(counter.count).assertEqual(0);
        expect(counter.finalCount()).assertEqual(0);
      }
      expect(reference).assertEqual(2);
    });

    it('reaches back to where the set began when the gate finds it late', 0, async () => {
      const model = new ScriptedModel();
      const counter = new RepCounter(model.model(), ANY_MOTION);
      // 10 s of slow reps (periodicity 0.6, 0.25 reps/s: too few for evidence), then fast
      // ones: the gate opens at hop 21 and confirms at hop 26.
      for (let hop = 0; hop < 26; hop++) {
        model.periodicity = hop < 20 ? 0.6 : 1;
        model.rate = hop < 20 ? 0.25 : 1;
        counter.push(rows(hop * 50, hop * 50 + 50));
        await counter.update();
        expect(counter.count).assertEqual(hop < 25 ? 0 : 7);
      }
      // The set reaches back a whole window (12.8 s), not only 4 s, because every step in it is
      // periodic: 7 of the reference's 8.
      expect(counter.referenceCount).assertEqual(8);
    });

    it('ignores wrist motion smaller than the exercise reps', 0, async () => {
      const model = new ScriptedModel();
      // rows() measures about 0.9 m/s² and 0.01 rad/s.
      const counter = new RepCounter(model.model(), { minAcc: 1.5, minGyr: 0.5 });
      for (let hop = 0; hop < 8; hop++) {
        counter.push(rows(hop * 50, hop * 50 + 50));
        await counter.update();
      }
      expect(counter.referenceCount).assertEqual(4);
      expect(counter.count).assertEqual(0);
      expect(counter.finalCount()).assertEqual(0);
    });
  });

  describe('RepCounter motion', () => {
    it('counts slow reps, which move the wrist little in 2 s', 0, async () => {
      expect(await countTilts(0.2)).assertEqual(6);
    });

    it('ignores the same movement when the model takes it for fast reps', 0, async () => {
      expect(await countTilts(1)).assertEqual(0);
    });
  });

  describe('RepProfiles', () => {
    it('leaves exercises the wrist cannot count to the buttons', 0, () => {
      [
        'leg-press',
        'leg-extension',
        'seated-leg-curl',
        'calf-raise',
        'plank',
        'russian-twist',
        'unknown',
      ].forEach((key: string) => expect(repProfile(key) === undefined).assertTrue());
      ['barbell-squat', 'push-up', 'hammer-curl', 'lateral-raise', 'triceps-pushdown'].forEach(
        (key: string) => expect(repProfile(key) !== undefined).assertTrue(),
      );
    });

    it('asks more wrist motion of exercises with bigger reps', 0, () => {
      const press = repProfile('shoulder-press') as RepProfile;
      const triceps = repProfile('triceps-pushdown') as RepProfile;
      expect(triceps.minAcc).assertLarger(press.minAcc);
      expect(triceps.minGyr).assertLarger(press.minGyr);
    });
  });

  describe('ImuResampler', () => {
    it('puts two sensors at different rates on one 10 ms grid', 0, () => {
      const resampler = new ImuResampler();
      // In time order: accelerometer every 8 ms from 0, gyroscope every 12.5 ms from 3 ms.
      for (let half = 0; half <= 400; half++) {
        const ms = half / 2;
        if (half % 16 === 0) {
          const a = accel(ms);
          expect(resampler.addAccel(BASE + ms * 1e6, a[0], a[1], a[2])).assertTrue();
        }
        if (half >= 6 && (half - 6) % 25 === 0) {
          const g = gyro(ms);
          expect(resampler.addGyro(BASE + ms * 1e6, g[0], g[1], g[2])).assertTrue();
        }
      }
      const grid = resampler.take();
      // From 3 ms (both sensors) to 183 ms (before the last gyro sample at 190.5 ms).
      expect(grid.length).assertEqual(19);
      grid.forEach((values: number[], index: number) => {
        const ms = 3 + index * (GRID_PERIOD_NS / 1e6);
        accel(ms)
          .concat(gyro(ms))
          .forEach((expected: number, axis: number) => expectNear(values[axis], expected, 1e-9));
      });
      expect(resampler.take().length).assertEqual(0);
    });

    it('waits for both sensors and ignores repeated timestamps', 0, () => {
      const resampler = new ImuResampler();
      resampler.addAccel(BASE, 1, 2, 3);
      resampler.addAccel(BASE + 10 * 1e6, 1, 2, 3);
      resampler.addAccel(BASE + 20 * 1e6, 1, 2, 3);
      expect(resampler.take().length).assertEqual(0);
      resampler.addGyro(BASE + 20 * 1e6, 4, 5, 6);
      resampler.addAccel(BASE + 30 * 1e6, 1, 2, 3);
      resampler.addGyro(BASE + 30 * 1e6, 4, 5, 6);
      resampler.addGyro(BASE + 30 * 1e6, 9, 9, 9);
      resampler.addAccel(BASE + 40 * 1e6, 1, 2, 3);
      resampler.addGyro(BASE + 40 * 1e6, 7, 7, 7);
      const grid = resampler.take();
      // The grid starts once the gyroscope reports: 20, 30 and 40 ms.
      expect(grid.length).assertEqual(3);
      expect(grid[1][3]).assertEqual(4);
      expect(grid[2][3]).assertEqual(7);
    });

    it('starts over after the sensors go quiet', 0, () => {
      const resampler = new ImuResampler();
      for (let ms = 0; ms <= 50; ms += 10) {
        resampler.addAccel(BASE + ms * 1e6, 1, 1, 1);
        resampler.addGyro(BASE + ms * 1e6, 1, 1, 1);
      }
      expect(resampler.take().length).assertEqual(6);
      expect(resampler.addAccel(BASE + 700 * 1e6, 2, 2, 2)).assertFalse();
      expect(resampler.addGyro(BASE + 705 * 1e6, 2, 2, 2)).assertTrue();
      expect(resampler.addAccel(BASE + 710 * 1e6, 2, 2, 2)).assertTrue();
      expect(resampler.addGyro(BASE + 715 * 1e6, 2, 2, 2)).assertTrue();
      // Nothing from the silence: the grid restarts at 705 ms.
      const grid = resampler.take();
      expect(grid.length).assertEqual(1);
      expect(grid[0][0]).assertEqual(2);
    });
  });
}
