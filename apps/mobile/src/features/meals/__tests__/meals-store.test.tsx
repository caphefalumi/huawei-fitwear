import { notifyManager, onlineManager, useQuery } from "@tanstack/react-query"
import type { QueryClient } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react-native"
import { act as reactAct } from "react"

import { TOAST_DURATION_MS, useToastStore } from "@/components/feedback/toast"
import {
  MealsProvider,
  useMeals,
  useFoodSearch,
  estimatePortion,
  fromApiMeal,
  localDate,
  mealsQueryKeys,
  rescaleItem,
  splitDetail,
  sumItems,
  type MealItem,
} from "@/features/meals"
import { useMealClientStore } from "@/features/meals/store/meal-client.store"
import { apiRequest } from "@/lib/api/client"
import { createQueryWrapper } from "@/test-utils/query-wrapper"
let mockUserId = "member-a"

jest.mock("@/lib/api/client", () => ({
  ...jest.requireActual("@/lib/api/client"),
  apiRequest: jest.fn(),
}))
// The phone's country is left out unless a test sets one.
const mockRegion = jest.fn((): string | undefined => undefined)
jest.mock("@/lib/locale/region", () => ({ deviceRegion: () => mockRegion() }))
jest.mock("@/lib/storage/meal-photo-cache", () => ({
  removeCachedMealPhoto: jest.fn(async () => undefined),
}))
jest.mock("@/features/auth/hooks/auth-hooks", () => ({
  useAuth: () => ({ user: { id: mockUserId, updatedAt: "2026-11-01T00:00:00Z" } }),
}))
const request = apiRequest as jest.MockedFunction<
  (path: string, options?: { method?: string; body?: unknown }) => Promise<unknown>
>
const item: MealItem = {
  id: "draft-item",
  name: "Rice",
  detail: "200g",
  kcal: 260,
  macros: { protein: 5, carbs: 57, fat: 1 },
  glyph: "wheat",
}
const summary = {
  targetDate: localDate(),
  profileComplete: true,
  missingFields: [],
  targetReached: false,
  targets: {
    calorieTargetKcal: 2100,
    proteinTargetG: 130,
    carbsTargetG: 250,
    fatTargetG: 60,
  },
  consumed: { caloriesKcal: 260, proteinG: 5, carbsG: 57, fatG: 1 },
  remaining: { caloriesKcal: 1840, proteinG: 125, carbsG: 193, fatG: 59 },
  mealCount: 1,
}
const savedMeal = {
  id: "meal-a",
  mealType: "lunch" as const,
  targetDate: localDate(),
  loggedAt: new Date().toISOString(),
  imageUrl: null,
  items: [
    {
      id: "saved-item",
      foodName: "Rice",
      estimatedWeightG: 200,
      caloriesKcal: 260,
      proteinG: 5,
      carbsG: 57,
      fatG: 1,
    },
  ],
}

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }

beforeAll(() => {
  notifyManager.setNotifyFunction((notify) => {
    const previousActEnvironment = actEnvironment.IS_REACT_ACT_ENVIRONMENT
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true
    try {
      reactAct(() => notify())
    } finally {
      actEnvironment.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment
    }
  })
})

afterAll(() => {
  notifyManager.setNotifyFunction((notify) => notify())
})

beforeEach(() => {
  request.mockReset()
  mockUserId = "member-a"
  useMealClientStore.setState({
    accountId: null,
    items: [],
    mealType: "lunch",
    draftImage: null,
    draftImageData: null,
    summaryDate: localDate(),
  })
  request.mockImplementation(async (path) =>
    path.startsWith("/meals/summary") ? summary : { meals: [] },
  )
})

