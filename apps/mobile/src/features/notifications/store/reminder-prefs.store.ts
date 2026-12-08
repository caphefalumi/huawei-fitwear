import { File, Paths } from "expo-file-system"
import { Platform } from "react-native"
import { create } from "zustand"

import type { ReminderPrefs } from "../utils/reminder-plan"

/** Reminders belong to this device, as each phone asks for notification access on its own. */
const NAME = "fitwear-reminders-v1.json"

export type ReminderSettings = ReminderPrefs & {
  /** Whether the user has been offered reminders yet. */
  offered: boolean
}

const DEFAULTS: ReminderSettings = { meals: false, streak: false, offered: false }

function read(): ReminderSettings {
  try {
    const text =
      Platform.OS === "web"
        ? globalThis.localStorage?.getItem(NAME)
        : (() => {
            const file = new File(Paths.document, NAME)
            return file.exists ? file.textSync() : null
          })()
    const data: unknown = text ? JSON.parse(text) : null
    if (!data || typeof data !== "object") return DEFAULTS
    const saved = data as Record<string, unknown>
    return {
      meals: saved.meals === true,
      streak: saved.streak === true,
      offered: saved.offered === true,
    }
  } catch {
    return DEFAULTS
  }
}

function write(settings: ReminderSettings) {
  try {
    const text = JSON.stringify(settings)
    if (Platform.OS === "web") globalThis.localStorage?.setItem(NAME, text)
    else {
      const file = new File(Paths.document, NAME)
      file.create({ overwrite: true })
      file.writeSync(text)
    }
  } catch {
    // Failing to save only means the choice is asked again next launch.
  }
}

type State = ReminderSettings & {
  loaded: boolean
  load: () => void
  update: (change: Partial<ReminderSettings>) => void
}

export const useReminderPrefs = create<State>((set, get) => ({
  ...DEFAULTS,
  loaded: false,
  load: () => {
    if (!get().loaded) set({ ...read(), loaded: true })
  },
  update: (change) => {
    const { meals, streak, offered } = { ...get(), ...change }
    const next = { meals, streak, offered }
    set(next)
    write(next)
  },
}))
