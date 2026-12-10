import { Platform } from "react-native"

import {
  analyzeMeal,
  fetchMeal,
  fetchMealPhoto,
  fetchMeals,
  fetchMealSummary,
  lookupBarcodeFood,
  readNutritionLabel,
  searchFoods,
  uploadMealPhoto,
  writeMeal,
} from "@/features/meals/api/meals-api"
import { apiRequest } from "@/lib/api/client"

jest.mock("@/lib/api/client", () => ({ apiRequest: jest.fn() }))
// The phone's country is left out unless a test sets one.
const mockRegion = jest.fn((): string | undefined => undefined)
jest.mock("@/lib/locale/region", () => ({ deviceRegion: () => mockRegion() }))

const request = jest.mocked(apiRequest)

afterEach(() => jest.clearAllMocks())

test("a native photo upload posts the file and returns its id", async () => {
  jest.replaceProperty(Platform, "OS", "ios")
  request.mockResolvedValueOnce({ photoId: "photo-1" } as never)

  await expect(uploadMealPhoto("file://plate.webp")).resolves.toBe("photo-1")
  expect(request).toHaveBeenCalledWith("/meals/photos", {
    method: "POST",
    body: expect.any(FormData),
    timeoutMs: 60_000,
  })
})

test("a web photo upload fetches the picked image as a blob first", async () => {
  jest.replaceProperty(Platform, "OS", "web")
  const blob = new Blob(["webp-bytes"], { type: "image/webp" })
  const fetchSpy = jest
    .spyOn(globalThis, "fetch")
    .mockResolvedValue({ blob: async () => blob } as unknown as Response)
  request.mockResolvedValueOnce({ photoId: "photo-2" } as never)

  await expect(uploadMealPhoto("blob:picked")).resolves.toBe("photo-2")
  expect(fetchSpy).toHaveBeenCalledWith("blob:picked")
  fetchSpy.mockRestore()
})

test("fetchMeals keeps requesting pages until a short page ends the list", async () => {
  const full = Array.from({ length: 100 }, (_, index) => ({ id: `m${index}` }))
  request
    .mockResolvedValueOnce({ meals: full } as never)
    .mockResolvedValueOnce({ meals: [{ id: "last" }] } as never)

  const meals = await fetchMeals()

  expect(meals).toHaveLength(101)
  expect(meals.at(-1)).toEqual({ id: "last" })
  expect(request).toHaveBeenNthCalledWith(2, "/meals?limit=100&offset=100", { signal: undefined })
})

test("single meal, summary and photo reads encode their ids and dates", async () => {
  request.mockResolvedValue({ imageUrl: "https://img.test/p.webp" } as never)

  await fetchMeal("meal/1")
  expect(request).toHaveBeenLastCalledWith("/meals/meal%2F1", { signal: undefined })

  await fetchMealSummary("2026-11-30")
  expect(request).toHaveBeenLastCalledWith("/meals/summary?date=2026-11-30", {
    signal: undefined,
  })

  await expect(fetchMealPhoto("meal-9")).resolves.toBe("https://img.test/p.webp")
  expect(request).toHaveBeenLastCalledWith("/meals/meal-9/photo", { signal: undefined })
})

test("analyzing a meal posts the photo and returns the detected items", async () => {
  request.mockResolvedValueOnce({ items: [{ foodName: "Rice" }] } as never)

  await expect(
    analyzeMeal({ photoId: "photo-1", description: "half portion", portionVolumeMl: 250 }),
  ).resolves.toEqual({ items: [{ foodName: "Rice" }] })
  expect(request).toHaveBeenCalledWith("/meals/analyze", {
    method: "POST",
    body: { photoId: "photo-1", description: "half portion", portionVolumeMl: 250 },
    timeoutMs: 60_000,
  })
})

test("analysis tells the server the phone's country", async () => {
  mockRegion.mockReturnValueOnce("AU")
  request.mockResolvedValueOnce({ items: [] } as never)
  await analyzeMeal({ photoId: "photo-1" })
  expect(request).toHaveBeenCalledWith("/meals/analyze", {
    method: "POST",
    body: { photoId: "photo-1", region: "AU" },
    timeoutMs: 60_000,
  })
})

test("reading a nutrition label posts the photo id", async () => {
  request.mockResolvedValueOnce({ name: "Oats", basis: null, nutrition: {} } as never)
  await readNutritionLabel("photo-2")
  expect(request).toHaveBeenCalledWith("/meals/analyze-label", {
    method: "POST",
    body: { photoId: "photo-2" },
  })
})

test("food search maps catalogue values into the logging shape", async () => {
  request.mockResolvedValueOnce({
    foods: [
      {
        id: "f1",
        name: "Milk",
        servingUnit: "ml",
        glyph: "drop",
        caloriesPer100: 64,
        proteinPer100G: 3.4,
        carbsPer100G: 4.8,
        fatPer100G: 3.6,
      },
    ],
  } as never)

  const foods = await searchFoods("milk & cream")

  expect(request).toHaveBeenCalledWith("/foods?q=milk%20%26%20cream", { signal: undefined })
  expect(foods).toEqual([
    {
      id: "f1",
      name: "Milk",
      serving: "Per 100 ml",
      unit: "ml",
      glyph: "drop",
      per100: { kcal: 64, protein: 3.4, carbs: 4.8, fat: 3.6 },
    },
  ])
})

test("a barcode that the server resolved to a product returns that product", async () => {
  const product = { name: "Granola", servingUnit: "g", per100: { kcal: 450 } }
  request.mockResolvedValueOnce({ food: null, product } as never)
  await expect(lookupBarcodeFood("04252614", new AbortController().signal)).resolves.toEqual(
    product,
  )
})

test("a barcode that matches a catalogue food is converted to the product shape", async () => {
  request.mockResolvedValueOnce({
    food: {
      id: "f2",
      name: "Banana",
      servingUnit: "g",
      glyph: "fruit",
      caloriesPer100: 89,
      proteinPer100G: 1.1,
      carbsPer100G: 22.8,
      fatPer100G: 0.3,
    },
  } as never)

  await expect(lookupBarcodeFood("123", new AbortController().signal)).resolves.toEqual({
    name: "Banana",
    servingUnit: "g",
    per100: { kcal: 89, protein: 1.1, carbs: 22.8, fat: 0.3 },
  })
})

test("an unknown barcode resolves to null", async () => {
  request.mockResolvedValueOnce({ food: null } as never)
  await expect(lookupBarcodeFood("000", new AbortController().signal)).resolves.toBeNull()
})

test("writeMeal omits the body when none is given", async () => {
  request.mockResolvedValue({} as never)
  await writeMeal({ path: "/meals/m1", method: "DELETE" })
  expect(request).toHaveBeenLastCalledWith("/meals/m1", { method: "DELETE" })

  await writeMeal({ path: "/meals", method: "POST", body: { mealType: "lunch" } })
  expect(request).toHaveBeenLastCalledWith("/meals", {
    method: "POST",
    body: { mealType: "lunch" },
  })
})
