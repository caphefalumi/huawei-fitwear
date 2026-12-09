import {
  onlineManager,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query"
import * as Crypto from "expo-crypto"
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { AppState } from "react-native"

import { hideToast, showToast, TOAST_DURATION_MS } from "@/components/feedback/toast"
import { useAuth } from "@/features/auth"
import { apiErrorMessage } from "@/lib/api/client"
import { isUnreachable, QUEUED_MESSAGE, sendOrQueue } from "@/lib/offline/outbox"
import { persistQuery } from "@/lib/query/offline-cache"
import { refetchAllThrowing } from "@/lib/query/retry"
import { removeCachedMealPhoto } from "@/lib/storage/meal-photo-cache"

import {
  fetchMeals,
  fetchMealSummary,
  searchFoods,
  uploadMealPhoto,
  writeMeal,
  type ApiMeal,
  type ApiMealItem,
  type MealPhotoKind,
} from "../api/meals-api"
import { useMealClientStore } from "../store/meal-client.store"

export type { ApiMealItem } from "../api/meals-api"

export type Macros = { protein: number; carbs: number; fat: number }
export type MealGlyph = "wheat" | "drumstick" | "carrot" | "droplet"
export type MealItem = {
  id: string
  name: string
  detail: string
  kcal: number
  macros: Macros
  glyph: MealGlyph
  aiConfidence?: number
  image?: string
}
const EMPTY_MEAL_ITEMS: MealItem[] = []
export type FoodEntry = {
  id: string
  name: string
  serving: string
  per100: Macros & { kcal: number }
  glyph: MealGlyph
  unit: "g" | "ml"
  servingSize?: number
  /** A photo of the food, with its author and licence. */
  image?: string
  imageCredit?: string
}
export type MealEstimate = Macros & { kcal: number }
export type MealType = "breakfast" | "lunch" | "dinner" | "snack"
export type MealImage = { photoId?: string; source?: "detector" | "gemma"; title?: string }
export type MealLog = {
  id: string
  name: string
  date: string
  time: string
  targetDate: string
  loggedAt: string
  mealType: MealType
  title?: string | null
  imageUrl: string | null
  /** The photo of what was left after eating, once leftovers are logged. */
  leftoversImageUrl?: string | null
  photoUnavailableOffline?: boolean
  items: MealItem[]
  kcal: number
  macros: Macros
}
export type ProfileField =
  | "gender"
  | "birthDate"
  | "heightCm"
  | "currentWeightKg"
  | "activityLevel"
  | "fitnessGoal"
/** `targets` and `remaining` are null until the profile has everything a target needs. */
export type NutritionSummary = {
  targetDate: string
  profileComplete: boolean
  missingFields: ProfileField[]
  /** The target weight was reached, so targets are for maintaining weight. */
  targetReached: boolean
  targets: {
    calorieTargetKcal: number
    proteinTargetG: number
    carbsTargetG: number
    fatTargetG: number
  } | null
  consumed: { caloriesKcal: number; proteinG: number; carbsG: number; fatG: number }
  remaining: { caloriesKcal: number; proteinG: number; carbsG: number; fatG: number } | null
  mealCount: number
}
const round1 = (value: number) => Math.round(value * 10) / 10
export const localDate = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
export const mealTypeLabel = (type: MealType) => type.charAt(0).toUpperCase() + type.slice(1)
export const sumItems = (items: MealItem[]): MealEstimate =>
  items.reduce(
    (sum, item) => ({
      kcal: round1(sum.kcal + item.kcal),
      protein: round1(sum.protein + item.macros.protein),
      carbs: round1(sum.carbs + item.macros.carbs),
      fat: round1(sum.fat + item.macros.fat),
    }),
    { kcal: 0, protein: 0, carbs: 0, fat: 0 },
  )
export function estimatePortion(food: FoodEntry, amount: number): MealEstimate {
  const factor = amount / 100
  return {
    kcal: Math.round(food.per100.kcal * factor),
    protein: round1(food.per100.protein * factor),
    carbs: round1(food.per100.carbs * factor),
    fat: round1(food.per100.fat * factor),
  }
}
/** Where a meal photo is cached: the served photo under the meal's ID, the leftovers beside it. */
export const photoCacheId = (mealId: string, kind: MealPhotoKind = "served") =>
  kind === "served" ? mealId : `${mealId}/leftovers`
export function splitDetail(detail: string): { amount: number; unit: string; note: string } {
  const match = /(\d+(?:\.\d+)?)\s*(g|ml)\b/i.exec(detail)
  if (!match) return { amount: 0, unit: "g", note: detail }
  return {
    amount: Number(match[1]),
    unit: match[2].toLowerCase(),
    note: detail.replace(match[0], "").replace(/^\s*·\s*/, ""),
  }
}
export function rescaleItem(item: MealItem, amount: number): MealItem {
  const { amount: previous, unit, note } = splitDetail(item.detail)
  if (previous <= 0) return item
  const factor = amount / previous
  return {
    ...item,
    detail: `${amount}${unit}${note ? ` · ${note}` : ""}`,
    kcal: Math.round(item.kcal * factor),
    macros: {
      protein: round1(item.macros.protein * factor),
      carbs: round1(item.macros.carbs * factor),
      fat: round1(item.macros.fat * factor),
    },
  }
}
export function fromApiItem(item: ApiMealItem, index = 0): MealItem {
  return {
    id: item.id ?? `analysis-${index}`,
    name: item.foodName,
    detail: `${item.correctedWeightG ?? item.estimatedWeightG}${item.servingUnit ?? "g"}`,
    kcal: item.caloriesKcal,
    macros: { protein: item.proteinG, carbs: item.carbsG, fat: item.fatG },
    glyph: "wheat",
    aiConfidence: item.aiConfidence ?? undefined,
  }
}
const formatLoggedAt = (loggedAt: string) => {
  const date = new Date(loggedAt)
  return {
    date: date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }),
    time: date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }),
  }
}
export function fromApiMeal(meal: ApiMeal): MealLog {
  const items = meal.items.map(fromApiItem)
  const { kcal, ...macros } = sumItems(items)
  return {
    ...meal,
    name: mealTypeLabel(meal.mealType),
    ...formatLoggedAt(meal.loggedAt),
    items,
    kcal,
    macros,
  }
}
export const toApiItem = (item: MealItem) => ({
  foodName: item.name,
  estimatedWeightG: splitDetail(item.detail).amount,
  servingUnit: splitDetail(item.detail).unit,
  caloriesKcal: item.kcal,
  proteinG: item.macros.protein,
  carbsG: item.macros.carbs,
  fatG: item.macros.fat,
  ...(item.aiConfidence !== undefined ? { aiConfidence: item.aiConfidence } : {}),
})
const validateItem = (item: MealItem) => {
  if (
    !item.name.trim() ||
    splitDetail(item.detail).amount <= 0 ||
    [item.kcal, ...Object.values(item.macros)].some((value) => !Number.isFinite(value) || value < 0)
  )
    throw new Error("Enter a name, positive portion and non-negative nutrition values.")
}