test("portion math and corrections preserve per-portion nutrition", () => {
  expect(
    estimatePortion(
      {
        id: "rice",
        name: "Rice",
        serving: "Per 100 g",
        unit: "g",
        glyph: "wheat",
        per100: { kcal: 130, protein: 2.5, carbs: 28.5, fat: 0.5 },
      },
      200,
    ),
  ).toEqual({ kcal: 260, protein: 5, carbs: 57, fat: 1 })
  expect(rescaleItem(item, 100)).toMatchObject({
    detail: "100g",
    kcal: 130,
    macros: { protein: 2.5, carbs: 28.5, fat: 0.5 },
  })
  expect(splitDetail("250ml · measured")).toEqual({ amount: 250, unit: "ml", note: "measured" })
  expect(sumItems([item, item])).toEqual({ kcal: 520, protein: 10, carbs: 114, fat: 2 })
})

test("API adapters use corrected portions and real timestamps, not seeded history", () => {
  const mapped = fromApiMeal({
    ...savedMeal,
    items: [{ ...savedMeal.items[0], correctedWeightG: 175 }],
  })
  expect(mapped).toMatchObject({
    id: "meal-a",
    name: "Lunch",
    targetDate: savedMeal.targetDate,
    items: [{ detail: "175g" }],
    kcal: 260,
  })
  expect(mapped.date).not.toBe("Oct 8")
  const drink = fromApiMeal({
    ...savedMeal,
    items: [{ ...savedMeal.items[0], servingUnit: "ml", correctedWeightG: 250 }],
  })
  expect(drink.items[0].detail).toBe("250ml")
})

test("new account has an empty draft and uses the server daily summary", async () => {
  const { result } = await renderHook(() => useMeals(), {
    wrapper: createQueryWrapper(MealsProvider),
  })
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.items).toEqual([])
  expect(result.current.history).toEqual([])
  expect(result.current.loggedKcal).toBe(260)
  expect(result.current.summary).toEqual(summary)
})

test("an uncached offline meal history is unavailable, not a successfully empty history", async () => {
  onlineManager.setOnline(false)
  try {
    const view = await renderHook(() => useMeals(), { wrapper: createQueryWrapper(MealsProvider) })
    expect(view.result.current.historyState).toBe("offline")
    expect(view.result.current.error).toMatch(/No nutrition summary for today is saved/)
    expect(request).not.toHaveBeenCalled()
    await view.unmount()
  } finally {
    onlineManager.setOnline(true)
  }
})

test("draft CRUD is local until awaited logging persists the complete meal", async () => {
  const { result } = await renderHook(() => useMeals(), {
    wrapper: createQueryWrapper(MealsProvider),
  })
  await waitFor(() => expect(result.current.loading).toBe(false))
  await act(async () => {
    await result.current.addItem(item)
  })
  await act(async () => {
    await result.current.updateItem(item.id, rescaleItem(item, 100))
  })
  expect(result.current.totals.kcal).toBe(130)
  request.mockImplementation(async (path, options) =>
    options?.method === "POST"
      ? savedMeal
      : path.startsWith("/meals/summary")
        ? summary
        : { meals: [savedMeal] },
  )
  let logged: Awaited<ReturnType<typeof result.current.logMeal>> | undefined
  await act(async () => {
    logged = await result.current.logMeal()
  })
  expect(logged).toEqual(expect.objectContaining({ id: "meal-a", mealType: "lunch" }))
  expect(request).toHaveBeenCalledWith(
    "/meals",
    expect.objectContaining({
      method: "POST",
      body: expect.objectContaining({
        targetDate: localDate(),
        mealType: "lunch",
        items: [
          expect.objectContaining({ foodName: "Rice", estimatedWeightG: 100, caloriesKcal: 130 }),
        ],
      }),
    }),
  )
  expect(result.current.items).toEqual([])
  expect(result.current.history[0].id).toBe("meal-a")
})

