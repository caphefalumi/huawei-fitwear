// Replays the shipped counting rules (RepCounter.ets) on outputs saved by model_outputs.py. It
// takes seconds, so a rule can be changed in RepCounter.ets and tried again at once.
//
// usage: bun replay_rules.mjs <out_prefix...> [--exercises] [--gate <scale>]
// e.g.   bun replay_rules.mjs data/tune --exercises
// --gate 0 replays a watch whose set gate never opens, 0.85 one that scores it lower. The counts'
// own periodicity and rate stay as they were.
//
// For each pace it prints what Done set records 2 s after the labelled end (and the model's own
// count at that moment): the share of sets off by more than one rep, the share counted exactly and
// the mean error. Curls are listed apart, because MM-Fit's alternate arms.
import fs from "fs"
import { parseArgs } from "util"

import { loadCounter } from "./counter.mjs"

const { values: options, positionals: prefixes } = parseArgs({
  allowPositionals: true,
  options: { exercises: { type: "boolean" }, gate: { type: "string", default: "1" } },
})
const RepCounter = await loadCounter()
const TOKENS = 128
const GATE_TOKENS = 20
const gateScale = Number(options.gate)

/** A counter whose gate sees a scaled signal, while its counts see the model's own. */
class ScaledGateCounter extends RepCounter {
  show(endToken, periodicity) {
    const scaled = periodicity.slice()
    for (let k = TOKENS - GATE_TOKENS; k < TOKENS; k++) scaled[k] *= gateScale
    super.show(endToken, scaled)
  }
}

async function replay(entry, values) {
  const samples = values.subarray(0, entry.n * 6)
  const outputs = values.subarray(entry.n * 6)
  const perStep = Math.round(entry.n / entry.k)
  let step = 0
  const model = {
    run: async () => {
      const at = step * TOKENS * 2
      return {
        periodicity: outputs.subarray(at, at + TOKENS),
        rate: outputs.subarray(at + TOKENS, at + TOKENS * 2),
      }
    },
  }
  const counter = new ScaledGateCounter(model, { minAcc: entry.p[0], minGyr: entry.p[1] })
  const doneAt = entry.kind === "set" ? entry.end + 200 : Infinity
  for (step = 0; step < entry.k; step++) {
    const rows = []
    for (let t = step * perStep; t < (step + 1) * perStep; t++) {
      const row = Array.from(samples.subarray(t * 6, t * 6 + 6))
      // The counter averages 5 raw rows into each sample.
      for (let i = 0; i < 5; i++) rows.push(row)
    }
    counter.push(rows)
    await counter.update()
    if ((step + 1) * perStep * 5 >= doneAt) break
  }
  return { ...entry, done: counter.finalCount(), model: counter.referenceCount }
}

const results = []
for (const prefix of prefixes) {
  const file = fs.openSync(`${prefix}.bin`)
  for (const entry of JSON.parse(fs.readFileSync(`${prefix}.json`))) {
    const values = new Float32Array(entry.n * 6 + entry.k * TOKENS * 2)
    fs.readSync(file, new Uint8Array(values.buffer), 0, values.byteLength, entry.at * 4)
    results.push(await replay(entry, values))
  }
}

const share = (list, test) => `${((100 * list.filter(test).length) / list.length).toFixed(1)}%`
function summary(list, key) {
  const errors = list.map((r) => Math.abs(r[key] - r.reps))
  const mean = errors.reduce((a, b) => a + b, 0) / errors.length
  return [share(errors, (e) => e > 1), share(errors, (e) => e === 0), mean.toFixed(2)]
}
function table(sets) {
  const rows = []
  for (const pace of [...new Set(sets.map((r) => r.pace))]) {
    const list = sets.filter((r) => r.pace === pace)
    const [off, exact, error] = summary(list, "done")
    const [modelOff, modelExact, modelError] = summary(list, "model")
    rows.push({
      "s a rep": pace ?? "own",
      sets: list.length,
      "off by >1": off,
      exact,
      error,
      "model off by >1": modelOff,
      "model exact": modelExact,
      "model error": modelError,
    })
  }
  console.table(rows)
}

const sets = results.filter((r) => r.kind === "set")
const rests = results.filter((r) => r.kind === "rest")
const isCurl = (r) => r.ex === "bicep_curls"
if (sets.length > 0) {
  console.log("Sets without curls")
  table(sets.filter((r) => !isCurl(r)))
  console.log("Curls")
  table(sets.filter(isCurl))
}
if (options.exercises) {
  for (const ex of [...new Set(sets.map((r) => r.ex))].sort()) {
    console.log(ex)
    table(sets.filter((r) => r.ex === ex))
  }
}
if (rests.length > 0) {
  const minutes = rests.reduce((sum, r) => sum + r.n / 20 / 60, 0)
  const reps = rests.reduce((sum, r) => sum + r.done, 0)
  console.log(
    `Rests with a false rep: ${share(rests, (r) => r.done > 0)} of ${rests.length}, ` +
      `${(reps / minutes).toFixed(2)} false reps a minute`,
  )
}