type MealsContextValue = {
  mealName: string
  mealType: MealType
  setMealType: (type: MealType) => void
  items: MealItem[]
  totals: MealEstimate
  historyState: "ready" | "loading" | "offline" | "error"
  draftImage: string | null
  analysisSource?: MealImage["source"]
  analysisTitle?: string
  setAnalysis: (items: ApiMealItem[], imageUri: string, image: MealImage) => void
  setDraftPhoto: (imageUri: string, image: MealImage) => void
  loggedKcal: number
  loggedMacros: Macros
  loggedMealName: string | null
  history: MealLog[]
  summary: NutritionSummary | null
  loading: boolean
  refreshing: boolean
  busy: boolean
  error: string | null
  actionError: string | null
  retryAction: () => Promise<void>
  refresh: () => Promise<void>
  addItem: (item: MealItem, mealId?: string) => Promise<void>
  updateItem: (id: string, item: MealItem, mealId?: string) => Promise<void>
  removeItem: (id: string, mealId?: string) => Promise<void>
  deleteMeal: () => void
  /** Replaces the draft with a copy of a logged meal, to log it again. */
  startFromMeal: (meal: MealLog) => void
  logMeal: () => Promise<MealLog>
  deleteLog: (id: string) => Promise<void>
  /** Hides the meal at once and deletes it after the Undo window closes. */
  deleteLogWithUndo: (id: string) => void
  updateMealType: (id: string, type: MealType) => Promise<void>
  updateMealPhoto: (id: string, imageUri: string) => Promise<void>
  /** Takes what was left off a logged meal: `eaten` is the share of each item eaten, 0 to 1. */
  applyLeftovers: (
    id: string,
    photoId: string,
    items: { id: string; eaten: number }[],
  ) => Promise<void>
  updateMealTime: (id: string, loggedAt: Date) => Promise<void>
}
type WriteMutationInput = {
  path: string
  method: string
  body?: unknown
  onSuccess?: () => void
}
const MealsContext = createContext<MealsContextValue | null>(null)
export const mealsQueryKeys = {
  all: (userId: string) => ["meals", userId] as const,
  history: (userId: string) => [...mealsQueryKeys.all(userId), "history"] as const,
  summary: (userId: string, date: string) =>
    [...mealsQueryKeys.all(userId), "summary", date] as const,
  foodSearch: (userId: string, query: string) =>
    [...mealsQueryKeys.all(userId), "food-search", query] as const,
  detail: (userId: string, mealId: string) =>
    [...mealsQueryKeys.all(userId), "detail", mealId] as const,
  /** Each photo of a meal, as `photoCacheId` names it. */
  photo: (userId: string, mealId: string) =>
    [...mealsQueryKeys.all(userId), "photo", mealId] as const,
}

