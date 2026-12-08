import { create } from "zustand"

import { keepForAccount } from "@/lib/storage/account-file"

import type { ReminderPrefs } from "../utils/reminder-plan"

export type ReminderSettings = ReminderPrefs & {
  /** Whether the user has been offered reminders yet. */
  offered: boolean
}

const KEYS = ["meals", "streak", "offered"] as const

type State = ReminderSettings & {
  /** False until the signed-in account's choices are read, so nothing plans with defaults. */
  loaded: boolean
  update: (change: Partial<ReminderSettings>) => void
}

export const useReminderPrefs = create<State>((set) => ({
  meals: false,
  streak: false,
  offered: false,
  loaded: false,
  update: (change) => set(change),
}))

/**
 * Each account keeps its own choices, so whoever signs in next on the phone starts with
 * reminders off. Returns the function that stops saving, for sign-out.
 */
export function keepReminderPrefs(owner: string) {
  const stop = keepForAccount(useReminderPrefs, owner, "reminders", KEYS, (saved) => ({
    meals: saved.meals === true,
    streak: saved.streak === true,
    offered: saved.offered === true,
  }))
  useReminderPrefs.setState({ loaded: true })
  return () => {
    stop()
    useReminderPrefs.setState({ loaded: false })
  }
}
