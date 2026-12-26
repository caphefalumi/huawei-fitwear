// Simulates the exact 4-set curl protocol (Normal 10, Slow 10 at 5 s/rep, Normal 7, Slow 7 at 5 s/rep)
// through the shipped RepCounter.ets + imu_repnet.onnx:
//   (A) Rigid-body 6-DOF forearm curl physics (exact rotating gravity + centripetal/tangential accel + noise)
//   (B) Real human MM-Fit sets (bicep_curls, tricep_extensions, dumbbell_shoulder_press) at normal vs ~5 s/rep
//       using gravity-preserving slow() from slow.mjs, sliced to 10 and 7 reps.
//
// NOTE: Offline simulation only; does NOT replace physical watch sensor validation.
import fs from "fs"

import ort from "onnxruntime-node"

import { loadCounter, loadModel } from "./counter.mjs"
import { slow } from "./slow.mjs"

const RepCounter = await loadCounter()
const model = await loadModel(ort)

const G = 9.81
const DT = 0.01 // 100 Hz

// Deterministic PRNG (mulberry32) for reproducible sensor noise
function makeRng(seed) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randn(rng) {
  const u = Math.max(rng(), 1e-9)
  const v = rng()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

/**
 * Generates a realistic 100 Hz 6-DOF single-arm bicep curl:
 * - 3.0 s rest at start
 * - `reps` sinusoidal forearm flexion cycles of duration `periodSec` (amplitude ~105 deg, r = 0.28 m)
 * - 2.0 s rest before Done set
 * Includes rotating gravity g(t), tangential + centripetal linear accel, and realistic IMU noise.
 */
function synthCurl(reps, periodSec, seed = 42) {
  const rng = makeRng(seed)
  const preN = 300 // 3 s rest
  const setN = Math.round(reps * periodSec * 100)
  const postN = 200 // 2 s before Done set
  const totalN = preN + setN + postN
  const amp = (105 * Math.PI) / 180 / 2 // +/- 52.5 deg around mid-curl
  const mid = (70 * Math.PI) / 180
  const r = 0.28 // forearm length (m)
  const w0 = (2 * Math.PI) / periodSec

  const rows = []
  for (let i = 0; i < totalN; i++) {
    let phi = mid - amp
    let phiDot = 0
    let phiDDot = 0
    if (i >= preN && i < preN + setN) {
      const s = (i - preN) * DT
      // Raised cosine: starts and ends smoothly at bottom of curl (zero velocity at boundaries)
      phi = mid - amp * Math.cos(w0 * s)
      phiDot = amp * w0 * Math.sin(w0 * s)
      phiDDot = amp * w0 * w0 * Math.cos(w0 * s)
    }
    // Gravity in forearm body frame (x = wrist axis, y = along forearm, z = normal to forearm)
    const gx = 0
    const gy = G * Math.sin(phi)
    const gz = G * Math.cos(phi)
    // True linear acceleration of wrist: centripetal along forearm (-r * phiDot^2), tangential (+r * phiDDot)
    const ayLin = -r * phiDot * phiDot
    const azLin = r * phiDDot
    rows.push([
      gx + 0.08 * randn(rng),
      gy + ayLin + 0.08 * randn(rng),
      gz + azLin + 0.08 * randn(rng),
      phiDot + 0.015 * randn(rng),
      0.015 * randn(rng),
      0.015 * randn(rng),
    ])
  }
  return rows
}

async function runCounter(rows, profile = { minAcc: 0.4, minGyr: 0.1 }) {
  const counter = new RepCounter(model, profile)
  let maxGate = 0
  for (let i = 0; i + 50 <= rows.length; i += 50) {
    counter.push(rows.slice(i, i + 50))
    await counter.update()
    if (counter.gateSignal > maxGate) maxGate = counter.gateSignal
  }
  return {
    refInt: counter.referenceCount,
    refReal: Number(counter.realCount().toFixed(2)),
    screen: counter.finalCount(),
    shownLive: counter.count,
    maxGate: Number(maxGate.toFixed(3)),
  }
}

console.log(
  "=== PART A: Physics-Synthesized Single-Arm Curl (Exact 6-DOF Kinematics, Base Profile) ===",
)
console.log("Set               | True | Model (ref / real) | Screen | MaxGate")
console.log("------------------|------|--------------------|--------|--------")
for (const [label, reps, periodSec] of [
  ["Normal, 10 (2.0s)", 10, 2.0],
  ["Slow, 10   (5.0s)", 10, 5.0],
  ["Normal, 7  (2.0s)", 7, 2.0],
  ["Slow, 7    (5.0s)", 7, 5.0],
  ["Slow, 10   (3.5s)", 10, 3.5],
  ["Slow, 10   (4.0s)", 10, 4.0],
]) {
  const rows = synthCurl(reps, periodSec, 100 + reps * 10 + Math.round(periodSec))
  const r = await runCounter(rows, { minAcc: 0.4, minGyr: 0.1 })
  console.log(
    `${label.padEnd(17)} | ${String(reps).padStart(4)} | ${String(r.refInt).padStart(3)} (${r.refReal.toFixed(2).padStart(6)})      | ${String(r.screen).padStart(6)} | ${r.maxGate.toFixed(3)}`,
  )
}

console.log(
  "\n=== PART B: Real Human MM-Fit Sets (w00/w05, Held-Out) Sliced to 10 vs 7 Reps, Gravity-Preserved to ~5 s/rep ===",
)
const segDir = "data/segments"
const w00 = JSON.parse(fs.readFileSync(`${segDir}/w00.json`))

async function runRealExercise(exName, targetProfile) {
  const g = w00.find((s) => s.ex === exName && s.reps === 10)
  if (!g) return
  const raw = fs.readFileSync(`${segDir}/${g.file}`)
  const samples = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4)
  const setDurSec = (g.end - g.begin) / 100
  const basePeriod = setDurSec / g.reps
  const fSlow = 5.0 / basePeriod // exact factor to reach 5.0 s/rep

  console.log(
    `\nExercise: ${exName} (source: ${g.file}, natural pace ${basePeriod.toFixed(2)} s/rep, fSlow=${fSlow.toFixed(2)}x)`,
  )
  console.log("Set               | True | Model (ref / real) | Screen | MaxGate")
  console.log("------------------|------|--------------------|--------|--------")
  for (const [label, fracReps, f] of [
    ["Normal, 10", 10, 1.0],
    ["Slow, 10 (5.0s)", 10, fSlow],
    ["Normal, 7", 7, 1.0],
    ["Slow, 7  (5.0s)", 7, fSlow],
  ]) {
    // Cut set end proportionally for 7 reps, keep 3 s pre-rest and 2 s post-rest
    const cutEnd = g.begin + Math.round(((g.end - g.begin) * fracReps) / 10)
    const sliceEnd = Math.min(cutEnd + 200, samples.length / 6)
    let rows = []
    for (let i = g.start; i < sliceEnd; i++) {
      rows.push(Array.from(samples.subarray(i * 6, i * 6 + 6)))
    }
    if (f !== 1.0) rows = slow(rows, f)
    const r = await runCounter(rows, targetProfile)
    console.log(
      `${label.padEnd(17)} | ${String(fracReps).padStart(4)} | ${String(r.refInt).padStart(3)} (${r.refReal.toFixed(2).padStart(6)})      | ${String(r.screen).padStart(6)} | ${r.maxGate.toFixed(3)}`,
    )
  }
}

await runRealExercise("tricep_extensions", { minAcc: 1.02, minGyr: 0.29 })
await runRealExercise("lateral_shoulder_raises", { minAcc: 0.9, minGyr: 0.18 })
await runRealExercise("dumbbell_shoulder_press", { minAcc: 0.4, minGyr: 0.1 })
await runRealExercise("squats", { minAcc: 0.56, minGyr: 0.1 })
