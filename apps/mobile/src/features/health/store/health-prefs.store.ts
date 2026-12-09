import { create } from "zustand"

import { keepForAccount } from "@/lib/storage/account-file"

export type HealthPrefs = {
  /** Write each finished workout, with the watch's heart rate, to Apple Health or Health Connect. */
  syncWorkouts: boolean
  /** Warn on the watch and here when the heart rate stays above the limit during a workout. */
  heartRateAlerts: boolean
  /** The wearer's own limit in bpm; null works it out from their age. */
  heartRateLimit: number | null
}

const KEYS = ["syncWorkouts", "heartRateAlerts", "heartRateLimit"] as const

type State = HealthPrefs & { update: (change: Partial<HealthPrefs>) => void }

export const useHealthPrefs = create<State>((set) => ({
  syncWorkouts: false,
  // A safety warning is on until the wearer turns it off, as on Samsung Health and Garmin.
  heartRateAlerts: true,
  heartRateLimit: null,
  update: (change) => set(change),
}))

/** Each account keeps its own choices. Returns the function that stops saving, for sign-out. */
export function keepHealthPrefs(owner: string) {
  return keepForAccount(useHealthPrefs, owner, "health", KEYS, (saved) => ({
    syncWorkouts: saved.syncWorkouts === true,
    heartRateAlerts: saved.heartRateAlerts !== false,
    heartRateLimit:
      typeof saved.heartRateLimit === "number" && Number.isInteger(saved.heartRateLimit)
        ? saved.heartRateLimit
        : null,
  }))
}