export function MealsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const userId = user?.id
  const accountMatches = useMealClientStore((state) => state.accountId === (userId ?? null))
  const items = useMealClientStore((state) => (accountMatches ? state.items : EMPTY_MEAL_ITEMS))
  const mealType = useMealClientStore((state) => (accountMatches ? state.mealType : "lunch"))
  const draftImage = useMealClientStore((state) => (accountMatches ? state.draftImage : null))
  const draftImageData = useMealClientStore((state) =>
    accountMatches ? state.draftImageData : null,
  )
  const storedSummaryDate = useMealClientStore((state) => (accountMatches ? state.summaryDate : ""))
  const summaryDate = storedSummaryDate || localDate()
  const setItems = useMealClientStore((state) => state.setItems)
  const setMealType = useMealClientStore((state) => state.setMealType)
  const setDraftPhoto = useMealClientStore((state) => state.setDraftPhoto)
  const setAnalysis = useMealClientStore((state) => state.setAnalysis)
  const clearDraft = useMealClientStore((state) => state.clearDraft)
  const setSummaryDate = useMealClientStore((state) => state.setSummaryDate)
  useEffect(() => {
    useMealClientStore.getState().setAccountId(userId ?? null, localDate())
  }, [userId])
  const historyQuery = useQuery({
    queryKey: userId ? mealsQueryKeys.history(userId) : ["meals", "signed-out", "history"],
    enabled: Boolean(userId),
    queryFn: async ({ signal }) => (await fetchMeals(signal)).map(fromApiMeal),
  })
  const summaryQuery = useQuery({
    queryKey: userId
      ? mealsQueryKeys.summary(userId, summaryDate)
      : ["meals", "signed-out", "summary", summaryDate],
    enabled: Boolean(userId),
    queryFn: ({ signal }) => fetchMealSummary(summaryDate, signal),
  })
  const [pendingDeletes, setPendingDeletes] = useState<ReadonlySet<string>>(() => new Set())
  const deleteTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  useEffect(() => {
    const timers = deleteTimers.current
    return () => timers.forEach(clearTimeout)
  }, [])
  const loadedHistory = historyQuery.data
  const history = useMemo(
    () => (loadedHistory ?? []).filter((meal) => !pendingDeletes.has(meal.id)),
    [loadedHistory, pendingDeletes],
  )
  const historyState =
    historyQuery.data !== undefined
      ? "ready"
      : historyQuery.fetchStatus === "paused"
        ? "offline"
        : historyQuery.isError
          ? "error"
          : "loading"
  const summary = summaryQuery.data ?? null
  const loading = historyQuery.isLoading || summaryQuery.isLoading
  const { refetch: refetchHistory } = historyQuery
  const { refetch: refetchSummary } = summaryQuery
  const refresh = useCallback(async () => {
    await refetchAllThrowing(refetchHistory, refetchSummary)
  }, [refetchHistory, refetchSummary])
  const invalidateMeals = async (_result: unknown, variables: { path: string; method: string }) => {
    if (!userId) return
    const mealId = /^\/meals\/([^/]+)/.exec(variables.path)?.[1]
    const deletingMeal =
      variables.method === "DELETE" && mealId && variables.path === `/meals/${mealId}`
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: mealsQueryKeys.history(userId) }),
      queryClient.invalidateQueries({ queryKey: [...mealsQueryKeys.all(userId), "summary"] }),
      ...(mealId && !deletingMeal
        ? [queryClient.invalidateQueries({ queryKey: mealsQueryKeys.detail(userId, mealId) })]
        : []),
    ])
    // The new photo is at the same address, so the copies of the old one have to go.
    const { body } = variables as { body?: unknown }
    if (mealId && variables.method === "PATCH" && body && typeof body === "object") {
      if ("photoId" in body) {
        await removeCachedMealPhoto(userId, mealId).catch(() => undefined)
        await queryClient.resetQueries({ queryKey: mealsQueryKeys.photo(userId, mealId) })
      }
    }
    if (deletingMeal && mealId) {
      queryClient.removeQueries({ queryKey: mealsQueryKeys.detail(userId, mealId) })
      await queryClient.cancelQueries({ queryKey: mealsQueryKeys.photo(userId, mealId) })
      for (const kind of ["served", "leftovers"] as const) {
        const photoId = photoCacheId(mealId, kind)
        queryClient.removeQueries({ queryKey: mealsQueryKeys.photo(userId, photoId) })
        await removeCachedMealPhoto(userId, photoId).catch(() => undefined)
      }
    }
  }
  const removed = useRef<MealLog | undefined>(undefined)
  const writeMutation = useMutation({
    mutationKey: [...mealsQueryKeys.all(userId ?? "signed-out"), "write"],
    // Interactive saves must report offline failures, not queue until reconnect.
    networkMode: "always",
    mutationFn: async (input: WriteMutationInput) => {
      const { path, method, body } = input
      // Logging and deleting a meal are kept for later when there is no connection.
      if (userId && method === "POST" && path === "/meals") {
        const sent = await saveMeal(queryClient, userId, body as NewMeal)
        return { result: sent.meal as unknown, queued: sent.queued }
      }
      const deleted = method === "DELETE" ? /^\/meals\/([^/]+)$/.exec(path)?.[1] : undefined
      if (userId && deleted) {
        // `onMutate` has already taken it out of the list.
        const queued = await deleteMealLog(queryClient, userId, deleted, removed.current)
        return { result: undefined as unknown, queued }
      }
      return { result: await writeMeal(input), queued: false }
    },
    onMutate: async ({ path, method, body }) => {
      if (!userId) return undefined
      const key = mealsQueryKeys.history(userId)
      await queryClient.cancelQueries({ queryKey: key })
      const previous = queryClient.getQueryData<MealLog[]>(key)
      const match = /^\/meals\/([^/]+)$/.exec(path)
      removed.current = previous?.find((meal) => meal.id === match?.[1])
      if (previous && match && method === "DELETE") {
        queryClient.setQueryData(
          key,
          previous.filter((meal) => meal.id !== match[1]),
        )
      }
      if (previous && match && method === "PATCH" && body && typeof body === "object") {
        const {
          mealType: nextType,
          loggedAt,
          targetDate,
        } = body as {
          mealType?: MealType
          loggedAt?: string
          targetDate?: string
        }
        if (nextType || (loggedAt && targetDate)) {
          queryClient.setQueryData(
            key,
            previous.map((meal) =>
              meal.id !== match[1]
                ? meal
                : {
                    ...meal,
                    ...(nextType ? { mealType: nextType, name: mealTypeLabel(nextType) } : {}),
                    ...(loggedAt && targetDate
                      ? { loggedAt, targetDate, ...formatLoggedAt(loggedAt) }
                      : {}),
                  },
            ),
          )
        }
      }
      return { key, previous }
    },
    onError: (_error, _variables, context) => {
      if (context?.previous) queryClient.setQueryData(context.key, context.previous)
    },
    onSuccess: async ({ result, queued }, variables) => {
      // A queued write has already been applied to what the screens show.
      if (queued) showToast({ message: QUEUED_MESSAGE })
      else await invalidateMeals(result, variables)
      variables.onSuccess?.()
    },
  })
  const error = [historyQuery.error, summaryQuery.error].find((cause) => cause instanceof Error)
  const errorMessage = error
    ? apiErrorMessage(error, "your meals")
    : !summary && summaryQuery.fetchStatus === "paused"
      ? "No nutrition summary for today is saved on this device."
      : null
  const actionError = writeMutation.error
    ? apiErrorMessage(writeMutation.error, "that change", "save")
    : null
  const retryAction = async () => {
    if (writeMutation.variables) await writeMutation.mutateAsync(writeMutation.variables)
  }
  const busy = writeMutation.isPending
  const runWrite = async <T,>(
    path: string,
    method: string,
    body?: unknown,
    onSuccess?: () => void,
  ): Promise<T> =>
    (
      await writeMutation.mutateAsync({
        path,
        method,
        body,
        ...(onSuccess ? { onSuccess } : {}),
      })
    ).result as T
  useEffect(() => {
    if (user?.updatedAt && onlineManager.isOnline()) void refetchSummary()
  }, [user?.updatedAt, refetchSummary])
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        setSummaryDate(localDate())
        if (onlineManager.isOnline()) void refresh().catch(() => {})
      }
    })
    let midnight: ReturnType<typeof setTimeout>
    const schedule = () => {
      const next = new Date()
      next.setHours(24, 0, 0, 0)
      midnight = setTimeout(() => {
        setSummaryDate(localDate())
        schedule()
      }, next.getTime() - Date.now())
    }
    schedule()
    return () => {
      subscription.remove()
      clearTimeout(midnight)
    }
  }, [refresh, setSummaryDate])
  const addItem = async (item: MealItem, mealId?: string) => {
    validateItem(item)
    if (!mealId) {
      setItems((previous) => [...previous, item])
      return
    }
    await runWrite<ApiMeal>(`/meals/${mealId}/items`, "POST", toApiItem(item))
  }
  const updateItem = async (id: string, item: MealItem, mealId?: string) => {
    validateItem(item)
    if (!mealId) {
      setItems((previous) => previous.map((entry) => (entry.id === id ? item : entry)))
      return
    }
    const { estimatedWeightG, aiConfidence: _confidence, ...body } = toApiItem(item)
    await runWrite<ApiMeal>(`/meals/${mealId}/items/${id}`, "PATCH", {
      ...body,
      correctedWeightG: estimatedWeightG,
    })
  }
  const removeItem = async (id: string, mealId?: string) => {
    if (!mealId) {
      setItems((previous) => previous.filter((entry) => entry.id !== id))
      return
    }
    await runWrite<ApiMeal | { success: true }>(`/meals/${mealId}/items/${id}`, "DELETE")
  }
  const deleteMeal = () => {
    clearDraft()
  }
  const startFromMeal = (meal: MealLog) => {
    clearDraft()
    setItems(meal.items.map((item) => ({ ...item, id: Crypto.randomUUID() })))
    setMealType(meal.mealType)
  }
  const logMeal = async (): Promise<MealLog> => {
    if (!items.length) throw new Error("Add at least one item before logging.")
    items.forEach(validateItem)
    let photoId = draftImageData?.photoId
    if (!photoId && draftImage) {
      try {
        photoId = await uploadMealPhoto(draftImage)
        setDraftPhoto(draftImage, { ...draftImageData, photoId })
      } catch (error) {
        if (!isUnreachable(error)) throw error
        showToast({ message: "The photo needs a connection, so this meal is saved without it." })
      }
    }
    // Without a photo of its own, the meal takes the first food's catalogue photo.
    const imageUrl = photoId ? undefined : items.find((item) => item.image)?.image
    const saved = await runWrite<ApiMeal>(
      "/meals",
      "POST",
      {
        id: Crypto.randomUUID(),
        mealType,
        targetDate: localDate(),
        loggedAt: new Date().toISOString(),
        scaleReferenceType: "none",
        ...(draftImageData?.title ? { title: draftImageData.title } : {}),
        items: items.map(toApiItem),
        ...(photoId ? { photoId } : {}),
        ...(imageUrl ? { imageUrl } : {}),
      },
      deleteMeal,
    )
    return fromApiMeal(saved)
  }
  const deleteLog = async (id: string) => {
    await runWrite(`/meals/${id}`, "DELETE")
  }
  const setPending = (id: string, pending: boolean) =>
    setPendingDeletes((previous) => {
      const next = new Set(previous)
      if (pending) next.add(id)
      else next.delete(id)
      return next
    })
  const deleteLogWithUndo = (id: string) => {
    if (deleteTimers.current.has(id)) return
    setPending(id, true)
    const toastId = showToast({
      message: "Meal deleted",
      actionLabel: "Undo",
      onAction: () => {
        clearTimeout(deleteTimers.current.get(id))
        deleteTimers.current.delete(id)
        setPending(id, false)
      },
    })
    deleteTimers.current.set(
      id,
      setTimeout(() => {
        deleteTimers.current.delete(id)
        hideToast(toastId)
        // Bypass the shared write mutation so a background failure does not show as a
        // save error on whichever meal screen is open. Keep the meal hidden until the
        // refetch after a successful delete removes it.
        const input = { path: `/meals/${id}`, method: "DELETE" }
        const remove = async () => {
          if (!userId) return invalidateMeals(await writeMeal(input), input)
          if (await deleteMealLog(queryClient, userId, id)) showToast({ message: QUEUED_MESSAGE })
          else await invalidateMeals(undefined, input)
        }
        remove()
          .catch(() =>
            showToast({ message: "Could not delete the meal. It is back in your list." }),
          )
          .finally(() => setPending(id, false))
      }, TOAST_DURATION_MS),
    )
  }
  const updateMealTime = async (id: string, loggedAt: Date) => {
    if (Number.isNaN(loggedAt.getTime()) || loggedAt.getTime() > Date.now())
      throw new Error("Choose a time that is not in the future.")
    await runWrite<ApiMeal>(`/meals/${id}`, "PATCH", {
      loggedAt: loggedAt.toISOString(),
      targetDate: localDate(loggedAt),
    })
  }
  const updateMealPhoto = async (id: string, imageUri: string) => {
    const photoId = await uploadMealPhoto(imageUri)
    await runWrite(`/meals/${id}`, "PATCH", { photoId })
  }
  const applyLeftovers = async (
    id: string,
    photoId: string,
    eaten: { id: string; eaten: number }[],
  ) => {
    await runWrite(`/meals/${id}/leftovers`, "POST", { photoId, items: eaten })
  }
  const updateMealType = async (id: string, type: MealType) => {
    await runWrite(`/meals/${id}`, "PATCH", { mealType: type })
  }
  const totals = useMemo(() => sumItems(items), [items])
  const refreshing = (historyQuery.isFetching || summaryQuery.isFetching) && !loading
  return (
    <MealsContext.Provider
      value={{
        mealName: mealTypeLabel(mealType),
        mealType,
        setMealType,
        items,
        totals,
        draftImage,
        analysisSource: draftImageData?.source,
        analysisTitle: draftImageData?.title,
        setDraftPhoto,
        setAnalysis: (next, imageUri, image) => setAnalysis(next.map(fromApiItem), imageUri, image),
        history,
        historyState,
        summary,
        loading,
        refreshing,
        busy,
        error: errorMessage,
        actionError,
        retryAction,
        refresh,
        loggedKcal: summary?.consumed.caloriesKcal ?? 0,
        loggedMacros: {
          protein: summary?.consumed.proteinG ?? 0,
          carbs: summary?.consumed.carbsG ?? 0,
          fat: summary?.consumed.fatG ?? 0,
        },
        loggedMealName: history.find((meal) => meal.targetDate === localDate())?.name ?? null,
        addItem,
        updateItem,
        removeItem,
        deleteMeal,
        startFromMeal,
        logMeal,
        deleteLog,
        deleteLogWithUndo,
        updateMealType,
        updateMealPhoto,
        applyLeftovers,
        updateMealTime,
      }}
    >
      {children}
    </MealsContext.Provider>
  )
}
export function useMeals(): MealsContextValue {
  const value = useContext(MealsContext)
  if (!value) throw new Error("useMeals must be used inside MealsProvider")
  return value
}