test("failed logging preserves the editable draft and surfaces the error", async () => {
  const { result } = await renderHook(() => useMeals(), {
    wrapper: createQueryWrapper(MealsProvider),
  })
  await waitFor(() => expect(result.current.loading).toBe(false))
  await act(async () => {
    await result.current.addItem(item)
  })
  request.mockRejectedValueOnce(new Error("Network unavailable"))
  await act(async () => {
    await expect(result.current.logMeal()).rejects.toThrow("Network unavailable")
  })
  expect(result.current.items).toEqual([item])
  await waitFor(() =>
    expect(result.current.actionError).toBe("Could not save your change. Try again."),
  )
  expect(result.current.busy).toBe(false)

  await act(async () => {
    await result.current.retryAction()
  })

  expect(result.current.items).toEqual([])
  expect(result.current.actionError).toBeNull()
  expect(request.mock.calls.filter(([path]) => path === "/meals")).toHaveLength(2)
})
test("persisted correction uses the item endpoint and awaits the new server result", async () => {
  request.mockImplementation(async (path) =>
    path.startsWith("/meals/summary") ? summary : { meals: [savedMeal] },
  )
  const { result } = await renderHook(() => useMeals(), {
    wrapper: createQueryWrapper(MealsProvider),
  })
  await waitFor(() => expect(result.current.loading).toBe(false))
  request.mockImplementation(async (path, options) =>
    options?.method === "PATCH"
      ? savedMeal
      : path.startsWith("/meals/summary")
        ? summary
        : { meals: [savedMeal] },
  )
  await act(async () => {
    await result.current.updateItem("saved-item", rescaleItem(item, 150), "meal-a")
  })
  expect(request).toHaveBeenCalledWith("/meals/meal-a/items/saved-item", {
    method: "PATCH",
    body: {
      foodName: "Rice",
      servingUnit: "g",
      correctedWeightG: 150,
      caloriesKcal: 195,
      proteinG: 3.8,
      carbsG: 42.8,
      fatG: 0.8,
    },
  })
})
test("deleting a meal item invalidates its cached parent detail", async () => {
  request.mockImplementation(async (path) => {
    if (path.startsWith("/meals/summary")) return summary
    if (path.startsWith("/meals?")) return { meals: [savedMeal] }
    return { success: true }
  })
  const client = { current: null as QueryClient | null }
  const wrapper = createQueryWrapper(MealsProvider, (queryClient) => {
    client.current = queryClient
  })
  const detailKey = mealsQueryKeys.detail("member-a", "meal-a")
  const { result } = await renderHook(
    () => {
      const meals = useMeals()
      useQuery({
        queryKey: detailKey,
        queryFn: async () => fromApiMeal(savedMeal),
        enabled: false,
      })
      return meals
    },
    { wrapper },
  )
  await waitFor(() => expect(result.current.loading).toBe(false))

  await act(() => {
    client.current!.setQueryData(detailKey, fromApiMeal(savedMeal))
  })
  await act(async () => result.current.removeItem("saved-item", "meal-a"))

  expect(client.current!.getQueryState(detailKey)?.isInvalidated).toBe(true)
})

test("late responses for a previous account never populate the current account cache", async () => {
  const pending = Promise.withResolvers<{ meals: (typeof savedMeal)[] }>()
  request.mockImplementation(async (path) => {
    if (path.startsWith("/meals/summary")) return summary
    return mockUserId === "member-a" ? pending.promise : { meals: [] }
  })
  const view = await renderHook(() => useMeals(), { wrapper: createQueryWrapper(MealsProvider) })

  mockUserId = "member-b"
  await view.rerender(undefined)
  await waitFor(() => expect(view.result.current.loading).toBe(false))
  await act(async () => pending.resolve({ meals: [savedMeal] }))
  expect(view.result.current.history).toEqual([])
})

test("failed history deletion leaves the saved meal available", async () => {
  request.mockImplementation(async (path) =>
    path.startsWith("/meals/summary") ? summary : { meals: [savedMeal] },
  )
  const { result } = await renderHook(() => useMeals(), {
    wrapper: createQueryWrapper(MealsProvider),
  })
  await waitFor(() => expect(result.current.loading).toBe(false))
  request.mockRejectedValueOnce(new Error("Delete unavailable"))
  await act(async () => {
    await expect(result.current.deleteLog("meal-a")).rejects.toThrow("Delete unavailable")
  })
  expect(result.current.history.map((meal) => meal.id)).toEqual(["meal-a"])
  await waitFor(() =>
    expect(result.current.actionError).toBe("Could not save your change. Try again."),
  )
})

