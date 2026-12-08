import { Asset } from "expo-asset"
import { File } from "expo-file-system"
import { useEffect } from "react"
import { Platform } from "react-native"

import { captureException } from "@/lib/analytics/posthog"

import { useStreak } from "../hooks/use-streak"
import { MOOD_TEXT, type PetMood } from "../utils/streak"
import StreakWidget from "./streak-widget"

const PET_PNG: Record<PetMood, number> = {
  ready: require("@/assets/images/pet-png/ready.png"),
  happy: require("@/assets/images/pet-png/happy.png"),
  veryHappy: require("@/assets/images/pet-png/very-happy.png"),
  waiting: require("@/assets/images/pet-png/waiting.png"),
  annoyed: require("@/assets/images/pet-png/annoyed.png"),
  fuming: require("@/assets/images/pet-png/fuming.png"),
  lonely: require("@/assets/images/pet-png/lonely.png"),
  crying: require("@/assets/images/pet-png/crying.png"),
}

/**
 * The widget cannot read the app's files, so the pet picture is copied into the folder the app
 * shares with it. Returns its file:// URL, or null when there is no shared folder.
 */
async function sharedPetImage(mood: PetMood): Promise<string | null> {
  const { widgetsDirectory } = require("expo-widgets") as typeof import("expo-widgets")
  if (!widgetsDirectory) return null
  const target = new File(widgetsDirectory, `pet-${mood}.png`)
  if (!target.exists) {
    const asset = await Asset.fromModule(PET_PNG[mood]).downloadAsync()
    if (!asset.localUri) return null
    new File(asset.localUri).copy(target)
  }
  return target.uri
}

let last = ""
/** Bumped by every write and by sign-out, so a slow image copy never lands after a newer state. */
let generation = 0

/** Keeps the home-screen widget in step with the streak. Renders nothing. */
export function StreakWidgetSync() {
  const streak = useStreak()
  const { count, mood, loading, unavailable } = streak
  useEffect(() => {
    if (loading || unavailable || Platform.OS === "web") return
    // Widgets are only refreshed while the app runs, so nothing here may expire at midnight.
    const line = MOOD_TEXT[mood].line
    const key = `${count}|${mood}|${line}`
    if (key === last) return
    last = key
    const mine = ++generation
    void sharedPetImage(mood)
      .catch((error) => {
        captureException(error)
        return null
      })
      .then((image) => {
        if (mine !== generation) return
        try {
          StreakWidget.updateSnapshot({ count, mood: MOOD_TEXT[mood].title, line, image })
        } catch (error) {
          captureException(error)
        }
      })
  }, [count, mood, loading, unavailable])
  return null
}

/** After sign-out the widget no longer shows the account's streak. */
export function clearStreakWidget() {
  last = ""
  generation += 1
  if (Platform.OS === "web") return
  try {
    StreakWidget.updateSnapshot({
      count: 0,
      mood: "Ready",
      line: "Sign in to see your streak.",
      image: null,
    })
  } catch (error) {
    captureException(error)
  }
}