/** Totals and targets for any day. Shares the cache with the provider's summary for today. */
export function useDaySummary(date: string) {
  const { user } = useAuth()
  const query = useQuery({
    queryKey: user
      ? mealsQueryKeys.summary(user.id, date)
      : ["meals", "signed-out", "summary", date],
    enabled: Boolean(user?.id),
    queryFn: ({ signal }) => fetchMealSummary(date, signal),
  })
  return query.data ?? null
}

export function useFoodSearch(query: string, browse = false) {
  const { user } = useAuth()
  const normalized = query.trim()
  const [debounced, setDebounced] = useState(normalized)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(normalized), 250)
    return () => clearTimeout(timer)
  }, [normalized])
  const searchQuery = useQuery({
    queryKey: mealsQueryKeys.foodSearch(user?.id ?? "signed-out", debounced),
    enabled: Boolean(user?.id && (debounced || browse)),
    queryFn: ({ signal }) => searchFoods(debounced, signal),
  })
  const matches = debounced === normalized ? (searchQuery.data ?? []) : []
  return {
    matches,
    error:
      debounced === normalized && searchQuery.error
        ? apiErrorMessage(searchQuery.error, "food search")
        : searchQuery.fetchStatus === "paused" && !searchQuery.data
          ? "Food search needs an internet connection."
          : null,
    loading: Boolean((normalized || browse) && (debounced !== normalized || searchQuery.isLoading)),
    refreshing: searchQuery.isFetching && !searchQuery.isLoading,
    empty: Boolean(
      (normalized || browse) &&
      debounced === normalized &&
      !searchQuery.isLoading &&
      searchQuery.fetchStatus !== "paused" &&
      !searchQuery.error &&
      matches.length === 0,
    ),
    retry: searchQuery.refetch,
  }
}

