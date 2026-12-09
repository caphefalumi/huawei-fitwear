import { resetWatchSession, useWatchStore } from "../store"

const AT = 1764320000000
const hr = (bpm: number[], at: number[], high = false, id = "one") => ({
  id,
  bpm,
  at,
  high,
  limit: 180,
})

describe("heart rate from the watch", () => {
  beforeEach(() => resetWatchSession())

  test("keeps readings in order and drops ones it already has", () => {
    const { receiveHeartRate } = useWatchStore.getState()
    receiveHeartRate(hr([120, 125], [AT, AT + 1000]))
    // Sent again after a lost ack, with one new reading.
    receiveHeartRate(hr([125, 130], [AT + 1000, AT + 2000]))
    const state = useWatchStore.getState().heartRate
    expect(state?.samples).toEqual([
      [AT, 120],
      [AT + 1000, 125],
      [AT + 2000, 130],
    ])
    expect(state?.bpm).toBe(130)
    expect(state?.high).toBe(false)
  })

  test("takes the warning as the watch sends it, even with no new reading", () => {
    const { receiveHeartRate } = useWatchStore.getState()
    receiveHeartRate(hr([185], [AT]))
    receiveHeartRate(hr([], [], true))
    const state = useWatchStore.getState().heartRate
    expect(state?.high).toBe(true)
    expect(state?.bpm).toBe(185)
    expect(state?.limit).toBe(180)
  })

  test("a new workout starts its readings again", () => {
    const { receiveHeartRate } = useWatchStore.getState()
    receiveHeartRate(hr([120], [AT]))
    receiveHeartRate(hr([90], [AT + 5000], false, "two"))
    expect(useWatchStore.getState().heartRate?.samples).toEqual([[AT + 5000, 90]])
    resetWatchSession()
    expect(useWatchStore.getState().heartRate).toBeNull()
  })
})
