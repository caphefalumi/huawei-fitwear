// Replays a set logged on the watch (debug build, RepTrace lines) through the shipped counter, and
// prints each change of the shown count, in seconds from the set's start.
//
// usage: IMU_REPNET_ONNX=<imu_repnet.onnx> bun replay_trace.mjs <hilog.txt>
// Get the log with: hdc shell "hilog -x -T RepTrace" > hilog.txt
// The `RepTrace: done ...` lines are printed as logged, to compare with your own count.
import fs from 'fs';
import ort from 'onnxruntime-node';
import { loadCounter, loadModel } from './counter.mjs';

const RepCounter = await loadCounter();
const model = await loadModel(ort);
const text = fs.readFileSync(process.argv[2], 'utf8');

// Each `start` line begins a new set; the samples after it belong to that set.
const sets = [];
let current = null;
for (const line of text.split('\n')) {
  const start = line.match(/RepTrace: start (\S+) (\S+) (\S+)/);
  if (start) {
    current = { name: start[1], minAcc: Number(start[2]), minGyr: Number(start[3]), samples: {} };
    sets.push(current);
    continue;
  }
  const trace = line.match(/RepTrace: (\d+) (\S+)/);
  if (!trace || current === null) continue;
  const values = trace[2].split(',').map(Number);
  for (let i = 0; i < values.length / 6; i++) {
    current.samples[Number(trace[1]) + i] = values.slice(6 * i, 6 * i + 6);
  }
}

for (const set of sets) {
  const count = Math.max(...Object.keys(set.samples).map(Number)) + 1;
  const counter = new RepCounter(model, { minAcc: set.minAcc, minGyr: set.minGyr });
  const changes = [];
  let shown = 0;
  for (let i = 0; i < count; i++) {
    const row = set.samples[i] ?? [0, 0, 0, 0, 0, 0];
    // The counter takes 100 Hz rows and averages them to 20 Hz. This log is already 20 Hz, so
    // each sample is sent as five identical 100 Hz rows.
    counter.push([row, row, row, row, row]);
    if (i % 10 === 9) {
      await counter.update();
      if (counter.count !== shown) {
        shown = counter.count;
        changes.push(`${((i + 1) / 20).toFixed(1)}s:${shown}`);
      }
    }
  }
  console.log(`${set.name}: final ${counter.finalCount()}, shown ${shown}`);
  console.log(`  ${changes.join(' ')}`);
}

for (const line of text.split('\n')) {
  if (/RepTrace: done /.test(line)) console.log(line.trim());
}
