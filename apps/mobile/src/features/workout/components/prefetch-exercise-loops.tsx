import { onlineManager } from "@tanstack/react-query"
import { useEffect } from "react"
import { Platform } from "react-native"

import { useRoutines } from "../store/plan-preferences.store"
import { loadExerciseLoop } from "../utils/exercise-loop-cache"
import { exerciseLoops } from "../utils/exercise-loops"

/**
 * Downloads the animations for today's routine ahead of time, so the exercise guide has them
 * with no signal. Failed ones are tried again once back online.
 */
export function PrefetchExerciseLoops() {
  const keys = useRoutines()
    .today.exercises.map((exercise) => exercise.key)
    .join()

  useEffect(() => {
    // The web has no file cache to fill.
    if (Platform.OS === "web") return
    const download = () => {
      for (const key of keys.split(",")) {
        const media = exerciseLoops[key]
        // The exercise guide shows the failure and offers a retry.
        if (media) void loadExerciseLoop(media[0]).catch(() => undefined)
      }
    }
    download()
    return onlineManager.subscribe((online) => {
      if (online) download()
    })
  }, [keys])

  return null
}
