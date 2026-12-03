// Replays MM-Fit sets through the shipped counter, at its pace, 1.5x slower and with the gate
// signal scaled to 70%. Each set is followed by its rest (up to 30 s after the set's start).
// Done is tapped 2 s after the labelled end, as in docs/watch/rep-counting.md.
//
// usage: IMU_REPNET_ONNX=<imu_repnet.onnx> bun replay.mjs <segments_dir> <workout numbers...>
// e.g.   bun replay.mjs data/segments 0 1 2
// Writes <segments_dir>/res_wXX.json: one entry per set and scenario.
import fs from 'fs';
import ort from 'onnxruntime-node';
import { loadCounter, loadModel } from './counter.mjs';

const [dir, ...workouts] = process.argv.slice(2);
const RepCounter = await loadCounter();
const model = await loadModel(ort);
const SCENARIOS = [
  ['pace', 1, 1],
  ['slow', 1.5, 1],
  ['weak', 1, 0.7],
];

/** Resamples rows by factor f (rows get longer), scaling the mean-removed acc by 1/f². */
function slow(rows, f) {
  const n = Math.floor((rows.length - 1) * f);
  const mean = [0, 0, 0];
  for (const r of rows) for (let k = 0; k < 3; k++) mean[k] += r[k] / rows.length;
  return Array.from({ length: n }, (_, i) => {
    const x = i / f;
    const j = Math.floor(x);
    const a = x - j;
    return rows[j].map((v, k) => {
      const y = v + (rows[j + 1][k] - v) * a;
      return k < 3 ? mean[k] + (y - mean[k]) / (f * f) : y / f;
    });
  });
}

for (const w of workouts) {
  const name = 'w' + String(w).padStart(2, '0');
  const sets = JSON.parse(fs.readFileSync(`${dir}/${name}.json`));
  const out = [];
  const buffers = {};
  for (const g of sets) {
    const raw = (buffers[g.file] ??= fs.readFileSync(`${dir}/${g.file}`));
    const samples = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
    for (const [scenario, f, gateScale] of SCENARIOS) {
      let rows = [];
      for (let i = g.start; i < g.rest; i++) rows.push(Array.from(samples.subarray(i * 6, i * 6 + 6)));
      if (f !== 1) rows = slow(rows, f);
      const doneAt = Math.round((g.end - g.start) * f) + 200;
      // The gate signal is scaled; the counts' periodicity and rate are left as they were.
      const scaled = {
        run: async (window) => {
          const o = await model.run(window);
          return {
            periodicity: Float32Array.from(o.periodicity, (v) => v * gateScale),
            rate: o.rate,
          };
        },
      };
      const counter = new RepCounter(scaled, { minAcc: g.p[0], minGyr: g.p[1] });
      let done = null;
      let jumps = 0;
      let last = 0;
      for (let i = 0; i + 50 <= rows.length; i += 50) {
        counter.push(rows.slice(i, i + 50));
        await counter.update();
        if (i + 50 <= doneAt) {
          if (last > 0 && counter.count - last >= 2) jumps++;
          last = counter.count;
        }
        if (done === null && (i + 50 >= doneAt || i + 100 > rows.length)) {
          done = counter.finalCount();
        }
      }
      out.push({
        name: scenario,
        ex: g.ex,
        reps: g.reps,
        done,
        jumps,
        extra: counter.finalCount() - done,
      });
    }
  }
  fs.writeFileSync(`${dir}/res_${name}.json`, JSON.stringify(out));
  console.log(name, out.length, 'replays');
}
