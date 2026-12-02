import { onlineManager } from "@tanstack/react-query"
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react-native"

import { useMeals } from "@/features/meals"
import { MealDetailScreen } from "@/features/meals/screens/meal-detail-screen"
import { apiRequest } from "@/lib/api/client"
import { renderWithProviders } from "@/test-utils/render"

jest.mock("@/features/meals/hooks/meals-hooks", () => ({
  fromApiMeal: (meal: unknown) => meal,
  mealsQueryKeys: {
    detail: (userId: string, mealId: string) => ["meals", userId, "detail", mealId],
  },
  useMeals: jest.fn(),
}))
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}))
jest.mock("@/features/auth/hooks/auth-hooks", () => ({
  useAuth: () => ({ user: { id: "member-a" } }),
}))
jest.mock("@/lib/api/client", () => ({
  ...jest.requireActual("@/lib/api/client"),
  apiRequest: jest.fn(),
}))
jest.mock("@/features/meals/screens/meal-result-screen", () => {
  const React = require("react")
  const { Text } = require("react-native")
  return {
    MealResultScreen: ({ log }: { log?: { name?: string } }) =>
      React.createElement(Text, null, log?.name ?? "Draft meal"),
  }
})

const request = jest.mocked(apiRequest)
const useMealsMock = jest.mocked(useMeals)

beforeEach(() => {
  request.mockReset()
  useMealsMock.mockReturnValue({ history: [], loading: false } as never)
})

test("loads a meal by encoded route ID and retries a failed request", async () => {
  const initialRequest = Promise.withResolvers<never>()
  request
    .mockImplementationOnce(() => initialRequest.promise)
    .mockResolvedValueOnce({ name: "Saved meal" } as never)
  const onBack = jest.fn()
  const screen = await renderWithProviders(<MealDetailScreen logId="meal/42" onBack={onBack} />)

  expect(screen.getByRole("header", { name: "Meal" })).toBeTruthy()
  await waitFor(() => expect(screen.getByLabelText(/loading meal/i)).toBeTruthy())
  await act(async () => {
    initialRequest.reject(new Error("Could not reach meal service."))
  })
  await waitFor(() => expect(screen.getByText("Could not load this meal. Try again.")).toBeTruthy())
  expect(request).toHaveBeenNthCalledWith(
    1,
    "/meals/meal%2F42",
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  )

  await fireEvent.press(screen.getByRole("button", { name: "Try again" }))
  await waitFor(() => expect(screen.getByText("Saved meal")).toBeTruthy())
  expect(request).toHaveBeenNthCalledWith(
    2,
    "/meals/meal%2F42",
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  )
  expect(onBack).not.toHaveBeenCalled()
})

test("an uncached offline meal shows a reconnect message instead of not found", async () => {
  onlineManager.setOnline(false)
  try {
    const screen = await renderWithProviders(
      <MealDetailScreen logId="not-cached" onBack={jest.fn()} />,
    )
    expect(screen.getByText("Meal unavailable offline")).toBeTruthy()
    expect(screen.queryByText("This meal could not be found.")).toBeNull()
    expect(request).not.toHaveBeenCalled()
  } finally {
    await cleanup()
    onlineManager.setOnline(true)
  }
})

test("cached history details remain readable offline without trying to fetch the meal", async () => {
  onlineManager.setOnline(false)
  useMealsMock.mockReturnValue({
    history: [{ id: "saved", name: "Cached meal" }],
    loading: false,
  } as never)
  try {
    const screen = await renderWithProviders(<MealDetailScreen logId="saved" onBack={jest.fn()} />)
    expect(screen.getByText("Cached meal")).toBeTruthy()
    expect(request).not.toHaveBeenCalled()
  } finally {
    await cleanup()
    onlineManager.setOnline(true)
  }
})