test("undoable deletion hides the meal at once and only deletes after the Undo window", async () => {
  request.mockImplementation(async (path) =>
    path.startsWith("/meals/summary") ? summary : { meals: [savedMeal] },
  )
  const { result } = await renderHook(() => useMeals(), {
    wrapper: createQueryWrapper(MealsProvider),
  })
  await waitFor(() => expect(result.current.history).toHaveLength(1))
  jest.useFakeTimers()
  try {
    await act(async () => result.current.deleteLogWithUndo("meal-a"))
    expect(result.current.history).toEqual([])
    expect(useToastStore.getState().toast?.message).toBe("Meal deleted")

    await act(async () => useToastStore.getState().toast?.onAction?.())
    expect(result.current.history.map((meal) => meal.id)).toEqual(["meal-a"])
    await act(async () => jest.advanceTimersByTime(TOAST_DURATION_MS))
    expect(request).not.toHaveBeenCalledWith("/meals/meal-a", expect.anything())

    await act(async () => result.current.deleteLogWithUndo("meal-a"))
    request.mockImplementation(async (path, options) =>
      options?.method === "DELETE"
        ? { success: true }
        : path.startsWith("/meals/summary")
          ? summary
          : { meals: [] },
    )
    await act(async () => jest.advanceTimersByTime(TOAST_DURATION_MS))
  } finally {
    jest.useRealTimers()
  }
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      "/meals/meal-a",
      expect.objectContaining({ method: "DELETE" }),
    ),
  )
  await waitFor(() => expect(result.current.history).toEqual([]))
  expect(result.current.actionError).toBeNull()
})

test("a failed undoable deletion brings the meal back", async () => {
  request.mockImplementation(async (path, options) =>
    options?.method === "DELETE"
      ? Promise.reject(new Error("Delete unavailable"))
      : path.startsWith("/meals/summary")
        ? summary
        : { meals: [savedMeal] },
  )
  const { result } = await renderHook(() => useMeals(), {
    wrapper: createQueryWrapper(MealsProvider),
  })
  await waitFor(() => expect(result.current.history).toHaveLength(1))
  jest.useFakeTimers()
  try {
    await act(async () => result.current.deleteLogWithUndo("meal-a"))
    expect(result.current.history).toEqual([])
    await act(async () => jest.advanceTimersByTime(TOAST_DURATION_MS))
  } finally {
    jest.useRealTimers()
  }
  await waitFor(() => expect(result.current.history.map((meal) => meal.id)).toEqual(["meal-a"]))
  expect(useToastStore.getState().toast?.message).toBe(
    "Could not delete the meal. It is back in your list.",
  )
  // A background failure must not appear as a save error on the open meal screen.
  expect(result.current.actionError).toBeNull()
})

test("moving a meal saves its new time with the device's local day", async () => {
  request.mockImplementation(async (path, options) =>
    options?.method === "PATCH"
      ? savedMeal
      : path.startsWith("/meals/summary")
        ? summary
        : { meals: [savedMeal] },
  )
  const { result } = await renderHook(() => useMeals(), {
    wrapper: createQueryWrapper(MealsProvider),
  })
  await waitFor(() => expect(result.current.history).toHaveLength(1))
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  yesterday.setHours(7, 30, 0, 0)
  await act(async () => {
    await result.current.updateMealTime("meal-a", yesterday)
  })
  expect(request).toHaveBeenCalledWith(
    "/meals/meal-a",
    expect.objectContaining({
      method: "PATCH",
      body: { loggedAt: yesterday.toISOString(), targetDate: localDate(yesterday) },
    }),
  )
  await expect(
    result.current.updateMealTime("meal-a", new Date(Date.now() + 60 * 60_000)),
  ).rejects.toThrow("Choose a time that is not in the future.")
})