// Logging and deleting meals, which also work with no connection.

/** Adds a meal to the cached list and day totals, or with `sign` -1 takes it out. */
function applyMeal(client: QueryClient, userId: string, meal: MealLog, sign: 1 | -1) {
  const history = mealsQueryKeys.history(userId)
  client.setQueryData<MealLog[]>(history, (meals) => {
    if (!meals) return meals
    const others = meals.filter((entry) => entry.id !== meal.id)
    return sign > 0 ? [meal, ...others] : others
  })
  persistQuery(client, history)
  const day = mealsQueryKeys.summary(userId, meal.targetDate)
  client.setQueryData<NutritionSummary>(day, (summary) => {
    if (!summary) return summary
    const add = (totals: NutritionSummary["consumed"], factor: number) => ({
      caloriesKcal: totals.caloriesKcal + factor * meal.kcal,
      proteinG: totals.proteinG + factor * meal.macros.protein,
      carbsG: totals.carbsG + factor * meal.macros.carbs,
      fatG: totals.fatG + factor * meal.macros.fat,
    })
    return {
      ...summary,
      consumed: add(summary.consumed, sign),
      remaining: summary.remaining && add(summary.remaining, -sign),
      mealCount: Math.max(0, summary.mealCount + sign),
    }
  })
  persistQuery(client, day)
}

