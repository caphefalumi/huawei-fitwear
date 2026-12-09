/** Shows a workout saved with no connection in history, before the server has it. */
import type { InfiniteData, QueryClient } from "@tanstack/react-query"

import { persistQuery } from "@/lib/query/offline-cache"

import type { WorkoutPage } from "../api/workout-api"
import {
  workoutQueryKeys,
  type Exercise,
  type SessionWithSets,
  type WorkoutSet,
} from "../hooks/workout-hooks"

export type QueuedWorkout = {
  id: string
  sessionTitle: string
  workoutSplit: string
  startedAt: string
  completedAt: string
  avgHeartRateBpm?: number
  maxHeartRateBpm?: number
  sets: {
    exerciseId: string
    weightKg: number
    userConfirmedReps: number
    targetReps?: number
    isWarmup?: boolean
  }[]
}

export function addQueuedWorkout(client: QueryClient, userId: string, body: QueuedWorkout) {
  const catalog = client.getQueryData<Exercise[]>(workoutQueryKeys.catalog(userId)) ?? []
  const sets = body.sets.flatMap((set, index): WorkoutSet[] => {
    const exercise = catalog.find((entry) => entry.id === set.exerciseId)
    if (!exercise) return []
    return [
      {
        ...set,
        id: `${body.id}-${index}`,
        setIndex: index,
        targetReps: set.targetReps ?? set.userConfirmedReps,
        detectedReps: null,
        restDurationSeconds: null,
        avgHrBpm: null,
        exercise,
      },
    ]
  })
  const working = sets.filter((set) => !set.isWarmup)
  const muscles = new Map<string, number>()
  for (const { exercise } of working) {
    muscles.set(exercise.muscleGroup, (muscles.get(exercise.muscleGroup) ?? 0) + 1)
  }
  const session: SessionWithSets = {
    id: body.id,
    userId,
    sessionTitle: body.sessionTitle,
    workoutSplit: body.workoutSplit,
    startedAt: body.startedAt,
    completedAt: body.completedAt,
    avgHeartRateBpm: body.avgHeartRateBpm ?? null,
    maxHeartRateBpm: body.maxHeartRateBpm ?? null,
    totalSets: working.length,
    totalReps: working.reduce((sum, set) => sum + set.userConfirmedReps, 0),
    totalVolumeKg: working.reduce((sum, set) => sum + set.weightKg * set.userConfirmedReps, 0),
    muscleGroups: [...muscles].map(([muscleGroup, count]) => ({ muscleGroup, sets: count })),
    sets,
  }
  const detail = workoutQueryKeys.detail(userId, body.id)
  client.setQueryData(detail, session)
  persistQuery(client, detail)

  const history = workoutQueryKeys.history(userId)
  client.setQueryData<InfiniteData<WorkoutPage>>(history, (data) => {
    if (!data?.pages.length) return data
    const [first, ...rest] = data.pages
    if (first.sessions.some((entry) => entry.id === body.id)) return data
    const { sets: _sets, ...summary } = session
    return {
      ...data,
      pages: [{ count: first.count + 1, sessions: [summary, ...first.sessions] }, ...rest],
    }
  })
  persistQuery(client, history)
}
