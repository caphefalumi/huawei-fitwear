import { deleteMealFromDeviceHealth, writeMealToDeviceHealth } from "../api/device-health"
import {
  mealFingerprint,
  MEAL_SYNC_WINDOW_MS,
  planMealSync,
  syncMealsToDeviceHealth,
  type SyncableMeal,
} from "../api/meal-sync"

jest.mock("../api/device-health", () => ({
  writeMealToDeviceHealth: jest.fn(),
  deleteMealFromDeviceHealth: jest.fn(),
}))

const NOW = Date.parse("2026-12-09T12:00:00.000Z")
const hoursAgo = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString()
const meal = (id: string, loggedAt = hoursAgo(1), kcal = 500): SyncableMeal => ({
  id,
  name: "Meal",
  mealType: "lunch",
  loggedAt,
  kcal,
  proteinG: 30,
  carbsG: 50,
  fatG: 15,
})

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(writeMealToDeviceHealth).mockResolvedValue()
  jest.mocked(deleteMealFromDeviceHealth).mockResolvedValue()
})

describe("planning", () => {
  test("writes new meals, and only those from the last 7 days", () => {
    const old = meal("old", new Date(NOW - MEAL_SYNC_WINDOW_MS - 1000).toISOString())
    const plan = planMealSync([meal("a"), meal("b", hoursAgo(24 * 6)), old], {}, NOW)
    expect(plan.write.map((entry) => entry.id)).toEqual(["a", "b"])
    expect(plan.remove).toEqual([])
  })

  test("leaves a meal that has not changed alone, and writes one that has", () => {
    const synced = { a: mealFingerprint(meal("a")), b: mealFingerprint(meal("b")) }
    const plan = planMealSync([meal("a"), meal("b", hoursAgo(1), 650)], synced, NOW)
    expect(plan.write.map((entry) => entry.id)).toEqual(["b"])
    expect(plan.keep).toEqual({ a: synced.a, b: synced.b })
  })

  test("takes out a meal that is no longer there, however old", () => {
    const plan = planMealSync([meal("a")], { a: mealFingerprint(meal("a")), gone: "x" }, NOW)
    expect(plan.remove).toEqual(["gone"])
    expect(plan.keep).toEqual({ a: mealFingerprint(meal("a")) })
  })

  test("forgets a meal that has aged out of the window without deleting it", () => {
    const old = meal("old", new Date(NOW - MEAL_SYNC_WINDOW_MS - 1000).toISOString())
    const plan = planMealSync([old], { old: mealFingerprint(old) }, NOW)
    expect(plan.remove).toEqual([])
    expect(plan.write).toEqual([])
    expect(plan.keep).toEqual({})
  })

  test("a change of time, type or macros changes the fingerprint; a change of name does not", () => {
    const base = mealFingerprint(meal("a"))
    expect(mealFingerprint({ ...meal("a"), loggedAt: hoursAgo(2) })).not.toBe(base)
    expect(mealFingerprint({ ...meal("a"), mealType: "dinner" })).not.toBe(base)
    expect(mealFingerprint({ ...meal("a"), carbsG: 51 })).not.toBe(base)
    expect(mealFingerprint({ ...meal("a"), name: "Other" })).toBe(base)
  })
})

describe("syncing", () => {
  test("writes and deletes, and records what went through", async () => {
    const result = await syncMealsToDeviceHealth(
      "user-1",
      [meal("a"), meal("b")],
      { gone: "x", b: mealFingerprint(meal("b")) },
      NOW,
    )
    expect(writeMealToDeviceHealth).toHaveBeenCalledTimes(1)
    expect(writeMealToDeviceHealth).toHaveBeenCalledWith(
      expect.objectContaining({ id: "a", userId: "user-1" }),
    )
    expect(deleteMealFromDeviceHealth).toHaveBeenCalledWith("user-1", "gone")
    expect(result.error).toBeNull()
    expect(result.synced).toEqual({
      a: mealFingerprint(meal("a")),
      b: mealFingerprint(meal("b")),
    })
  })

  test("a failed write is tried again next time and does not stop the others", async () => {
    jest.mocked(writeMealToDeviceHealth).mockRejectedValueOnce(new Error("No access"))
    const result = await syncMealsToDeviceHealth("user-1", [meal("a"), meal("b")], {}, NOW)
    expect(result.error?.message).toBe("No access")
    expect(result.synced).toEqual({ b: mealFingerprint(meal("b")) })
    // Next time only the one that failed is written.
    jest.mocked(writeMealToDeviceHealth).mockClear()
    const again = await syncMealsToDeviceHealth(
      "user-1",
      [meal("a"), meal("b")],
      result.synced,
      NOW,
    )
    expect(writeMealToDeviceHealth).toHaveBeenCalledTimes(1)
    expect(again.error).toBeNull()
  })

  test("a failed edit keeps the old record, so the edit is still seen as a change", async () => {
    jest.mocked(writeMealToDeviceHealth).mockRejectedValueOnce(new Error("No access"))
    const before = { a: mealFingerprint(meal("a")) }
    const result = await syncMealsToDeviceHealth(
      "user-1",
      [meal("a", hoursAgo(1), 900)],
      before,
      NOW,
    )
    expect(result.synced).toEqual(before)
  })

  test("a failed delete stays on the list to be tried again", async () => {
    jest.mocked(deleteMealFromDeviceHealth).mockRejectedValueOnce(new Error("Offline"))
    const result = await syncMealsToDeviceHealth("user-1", [], { gone: "x" }, NOW)
    expect(result.synced).toEqual({ gone: "x" })
    expect(result.error?.message).toBe("Offline")
  })
})
