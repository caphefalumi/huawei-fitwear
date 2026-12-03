// Loads the shipped rep counter from apps/watch so the replays run the same code as the watch.
// RepCounter.ets is plain TypeScript apart from its extension, so it is copied to build/ as .ts,
// together with a stub of RepProfiles (only its type is needed).
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const reps = path.join(here, '../../apps/watch/entry/src/main/ets/features/reps');
const build = path.join(here, 'build');

export async function loadCounter() {
  fs.mkdirSync(build, { recursive: true });
  fs.copyFileSync(path.join(reps, 'RepCounter.ets'), path.join(build, 'RepCounter.ts'));
  fs.writeFileSync(
    path.join(build, 'RepProfiles.ts'),
    'export interface RepProfile { minAcc: number; minGyr: number }\n',
  );
  return (await import(pathToFileURL(path.join(build, 'RepCounter.ts')).href)).RepCounter;
}

/** The shipped model, on ONNX Runtime. Set IMU_REPNET_ONNX to the bundle's imu_repnet.onnx. */
export async function loadModel(ort) {
  const file = process.env.IMU_REPNET_ONNX;
  if (!file) throw new Error('set IMU_REPNET_ONNX to imu_repnet.onnx');
  const session = await ort.InferenceSession.create(file, {
    intraOpNumThreads: 1,
    interOpNumThreads: 1,
  });
  return {
    run: async (window) => {
      const out = await session.run({
        [session.inputNames[0]]: new ort.Tensor('float32', window, [1, 6, 256]),
      });
      return {
        periodicity: out[session.outputNames[0]].data,
        rate: out[session.outputNames[1]].data,
      };
    },
  };
}