export type NewMeal = {
  /** Names the meal, so sending it twice logs it once. */
  id: string
  mealType: ApiMeal["mealType"]
  targetDate: string
  loggedAt: string
  items: ApiMeal["items"]
  imageUrl?: string
}

/** Logs a meal. Offline, the meal returned is the phone's own copy and `queued` is true. */
export async function saveMeal(client: QueryClient, userId: string, body: NewMeal) {
  const input = { path: "/meals", method: "POST", body } as const
  const sent = await sendOrQueue(userId, { ...input, id: body.id, label: "meal" }, () =>
    writeMeal(input),
  )
  if (!sent.queued) return { meal: sent.result as ApiMeal, queued: false }
  const { id, mealType, targetDate, loggedAt, items } = body
  const imageUrl = body.imageUrl ?? null
  const meal: ApiMeal = { id, mealType, targetDate, loggedAt, items, imageUrl }
  applyMeal(client, userId, fromApiMeal(meal), 1)
  return { meal, queued: true }
}

/**
 * Deletes a meal and says whether that waits for a connection. `removed` is the meal if the
 * caller has already taken it out of the list.
 */
export async function deleteMealLog(
  client: QueryClient,
  userId: string,
  id: string,
  removed?: MealLog,
) {
  const meal =
    removed ??
    client.getQueryData<MealLog[]>(mealsQueryKeys.history(userId))?.find((entry) => entry.id === id)
  const input = { path: `/meals/${id}`, method: "DELETE" } as const
  const write = { ...input, id: `delete-${id}`, label: "deletion" }
  const sent = await sendOrQueue(userId, write, () => writeMeal(input))
  if (sent.queued && meal) applyMeal(client, userId, meal, -1)
  return sent.queued
}