test("food search maps backend catalogue units and nutrients", async () => {
  request.mockResolvedValue({
    foods: [
      {
        id: "milk",
        name: "Milk",
        servingUnit: "ml",
        glyph: "droplet",
        caloriesPer100: 60,
        proteinPer100G: 3.4,
        carbsPer100G: 5,
        fatPer100G: 3.3,
      },
    ],
  })
  const { result } = await renderHook(() => useFoodSearch("Milk"), {
    wrapper: createQueryWrapper(),
  })
  await waitFor(() => expect(result.current.matches).toHaveLength(1))
  expect(request).toHaveBeenCalledWith(
    "/foods?q=Milk",
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  )
  expect(result.current.matches).toEqual([
    {
      id: "milk",
      name: "Milk",
      serving: "Per 100 ml",
      unit: "ml",
      glyph: "droplet",
      per100: { kcal: 60, protein: 3.4, carbs: 5, fat: 3.3 },
    },
  ])
})

test("food search asks for the serving usual in the phone's country", async () => {
  mockRegion.mockReturnValue("US")
  request.mockResolvedValue({
    foods: [
      {
        id: "kb-com_tam",
        name: "Cơm tấm",
        servingUnit: "g",
        glyph: "wheat",
        caloriesPer100: 155,
        proteinPer100G: 6.6,
        carbsPer100G: 19.5,
        fatPer100G: 4.8,
        servingSize: 600,
      },
    ],
  })
  const { result } = await renderHook(() => useFoodSearch("com tam"), {
    wrapper: createQueryWrapper(),
  })
  await waitFor(() => expect(result.current.matches).toHaveLength(1))
  expect(request).toHaveBeenCalledWith(
    "/foods?q=com%20tam&region=US",
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  )
  expect(result.current.matches[0]?.servingSize).toBe(600)
  mockRegion.mockReturnValue(undefined)
})

test("browses the food catalogue on an empty query and still searches typed names", async () => {
  request.mockImplementation(async (path) => ({
    foods: [
      {
        id: path.includes("Milk") ? "milk" : "apple",
        name: path.includes("Milk") ? "Milk" : "Apple",
        servingUnit: "g",
        glyph: "leaf",
        caloriesPer100: 52,
        proteinPer100G: 0.3,
        carbsPer100G: 14,
        fatPer100G: 0.2,
      },
    ],
  }))
  const view = await renderHook(({ query }: { query: string }) => useFoodSearch(query, true), {
    initialProps: { query: "" },
    wrapper: createQueryWrapper(),
  })
  await waitFor(() => expect(view.result.current.matches[0]?.name).toBe("Apple"))
  expect(request).toHaveBeenCalledWith(
    "/foods?q=",
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  )
  await view.rerender({ query: "Milk" })
  await waitFor(() => expect(view.result.current.matches[0]?.name).toBe("Milk"))
  expect(request).toHaveBeenCalledWith(
    "/foods?q=Milk",
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  )
})

test("captured photo stays with failed drafts and saves by photo ID", async () => {
  const { result } = await renderHook(() => useMeals(), {
    wrapper: createQueryWrapper(MealsProvider),
  })
  await waitFor(() => expect(result.current.loading).toBe(false))
  const photoId = "01935a35-8437-7339-a07b-d769beff2d8a"
  await act(async () => {
    result.current.setDraftPhoto("file:///meal.webp", { photoId })
    await result.current.addItem(item)
  })
  request.mockRejectedValueOnce(new Error("Photo storage unavailable"))
  await act(async () => {
    await expect(result.current.logMeal()).rejects.toThrow("Photo storage unavailable")
  })
  expect(result.current.draftImage).toBe("file:///meal.webp")
  expect(result.current.items).toEqual([item])
  request.mockImplementation(async (path, options) =>
    options?.method === "POST"
      ? savedMeal
      : path.startsWith("/meals/summary")
        ? summary
        : { meals: [savedMeal] },
  )
  await act(async () => {
    await result.current.logMeal()
  })
  expect(request).toHaveBeenCalledWith(
    "/meals",
    expect.objectContaining({ method: "POST", body: expect.objectContaining({ photoId }) }),
  )
  expect(result.current.draftImage).toBeNull()
})
