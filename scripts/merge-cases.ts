/**
 * How often is the merged rep count right after a lost link? Tries every case of one situation:
 * the link is down for a set of 10 reps, the wearer types the true count on the phone after rep
 * 1, 2, ... or 10 and goes on, and the watch misses none, one or two of the reps. Then both merge.
 *
 * usage: bun scripts/merge-cases.ts
 */
import { mergeSessions, SOURCE } from "../apps/mobile/src/features/watch/protocol"

const REPS = 10
const SECONDS_A_REP = 3

const session = (reps: number, source: number, at: number) => ({
  id: "one",
  rev: 2,
  plan: "Push",
  status: "active" as const,
  at: 1000,
  end: 0,
  pos: 1,
  rest: 0,
  log: [[0, 0, reps, source, at]] as [number, number, number, number, number][],
  skip: [],
})

/** Every way to miss `count` of the reps from `first` on. */
function* missedReps(count: number, first = 1): Generator<number[]> {
  if (count === 0) {
    yield []
    return
  }
  for (let rep = first; rep <= REPS; rep++) {
    for (const rest of missedReps(count - 1, rep + 1)) yield [rep, ...rest]
  }
}

const rows = []
let disagreements = 0
for (const misses of [0, 1, 2]) {
  const row = {
    "watch missed": misses,
    cases: 0,
    app: 0,
    "latest entry": 0,
    "edit covers reps before it": 0,
  }
  for (const missed of missedReps(misses)) {
    for (let typedAfter = 1; typedAfter <= REPS; typedAfter++) {
      const counted = REPS - misses
      const phone = session(typedAfter, SOURCE.HAND, typedAfter * SECONDS_A_REP)
      const watch = session(counted, SOURCE.WRIST, REPS * SECONDS_A_REP)
      const onPhone = mergeSessions(phone, watch).session.log[0][2]
      const onWatch = mergeSessions(watch, phone).session.log[0][2]
      if (onPhone !== onWatch) disagreements++
      const seenAfter = REPS - typedAfter - missed.filter((rep) => rep > typedAfter).length
      row.cases++
      row.app += Number(onPhone === REPS)
      // The watch finishes the set last, so its count is the latest entry.
      row["latest entry"] += Number(counted === REPS)
      row["edit covers reps before it"] += Number(typedAfter + seenAfter === REPS)
    }
  }
  rows.push(row)
}
console.log("Cases in which the merged count is the 10 reps that were done")
console.table(rows)
console.log(`The two devices ended on different counts in ${disagreements} cases.`)
