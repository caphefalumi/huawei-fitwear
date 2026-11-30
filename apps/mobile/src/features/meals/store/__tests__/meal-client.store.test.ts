import { useMealClientStore } from "@/features/meals/store/meal-client.store"

const initial = useMealClientStore.getState()

beforeEach(() => {
  // No component subscribes in these tests, so resetting shared state here is safe.
  useMealClientStore.setState(initial, true)
})

const item = (id: string) =>
  ({
    id,
    foodName: id,
    estimatedWeightG: 100,
    caloriesKcal: 100,
    proteinG: 5,
    carbsG: 10,
    fatG: 2,
  }) as never

test("switching to a different account clears the in-progress meal", () => {
  const store = useMealClientStore.getState()
  store.setAccountId("account-a", "2026-11-01")
  store.setItems([item("rice")])
  store.setMealType("dinner")
  store.setDraftPhoto("file://plate.webp", { uri: "file://plate.webp" } as never)

  useMealClientStore.getState().setAccountId("account-b", "2026-11-02")

  const state = useMealClientStore.getState()
  expect(state.accountId).toBe("account-b")
  expect(state.items).toEqual([])
  expect(state.mealType).toBe("lunch")
  expect(state.draftImage).toBeNull()
  expect(state.summaryDate).toBe("2026-11-02")
})

test("setting the same account again keeps the draft", () => {
  const store = useMealClientStore.getState()
  store.setAccountId("account-a", "2026-11-01")
  store.setItems([item("rice")])

  useMealClientStore.getState().setAccountId("account-a", "2026-11-05")
  expect(useMealClientStore.getState().items).toHaveLength(1)
  expect(useMealClientStore.getState().summaryDate).toBe("2026-11-01")
})

test("setItems accepts a value or an updater based on the current items", () => {
  useMealClientStore.getState().setItems([item("egg")])
  useMealClientStore.getState().setItems((items) => [...items, item("toast")])

  expect(useMealClientStore.getState().items.map((entry) => entry.id)).toEqual(["egg", "toast"])
})

test("clearDraft drops items and the photo but keeps the meal type and tutorial state", () => {
  useMealClientStore.getState().setMealType("snack")
  useMealClientStore.getState().dismissTutorial()
  useMealClientStore.getState().setAnalysis([item("oats")], "file://oats.webp", {} as never)

  useMealClientStore.getState().clearDraft()

  const state = useMealClientStore.getState()
  expect(state.items).toEqual([])
  expect(state.draftImage).toBeNull()
  expect(state.draftImageData).toBeNull()
  expect(state.mealType).toBe("snack")
  expect(state.tutorialSeen).toBe(true)
})

test("summary date and meal type can be changed directly", () => {
  useMealClientStore.getState().setSummaryDate("2026-12-01")
  useMealClientStore.getState().setMealType("breakfast")
  expect(useMealClientStore.getState().summaryDate).toBe("2026-12-01")
  expect(useMealClientStore.getState().mealType).toBe("breakfast")
})
