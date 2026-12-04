import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render } from "@testing-library/react-native"
import { router } from "expo-router"

import type { Routine } from "@/features/workout"

import { resetWatchSession, useWatchStore } from "../store"
import { WatchBridge } from "../watch-bridge"

const routine: Routine = {
  name: "Push",
  minutes: 30,
  exercises: [
    { key: "bench-press", name: "Bench press", sets: 3, reps: 8, unit: "reps", rest: 90 },
  ],
} as Routine

jest.mock("expo-router", () => ({ router: { push: jest.fn() } }))
jest.mock("expo-device", () => ({ modelName: "Phone", deviceName: "Phone" }))
jest.mock("@/features/auth", () => ({ useAuth: () => ({ user: { id: "user-1" } }) }))
jest.mock("@/features/meals", () => ({
  useMeals: () => ({ history: [], summary: undefined }),
  fetchMealSummary: jest.fn(),
  mealsQueryKeys: { summary: jest.fn(), all: jest.fn() },
  saveMeal: jest.fn(),
}))
jest.mock("@/features/workout", () => ({ useRoutines: () => ({ today: routine }) }))
jest.mock("@/lib/analytics/posthog", () => ({ captureException: jest.fn() }))
jest.mock("../background", () => ({ useBackgroundLink: () => false }))
// Stable, like the store's own: the bridge resets the watch session when `load` changes.
const mockPairing = { enabled: false, load: jest.fn() }
jest.mock("../pairing.store", () => ({ usePairing: () => mockPairing, phoneId: jest.fn() }))
jest.mock("../watch-link", () => ({ WatchLink: jest.fn() }))
jest.mock("../nutrition", () => ({ createWatchNutrition: jest.fn() }))
jest.mock("../pending-meal", () => ({ showPendingMeal: jest.fn() }))

const local = {
  id: "started-here",
  plan: routine.name,
  at: 1000,
  pos: 1,
  restEndsAt: 0,
  skip: [],
}

beforeEach(() => {
  jest.clearAllMocks()
  resetWatchSession()
  useWatchStore.setState({ remoteSeq: 0, outbox: 0 })
})

async function mountBridge() {
  const queryClient = new QueryClient()
  const screen = await render(
    <QueryClientProvider client={queryClient}>
      <WatchBridge />
    </QueryClientProvider>,
  )
  return async () => {
    await screen.unmount()
    queryClient.clear()
  }
}

test("a workout left here is not brought back by the watch's copy, until the wearer continues it", async () => {
  const unmount = await mountBridge()
  const { publish, receive } = useWatchStore.getState()
  await act(async () => {
    publish({ ...local, status: "active", end: 0, log: [[0, 0, 8, 1, 30]] }, routine)
    // The screen is left: the workout goes to the watch as left.
    publish({ ...local, status: "left", end: 5000, log: [[0, 0, 8, 1, 30]] }, routine)
  })
  const left = useWatchStore.getState().session!
  expect(left.status).toBe("left")

  // The watch's copy adds the set under way, so the merge changes the workout here.
  await act(async () =>
    receive({
      ...left,
      rev: left.rev + 1,
      log: [
        [0, 0, 8, 1, 30],
        [0, 1, 6, 1, 70],
      ],
    }),
  )
  expect(useWatchStore.getState().session!.log).toHaveLength(2)
  expect(router.push).not.toHaveBeenCalled()

  // Continued on the watch: the screen opens again.
  const echoed = useWatchStore.getState().session!
  await act(async () => receive({ ...echoed, rev: echoed.rev + 1, status: "active", end: 0 }))
  expect(router.push).toHaveBeenCalledTimes(1)
  expect(router.push).toHaveBeenCalledWith("/session?watch=1")
  await unmount()
})

test("Done on the watch brings up the screen that saves the workout", async () => {
  const unmount = await mountBridge()
  await act(async () =>
    useWatchStore.getState().receive({
      ...local,
      id: "from-watch",
      rev: 4,
      status: "saved",
      end: 5000,
      rest: 0,
      log: [[0, 0, 8, 1, 30]],
    }),
  )
  expect(router.push).toHaveBeenCalledWith("/session?watch=1")
  await unmount()
})
