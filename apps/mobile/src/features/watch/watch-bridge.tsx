import { isCancelledError, useQueryClient } from "@tanstack/react-query"
import * as Device from "expo-device"
import { router } from "expo-router"
import { useEffect, useRef, useState } from "react"
import { AppState, Platform } from "react-native"

import { useAuth } from "@/features/auth"
import { heartRateLimit, useHealthPrefs } from "@/features/health"
import {
  fetchMealSummary,
  mealsQueryKeys,
  useMeals,
  saveMeal,
  type NewMeal,
} from "@/features/meals"
import { useRoutines } from "@/features/workout"
import { captureException } from "@/lib/analytics/posthog"

import { useBackgroundLink } from "./background"
import { createWatchNutrition } from "./nutrition"
import { phoneId, usePairing } from "./pairing.store"
import { showPendingMeal } from "./pending-meal"
import { resetWatchSession, useWatchStore } from "./store"
import { WatchLink } from "./watch-link"

/** How long today's totals from the shared query count as current for the watch. */
const SUMMARY_FRESH_MS = 30_000

// iOS only tells apps "iPhone" for the user's device name, so the model says more there.
const phoneName = () =>
  (Platform.OS === "ios" ? Device.modelName : (Device.deviceName ?? Device.modelName)) ?? undefined

/**
 * Mounted once for a signed-in user: connects to the watch while the app is in the
 * foreground (and keeps the connection in the background where the platform lets it),
 * and opens the workout screen when the watch starts one.
 */
export function WatchBridge() {
  const { enabled, load } = usePairing()
  const [foreground, setForeground] = useState(AppState.currentState !== "background")
  const link = useRef<WatchLink | null>(null)
  const [ready, setReady] = useState(false)
  const today = useRoutines().today
  const { user } = useAuth()
  const owner = user?.id
  const birthDate = user?.birthDate
  const alerts = useHealthPrefs((state) => state.heartRateAlerts)
  const ownLimit = useHealthPrefs((state) => state.heartRateLimit)
  const queryClient = useQueryClient()
  const { history, summary } = useMeals()
  const meals = useRef(history)
  meals.current = history

  useEffect(() => {
    void load()
    const subscription = AppState.addEventListener("change", (state) =>
      setForeground(state !== "background"),
    )
    return () => {
      subscription?.remove()
      link.current?.destroy()
      link.current = null
      resetWatchSession()
    }
  }, [load])

  useEffect(() => {
    if (!enabled || Platform.OS === "web" || link.current) return
    let cancelled = false
    void phoneId().then(
      (id) => {
        if (cancelled) return
        link.current = new WatchLink(
          id,
          owner
            ? createWatchNutrition({
                owner,
                history: () => meals.current,
                summary: async (date) => {
                  const query = {
                    queryKey: mealsQueryKeys.summary(owner, date),
                    queryFn: ({ signal }: { signal: AbortSignal }) =>
                      fetchMealSummary(date, signal),
                    // Fresh enough for a reconnect; a meal change invalidates it at once.
                    staleTime: SUMMARY_FRESH_MS,
                  }
                  // Joins the refetch a meal change started rather than fetching a second time.
                  try {
                    return await queryClient.fetchQuery(query)
                  } catch (error) {
                    // A newer refetch replaced the one this joined.
                    if (isCancelledError(error)) return queryClient.fetchQuery(query)
                    throw error
                  }
                },
                // Offline the meal is kept on the phone and uploaded later.
                write: async (body) => (await saveMeal(queryClient, owner, body as NewMeal)).meal,
                onPending: (meal, source) => showPendingMeal(queryClient, owner, meal, source),
                onSaved: () =>
                  void queryClient.invalidateQueries({ queryKey: mealsQueryKeys.all(owner) }),
              })
            : undefined,
          phoneName(),
        )
        setReady(true)
      },
      () => captureException(new Error("Could not prepare the watch connection.")),
    )
    return () => {
      cancelled = true
    }
  }, [enabled, owner, queryClient])

  // The watch warns at this heart rate; it goes with the plan, so a change reaches it there.
  useEffect(() => {
    useWatchStore.setState({ hrLimit: alerts ? heartRateLimit(birthDate, ownLimit) : 0 })
  }, [alerts, birthDate, ownLimit])

  const inBackground = useBackgroundLink(enabled, foreground, () => link.current?.tick())
  useEffect(() => {
    if (enabled && (foreground || inBackground)) link.current?.start()
    else link.current?.stop()
  }, [enabled, foreground, inBackground, ready])

  // A workout keeps the fast link: the phone is usually in a pocket while every set syncs.
  const training = useWatchStore((state) => state.session?.status === "active")
  useEffect(() => {
    link.current?.setForeground(foreground || training)
  }, [foreground, training, ready])

  // The watch gets new totals and favorites whenever the meals here change.
  useEffect(() => {
    void link.current?.sendDay()
  }, [history, summary])

  // Offer today's routine to the watch while no workout is running.
  const routineKey = JSON.stringify(today)
  const latest = useRef(today)
  latest.current = today
  const session = useWatchStore((state) => state.session)
  const idle = !session || session.status === "closed"
  useEffect(() => {
    if (idle) useWatchStore.setState({ routine: latest.current })
  }, [routineKey, idle])

  const opened = useRef("")

  // A workout the watch brings back after a lost link is shown again, to be saved or carried on.
  // Declared first, so the effect below does not open the screen a second time.
  const recovered = useWatchStore((state) => state.recovered)
  useEffect(() => {
    const { sessionOpen, routine, session: shared } = useWatchStore.getState()
    if (!recovered || shared?.id !== recovered) return
    opened.current = recovered
    if (!sessionOpen && routine?.name === shared.plan) router.push("/session?watch=1")
  }, [recovered])

  // A workout started or finished on the watch brings up the workout screen here.
  const remoteSeq = useWatchStore((state) => state.remoteSeq)
  useEffect(() => {
    const { session: shared, sessionOpen, routine } = useWatchStore.getState()
    if (!remoteSeq || !shared) return
    // Left or saved here: the watch's copy of it must not bring the screen back. If the wearer
    // continues it on the watch, it is "active" again and opens the screen once more.
    if (shared.status === "closed" || shared.status === "left") {
      if (shared.id === opened.current) opened.current = ""
      return
    }
    if (shared.id === opened.current) return
    opened.current = shared.id
    if (!sessionOpen && routine?.name === shared.plan) router.push("/session?watch=1")
  }, [remoteSeq])

  return null
}
