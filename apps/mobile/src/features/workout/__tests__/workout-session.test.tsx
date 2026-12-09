import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render } from "@testing-library/react-native"
import { router, useLocalSearchParams } from "expo-router"
import { usePreventRemove } from "expo-router/react-navigation"

import { useAuth } from "@/features/auth"
import { dateKey, useHealth, useHealthPrefs, writeWorkoutToDeviceHealth } from "@/features/health"
import { useInjuries } from "@/features/recovery"
import { SOURCE, useWatchStore, type SetEntry } from "@/features/watch"
import { usePairing } from "@/features/watch/pairing.store"
import { resetWatchSession } from "@/features/watch/store"
import { usePlanPreferences, useTrainingWeights } from "@/features/workout"
import { writeWorkout } from "@/features/workout/api/workout-api"
import { RoutineScreen } from "@/features/workout/screens/routine-screen"
import { SessionScreen } from "@/features/workout/screens/session-screen"
import {
  clearSessionDraft,
  readSessionDraft,
  writeSessionDraft,
} from "@/features/workout/store/session-draft.store"
import { useWorkoutLog } from "@/features/workout/store/workout-log.store"
import { repTargetKey, routineOn, type PlanInput } from "@/features/workout/utils/routines"
import { planNow, useDemoClock } from "@/lib/time/demo-clock"

jest.mock("expo-router", () => ({
  router: { push: jest.fn(), back: jest.fn(), dismissTo: jest.fn() },
  useLocalSearchParams: jest.fn(),
}))
jest.mock("expo-router/react-navigation", () => ({ usePreventRemove: jest.fn(() => jest.fn()) }))
jest.mock("@/features/auth", () => ({
  ...jest.requireActual("@/features/auth"),
  useAuth: jest.fn(),
}))
jest.mock("@/features/workout/api/workout-api", () => ({ writeWorkout: jest.fn() }))
jest.mock("@/lib/api/client", () => ({
  ...jest.requireActual("@/lib/api/client"),
  apiRequest: jest.fn().mockResolvedValue({ exercises: [] }),
}))
jest.mock("@/features/health", () => ({
  ...jest.requireActual("@/features/health"),
  useHealth: jest.fn(),
  writeWorkoutToDeviceHealth: jest.fn(),
}))
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}))
jest.mock("@/features/workout/store/session-draft.store", () => ({
  readSessionDraft: jest.fn().mockResolvedValue(null),
  writeSessionDraft: jest.fn().mockResolvedValue(undefined),
  clearSessionDraft: jest.fn().mockResolvedValue(undefined),
}))

const input: PlanInput = {
  sessions: 3,
  minutes: 45,
  goal: "Maintain",
  injuries: [],
  likes: [],
  dislikes: [],
  emphasis: "Balanced",
  experience: "Regular",
}
const shift = (date: Date, days: number) => {
  const shifted = new Date(date)
  shifted.setDate(date.getDate() + days)
  return shifted
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(useAuth).mockReturnValue({ user: { id: "user-1" } } as never)
  jest.mocked(writeWorkout).mockResolvedValue({} as never)
  jest.mocked(writeWorkoutToDeviceHealth).mockResolvedValue()
  useHealthPrefs.setState({ syncWorkouts: false })
  jest.mocked(useHealth).mockReturnValue({
    sex: "Male",
    weightKg: 70,
    plan: { goal: "Maintain", sessions: 3, activity: "Moderate", targetWeightKg: null },
  } as never)
  useInjuries.setState({ injuries: [] })
  usePlanPreferences.setState({
    minutes: 45,
    likes: [],
    dislikes: [],
    emphasis: null,
    experience: "Regular",
    repTargets: {},
    routineOwner: null,
    customRoutines: {},
    routineStorageError: null,
  })
  useTrainingWeights.setState({ level: null, custom: {} })
  useWorkoutLog.setState({ finished: [] })
  resetWatchSession()
  useWatchStore.setState({ remoteSeq: 0, outbox: 0, status: "off" })
  usePairing.setState({ enabled: false, name: "" })
  useDemoClock.setState({ offsetDays: (8 - new Date().getDay()) % 7 })
  jest.mocked(useLocalSearchParams).mockReturnValue({ date: dateKey(planNow()) })
  jest.mocked(readSessionDraft).mockResolvedValue(null)
})

/** Done set needs at least one rep, so a set still at 0 gets one first. */
async function logSet(view: Awaited<ReturnType<typeof render>>) {
  const button = await view.findByRole("button", { name: "Done set" })
  if (button.props.accessibilityState?.disabled)
    await fireEvent.press(view.queryByLabelText("More reps") ?? view.getByLabelText("More seconds"))
  await fireEvent.press(view.getByText("Done set"))
}

afterEach(() => jest.useRealTimers())

test("native removal prompts before discarding logged sets", async () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  const screen = await render(
    <QueryClientProvider client={queryClient}>
      <SessionScreen />
    </QueryClientProvider>,
  )
  await logSet(screen)
  const [blocked, onRemove] = jest.mocked(usePreventRemove).mock.lastCall!
  expect(blocked).toBe(true)
  const repeat = jest.fn()
  await act(async () => onRemove?.({ repeat, data: { action: { type: "GO_BACK" } } }))
  expect(screen.getByText("Leave workout?")).toBeTruthy()
  await fireEvent.press(screen.getByText("Keep going"))
  expect(repeat).not.toHaveBeenCalled()
  await act(async () => onRemove?.({ repeat, data: { action: { type: "GO_BACK" } } }))
  await fireEvent.press(screen.getAllByText("Leave").at(-1)!)
  expect(repeat).toHaveBeenCalledTimes(1)
})

test("routines carry sets, rest by goal and kept rep targets", () => {
  const monday = planNow()
  const routine = routineOn(monday, input)
  const first = routine.exercises[0]!
  expect(first.rest).toBe(105)
  expect(first.prescription).toBe(`${first.sets}x8–12`)

  const kept = routineOn(monday, {
    ...input,
    repTargets: { [repTargetKey(routine.name, first.key)]: 11 },
  })
  expect(kept.exercises[0]).toMatchObject({ reps: 11, prescription: `${first.sets}x11` })
})

test("routine detail lists the exercises and starts the workout", async () => {
  const routine = routineOn(planNow(), input)
  const screen = await render(<RoutineScreen />)
  expect(screen.getByText(routine.name)).toBeTruthy()
  expect(screen.getByText(routine.exercises[0]!.name)).toBeTruthy()

  await fireEvent.press(screen.getByText("Start workout"))
  expect(router.push).toHaveBeenCalledWith(`/session?date=${dateKey(planNow())}`)
})

test("warns before full body on two days in a row", async () => {
  useWorkoutLog.setState({
    finished: [{ date: dateKey(shift(planNow(), -1)), routine: "Full Body B" }],
  })
  const screen = await render(<RoutineScreen />)
  await fireEvent.press(screen.getByText("Start workout"))
  expect(screen.getByText("Full body two days in a row?")).toBeTruthy()
  expect(router.push).not.toHaveBeenCalled()

  await fireEvent.press(screen.getByText("Start anyway"))
  expect(router.push).toHaveBeenCalledWith(`/session?date=${dateKey(planNow())}`)
})

test("runs set by set with rest, then sums up and keeps the new reps", async () => {
  jest.useFakeTimers()
  const routine = routineOn(planNow(), input)
  const first = routine.exercises[0]!
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const screen = await render(
    <QueryClientProvider client={queryClient}>
      <SessionScreen />
    </QueryClientProvider>,
  )
  await screen.findByRole("header", { name: first.name })

  expect(screen.getByRole("header", { name: first.name })).toBeTruthy()
  expect(screen.getByText(new RegExp(`^Set 1 of ${first.sets}`))).toBeTruthy()
  for (let rep = 0; rep < first.reps + 1; rep++)
    await fireEvent.press(screen.getByLabelText("More reps"))
  await logSet(screen)

  expect(screen.getByLabelText("Rest, 1:45 left")).toBeTruthy()
  await fireEvent.press(screen.getByLabelText("Add 15 seconds"))
  expect(screen.getByLabelText("Rest, 2:00 left")).toBeTruthy()
  await act(async () => {
    jest.advanceTimersByTime(121_000)
  })
  expect(screen.getByText(new RegExp(`^Set 2 of ${first.sets}`))).toBeTruthy()
  expect(screen.getByLabelText("0 reps")).toBeTruthy()

  for (let guard = 0; guard < 40 && !screen.queryByText("Great work!"); guard++) {
    if (screen.queryByText("Skip rest")) await fireEvent.press(screen.getByText("Skip rest"))
    else await logSet(screen)
  }

  expect(screen.getByText("Great work!")).toBeTruthy()
  expect(screen.getByText(String(routine.exercises.length))).toBeTruthy()
  expect(screen.getByText(String(routine.sets))).toBeTruthy()
  expect(screen.getByText("Use these reps next time")).toBeTruthy()
  jest.mocked(writeWorkout).mockRejectedValueOnce(new Error("Network unavailable"))
  await fireEvent.press(screen.getByText("Save workout"))
  expect(screen.getByRole("alert")).toBeTruthy()
  expect(router.dismissTo).not.toHaveBeenCalled()
  const firstAttempt = jest.mocked(writeWorkout).mock.calls[0]![0]

  await fireEvent.press(screen.getByText("Save workout"))
  expect(jest.mocked(writeWorkout).mock.calls[1]![0]).toEqual(firstAttempt)
  expect(writeWorkout).toHaveBeenCalledWith(
    expect.objectContaining({
      path: "/workouts/completed",
      body: expect.objectContaining({
        sets: expect.arrayContaining([
          expect.objectContaining({
            exerciseId: first.key,
            userConfirmedReps: first.reps + 1,
            weightKg: expect.any(Number),
          }),
        ]),
      }),
    }),
  )
  // Later sets logged 1 rep, so the target drops, but by no more than 2 in one workout.
  expect(usePlanPreferences.getState().repTargets).toEqual(
    expect.objectContaining({
      [repTargetKey(routine.name, first.key)]: first.reps - 2,
    }),
  )
  expect(useWorkoutLog.getState().finished).toEqual([
    { date: dateKey(planNow()), routine: routine.name },
  ])
  expect(router.dismissTo).toHaveBeenCalledWith("/workout")
})

test("asks before finishing with sets left, and sums up only what was trained", async () => {
  const routine = routineOn(planNow(), input)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const screen = await render(
    <QueryClientProvider client={queryClient}>
      <SessionScreen />
    </QueryClientProvider>,
  )
  await screen.findByRole("header", { name: routine.exercises[0]!.name })
  await logSet(screen)

  await fireEvent.press(screen.getByText("Finish"))
  expect(screen.getByText("Finish workout?")).toBeTruthy()
  await fireEvent.press(screen.getByText("Keep going"))
  expect(screen.queryByText("Finish workout?")).toBeNull()
  expect(screen.queryByText("Workout saved")).toBeNull()

  await fireEvent.press(screen.getByText("Finish"))
  await fireEvent.press(screen.getAllByText("Finish").at(-1)!)
  expect(screen.getByText("Workout saved")).toBeTruthy()
  expect(
    screen.getByText(`You trained 1 of ${routine.exercises.length} exercises in ${routine.name}.`),
  ).toBeTruthy()
  await screen.unmount()
  queryClient.clear()
})

test("autosaves progress after each set without leaving", async () => {
  const routine = routineOn(planNow(), input)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const screen = await render(
    <QueryClientProvider client={queryClient}>
      <SessionScreen />
    </QueryClientProvider>,
  )
  await screen.findByRole("header", { name: routine.exercises[0]!.name })
  expect(writeSessionDraft).toHaveBeenLastCalledWith(expect.objectContaining({ position: 0 }))

  await logSet(screen)
  expect(writeSessionDraft).toHaveBeenLastCalledWith(
    expect.objectContaining({
      position: 1,
      logged: expect.arrayContaining([
        expect.arrayContaining([expect.objectContaining({ reps: expect.any(Number) })]),
      ]),
    }),
  )
  await screen.unmount()
  queryClient.clear()
})

test("prompts to resume a draft left on a previous day", async () => {
  const routine = routineOn(planNow(), input)
  jest.mocked(readSessionDraft).mockResolvedValue({
    userId: "user-1",
    date: dateKey(shift(planNow(), -14)),
    routineName: routine.name,
    position: 1,
    weights: routine.exercises.map(() => 50),
    logged: routine.exercises.map((ex) => Array.from({ length: ex.sets }, () => undefined)),
    startedAt: Date.now() - 86_400_000,
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const screen = await render(
    <QueryClientProvider client={queryClient}>
      <SessionScreen />
    </QueryClientProvider>,
  )
  await screen.findByText("Resume previous session?")
  await fireEvent.press(screen.getByText("Continue"))
  expect(screen.getByText(new RegExp(`^Set 2 of ${routine.exercises[0]!.sets}`))).toBeTruthy()
  await screen.unmount()
  queryClient.clear()
})

test("restores the in-progress set after an exit", async () => {
  const routine = routineOn(planNow(), input)
  const first = routine.exercises[0]!
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const screen = await render(
    <QueryClientProvider client={queryClient}>
      <SessionScreen />
    </QueryClientProvider>,
  )
  await screen.findByRole("header", { name: first.name })
  await logSet(screen)
  await fireEvent.press(screen.getByText("Skip rest"))
  await fireEvent.press(screen.getByLabelText("More reps"))
  // Whatever the last autosave wrote is what a relaunch would read back.
  const saved = jest.mocked(writeSessionDraft).mock.calls.at(-1)![0]
  await screen.unmount()

  jest.mocked(readSessionDraft).mockResolvedValue(saved)
  const relaunched = await render(
    <QueryClientProvider client={queryClient}>
      <SessionScreen />
    </QueryClientProvider>,
  )
  await relaunched.findByText("Resume previous session?")
  await fireEvent.press(relaunched.getByText("Continue"))
  expect(relaunched.getByText(new RegExp(`^Set 2 of ${first.sets}`))).toBeTruthy()
  expect(relaunched.getByLabelText("1 rep")).toBeTruthy()
  await relaunched.unmount()
  queryClient.clear()
})

test("offers a draft from another routine and restores its exercises", async () => {
  const routine = routineOn(planNow(), input)
  const snapshot = { ...routine.exercises[0]!, name: "Snapshot Squat" }
  jest.mocked(readSessionDraft).mockResolvedValue({
    userId: "user-1",
    date: dateKey(shift(planNow(), -1)),
    routineName: "Leg Day",
    position: 1,
    weights: [60],
    logged: [Array.from({ length: snapshot.sets }, () => undefined)],
    reps: 9,
    skipped: [],
    exercises: [snapshot],
    startedAt: Date.now() - 86_400_000,
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const screen = await render(
    <QueryClientProvider client={queryClient}>
      <SessionScreen />
    </QueryClientProvider>,
  )
  await screen.findByText(/You left "Leg Day"/)
  await fireEvent.press(screen.getByText("Continue"))
  expect(screen.getByRole("header", { name: "Snapshot Squat" })).toBeTruthy()
  expect(screen.getByText(new RegExp(`^Set 2 of ${snapshot.sets}`))).toBeTruthy()
  expect(jest.mocked(writeSessionDraft).mock.calls.at(-1)![0]).toMatchObject({
    routineName: "Leg Day",
    position: 1,
    reps: 9,
  })
  await screen.unmount()
  queryClient.clear()
})

test("prompts to resume when a matching draft exists", async () => {
  const routine = routineOn(planNow(), input)
  jest.mocked(readSessionDraft).mockResolvedValue({
    userId: "user-1",
    date: dateKey(planNow()),
    routineName: routine.name,
    position: 1,
    weights: routine.exercises.map(() => 50),
    logged: routine.exercises.map((ex) => Array.from({ length: ex.sets }, () => undefined)),
    startedAt: Date.now() - 60_000,
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const screen = await render(
    <QueryClientProvider client={queryClient}>
      <SessionScreen />
    </QueryClientProvider>,
  )
  await screen.findByText("Resume previous session?")
  expect(screen.getByText("Continue")).toBeTruthy()
  expect(screen.getByText("New cycle")).toBeTruthy()
  await screen.unmount()
  queryClient.clear()
})

test("continues from draft position on resume", async () => {
  const routine = routineOn(planNow(), input)
  jest.mocked(readSessionDraft).mockResolvedValue({
    userId: "user-1",
    date: dateKey(planNow()),
    routineName: routine.name,
    position: 1,
    weights: routine.exercises.map(() => 50),
    logged: routine.exercises.map((ex) => Array.from({ length: ex.sets }, () => undefined)),
    startedAt: Date.now() - 60_000,
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const screen = await render(
    <QueryClientProvider client={queryClient}>
      <SessionScreen />
    </QueryClientProvider>,
  )
  await screen.findByText("Resume previous session?")
  await fireEvent.press(screen.getByText("Continue"))
  expect(screen.queryByText("Resume previous session?")).toBeNull()
  expect(clearSessionDraft).not.toHaveBeenCalled()
  await screen.unmount()
  queryClient.clear()
})

test("starts a new cycle and clears the draft", async () => {
  const routine = routineOn(planNow(), input)
  jest.mocked(readSessionDraft).mockResolvedValue({
    userId: "user-1",
    date: dateKey(planNow()),
    routineName: routine.name,
    position: 1,
    weights: routine.exercises.map(() => 50),
    logged: routine.exercises.map((ex) => Array.from({ length: ex.sets }, () => undefined)),
    startedAt: Date.now() - 60_000,
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const screen = await render(
    <QueryClientProvider client={queryClient}>
      <SessionScreen />
    </QueryClientProvider>,
  )
  await screen.findByText("Resume previous session?")
  await fireEvent.press(screen.getByText("New cycle"))
  expect(clearSessionDraft).toHaveBeenCalledWith("user-1")
  expect(screen.queryByText("Resume previous session?")).toBeNull()
  await screen.unmount()
  queryClient.clear()
})

test("logs only the reps done, and starts a new cycle at 0", async () => {
  const routine = routineOn(planNow(), input)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = () => (
    <QueryClientProvider client={queryClient}>
      <SessionScreen />
    </QueryClientProvider>
  )
  const screen = await render(view())
  await screen.findByRole("header", { name: routine.exercises[0]!.name })
  expect(screen.getByLabelText("0 reps")).toBeTruthy()
  await logSet(screen)
  await fireEvent.press(screen.getByText("Skip rest"))
  expect(screen.getByLabelText("0 reps")).toBeTruthy()
  for (let rep = 0; rep < 12; rep++) await fireEvent.press(screen.getByLabelText("More reps"))
  await logSet(screen)
  const saved = jest.mocked(writeSessionDraft).mock.calls.at(-1)![0]
  expect(saved.logged[0]!.slice(0, 2).map((set) => set?.reps)).toEqual([1, 12])
  await screen.unmount()

  jest.mocked(readSessionDraft).mockResolvedValue(saved)
  const relaunched = await render(view())
  await fireEvent.press(await relaunched.findByText("New cycle"))
  expect(await relaunched.findByText(new RegExp(`^Set 1 of`))).toBeTruthy()
  expect(relaunched.getByLabelText("0 reps")).toBeTruthy()
  await relaunched.unmount()
  queryClient.clear()
})

test("resumes an unsaved summary with the same save ID, then clears the draft", async () => {
  jest.useFakeTimers()
  const routine = routineOn(planNow(), input)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const screen = await render(
    <QueryClientProvider client={queryClient}>
      <SessionScreen />
    </QueryClientProvider>,
  )
  await screen.findByRole("header", { name: routine.exercises[0]!.name })

  for (let guard = 0; guard < 40 && !screen.queryByText("Great work!"); guard++) {
    if (screen.queryByText("Skip rest")) await fireEvent.press(screen.getByText("Skip rest"))
    else await logSet(screen)
  }
  expect(screen.getByText("Great work!")).toBeTruthy()
  const saved = jest.mocked(writeSessionDraft).mock.calls.at(-1)![0]
  expect(saved.finishedAt).toEqual(expect.any(Number))
  await screen.unmount()
  jest.mocked(readSessionDraft).mockResolvedValue({
    ...saved,
    saveId: "fca91001-2157-4413-b07a-89c8a1e89813",
  })
  const relaunched = await render(
    <QueryClientProvider client={queryClient}>
      <SessionScreen />
    </QueryClientProvider>,
  )
  await relaunched.findByText("Resume previous session?")
  await fireEvent.press(relaunched.getByText("Continue"))
  expect(relaunched.getByText("Great work!")).toBeTruthy()
  await act(async () => {
    await fireEvent.press(relaunched.getByText("Save workout"))
  })
  expect(writeWorkout).toHaveBeenCalledWith(
    expect.objectContaining({
      body: expect.objectContaining({
        id: "fca91001-2157-4413-b07a-89c8a1e89813",
        completedAt: new Date(saved.finishedAt!).toISOString(),
      }),
    }),
  )
  expect(clearSessionDraft).toHaveBeenCalledWith("user-1")
  await relaunched.unmount()
  queryClient.clear()
})

test("continues a workout started on the watch and follows its sets", async () => {
  const routine = routineOn(planNow(), input)
  const [first] = routine.exercises
  const shared = {
    id: "from-watch",
    rev: 1,
    plan: routine.name,
    status: "active" as const,
    at: Date.now(),
    end: 0,
    pos: 1,
    rest: 0,
    log: [[0, 0, 7, 1, 30] as SetEntry],
    skip: [],
  }
  useWatchStore.setState({ routine })
  useWatchStore.getState().receive(shared)
  jest.mocked(useLocalSearchParams).mockReturnValue({ watch: "1" })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const screen = await render(
    <QueryClientProvider client={queryClient}>
      <SessionScreen />
    </QueryClientProvider>,
  )
  expect(await screen.findByText(new RegExp(`Set 2 of ${first!.sets}`))).toBeTruthy()

  await act(async () =>
    useWatchStore.getState().receive({
      ...shared,
      rev: 2,
      pos: 2,
      rest: 60_000,
      log: [...shared.log, [0, 1, 9, 1, 90] as SetEntry],
    }),
  )
  expect(screen.getByText("Skip rest")).toBeTruthy()

  // A change made here goes back with a newer revision and keeps the watch's sets.
  await fireEvent.press(screen.getByText("Skip rest"))
  const sent = useWatchStore.getState().session!
  expect(sent).toMatchObject({ id: "from-watch", pos: 2, rest: 0 })
  expect(sent.rev).toBeGreaterThan(2)
  expect(sent.log).toHaveLength(2)
  await screen.unmount()
  queryClient.clear()
})

test("offers to continue or restart a cycle trained on the watch", async () => {
  const routine = routineOn(planNow(), input)
  useWatchStore.setState({ routine })
  useWatchStore.getState().receive({
    id: "from-watch",
    rev: 1,
    plan: routine.name,
    status: "active",
    at: Date.now(),
    end: 0,
    pos: 1,
    rest: 0,
    log: [[0, 0, 7, 1, 30]],
    skip: [],
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const screen = await render(
    <QueryClientProvider client={queryClient}>
      <SessionScreen />
    </QueryClientProvider>,
  )
  await fireEvent.press(await screen.findByText("New cycle"))
  expect(await screen.findByText(new RegExp(`Set 1 of ${routine.exercises[0]!.sets}`))).toBeTruthy()
  const sent = useWatchStore.getState().session!
  expect(sent.id).not.toBe("from-watch")
  expect(sent).toMatchObject({ status: "active", pos: 0, log: [] })
  await screen.unmount()
  queryClient.clear()
})

test("offers to continue a workout left here, and the watch's late copy does not dismiss it", async () => {
  const routine = routineOn(planNow(), input)
  const left = {
    id: "left-here",
    rev: 3,
    plan: routine.name,
    status: "left" as const,
    at: Date.now(),
    end: Date.now(),
    pos: 1,
    rest: 0,
    log: [[0, 0, 7, 1, 30] as SetEntry],
    skip: [],
  }
  useWatchStore.setState({ routine })
  useWatchStore.getState().receive(left)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const screen = await render(
    <QueryClientProvider client={queryClient}>
      <SessionScreen />
    </QueryClientProvider>,
  )
  expect(await screen.findByText("New cycle")).toBeTruthy()

  await act(async () =>
    useWatchStore
      .getState()
      .receive({ ...left, rev: 4, log: [...left.log, [0, 1, 5, 1, 60] as SetEntry] }),
  )
  expect(screen.getByText("New cycle")).toBeTruthy()
  expect(useWatchStore.getState().session!.status).toBe("left")
  await screen.unmount()
  queryClient.clear()
})

test("saves a workout the wearer finished with Done on the watch, once", async () => {
  const routine = routineOn(planNow(), input)
  useWatchStore.setState({ routine })
  useWatchStore.getState().receive({
    id: "from-watch",
    rev: 4,
    plan: routine.name,
    status: "saved",
    at: Date.now() - 60_000,
    end: Date.now() - 1000,
    pos: 1,
    rest: 0,
    log: [[0, 0, 7, 1, 30]],
    skip: [],
  })
  jest.mocked(useLocalSearchParams).mockReturnValue({ watch: "1" })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const screen = await render(
    <QueryClientProvider client={queryClient}>
      <SessionScreen />
    </QueryClientProvider>,
  )
  await act(async () => {})
  expect(writeWorkout).toHaveBeenCalledTimes(1)
  expect(jest.mocked(writeWorkout).mock.calls[0]![0]).toMatchObject({
    body: { id: "from-watch", sets: [expect.objectContaining({ userConfirmedReps: 7 })] },
  })
  expect(useWatchStore.getState().session!.status).toBe("closed")
  expect(router.back).toHaveBeenCalled()
  await screen.unmount()
  queryClient.clear()
})

test("does not save the workout open here when another one is saved on the watch", async () => {
  const { screen, close } = await openWatchWorkout()
  const { routine } = useWatchStore.getState()
  await act(async () =>
    useWatchStore.getState().receive({
      id: "another",
      rev: 9,
      plan: `${routine!.name} B`,
      status: "saved",
      at: Date.now() + 1000,
      end: Date.now() + 2000,
      pos: 0,
      rest: 0,
      log: [[0, 0, 7, 1, 30]],
      skip: [],
    }),
  )
  expect(writeWorkout).not.toHaveBeenCalled()
  // Saving would also have closed this screen.
  expect(router.back).not.toHaveBeenCalled()
  expect(screen.getByText("Done set")).toBeTruthy()
  await close()
})

async function openWatchWorkout() {
  const routine = routineOn(planNow(), input)
  usePairing.setState({ enabled: true, name: "HUAWEI WATCH 5" })
  useWatchStore.setState({ routine, status: "connected" })
  useWatchStore.getState().receive({
    id: "from-watch",
    rev: 1,
    plan: routine.name,
    status: "active",
    at: Date.now(),
    end: 0,
    pos: 0,
    rest: 0,
    log: [],
    skip: [],
  })
  jest.mocked(useLocalSearchParams).mockReturnValue({ watch: "1" })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const screen = await render(
    <QueryClientProvider client={queryClient}>
      <SessionScreen />
    </QueryClientProvider>,
  )
  const first = routine.exercises[0]!
  await screen.findByRole("header", { name: first.name })
  const close = async () => {
    await screen.unmount()
    queryClient.clear()
  }
  return { screen, first, close }
}

const watchLive = { id: "from-watch", pos: 0, reps: 0, auto: true, counted: 0, edits: 0 }

test("follows the reps the watch counts, and keeps a count changed here", async () => {
  const { screen, close } = await openWatchWorkout()
  expect(screen.getByText("HUAWEI WATCH 5")).toBeTruthy()
  const live = { ...watchLive, manual: false }

  // A watch that is not counting from the wrist is not the source of the count.
  await act(async () => useWatchStore.setState({ live: { ...live, auto: false } }))
  expect(screen.getByLabelText("0 reps")).toBeTruthy()
  expect(screen.queryByLabelText("Live from your watch")).toBeNull()
  await act(async () => useWatchStore.setState({ live }))
  expect(screen.getByLabelText("0 reps")).toBeTruthy()
  expect(screen.getByLabelText("Live from your watch")).toBeTruthy()
  expect(screen.getByText("Start moving. Your watch counts each rep.")).toBeTruthy()

  await act(async () => useWatchStore.setState({ live: { ...live, reps: 3, counted: 3 } }))
  expect(screen.getByLabelText("3 reps")).toBeTruthy()
  expect(screen.getByText("Counted from your wrist")).toBeTruthy()

  // A count changed here is what is logged, on the watch too; the wrist's count is offered.
  await fireEvent.press(screen.getByLabelText("More reps"))
  expect(useWatchStore.getState().edit).toMatchObject({ pos: 0, reps: 4, edits: 1, manual: true })
  await act(async () => useWatchStore.setState({ live: { ...live, reps: 5, counted: 5 } }))
  expect(screen.getByLabelText("4 reps")).toBeTruthy()
  // The watch took the edit, and its wrist counts on beside it.
  await act(async () =>
    useWatchStore.setState({ live: { ...live, reps: 4, counted: 6, edits: 1, manual: true } }),
  )
  expect(screen.getByLabelText("4 reps")).toBeTruthy()
  expect(screen.queryByLabelText("Live from your watch")).toBeNull()
  await fireEvent.press(screen.getByLabelText("Use the count from your wrist, 6 reps"))
  expect(screen.getByLabelText("6 reps")).toBeTruthy()
  expect(useWatchStore.getState().edit).toMatchObject({ reps: 6, edits: 2, manual: false })
  // Back on the wrist's count, each counted rep shows again.
  await act(async () => useWatchStore.setState({ live: { ...live, reps: 7, counted: 7 } }))
  expect(screen.getByLabelText("7 reps")).toBeTruthy()

  // A count for another set is not this one's.
  await act(async () => useWatchStore.setState({ live: { ...live, pos: 3, reps: 9, counted: 9 } }))
  expect(screen.getByLabelText("7 reps")).toBeTruthy()

  await logSet(screen)
  expect(useWatchStore.getState().session!.log).toEqual([
    [0, 0, 7, SOURCE.SHOWN, expect.any(Number)],
  ])
  await close()
})

test("takes a count changed on the watch, and the latest edit on either device wins", async () => {
  const { screen, close } = await openWatchWorkout()
  const live = { ...watchLive, auto: true, manual: true }

  await act(async () =>
    useWatchStore.setState({ live: { ...live, reps: 8, counted: 6, edits: 1 } }),
  )
  expect(screen.getByLabelText("8 reps")).toBeTruthy()
  expect(screen.getByText("Use wrist count - 6")).toBeTruthy()
  // The wrist counting on does not move a count set by hand.
  await act(async () =>
    useWatchStore.setState({ live: { ...live, reps: 8, counted: 8, edits: 1 } }),
  )
  expect(screen.getByLabelText("8 reps")).toBeTruthy()
  expect(screen.getByText("Changed on your watch")).toBeTruthy()

  // An edit here after the watch's goes to the watch, and holds until the watch has it.
  await fireEvent.press(screen.getByLabelText("Fewer reps"))
  expect(useWatchStore.getState().edit).toMatchObject({ reps: 7, edits: 2, manual: true })
  await act(async () =>
    useWatchStore.setState({ live: { ...live, reps: 8, counted: 9, edits: 1 } }),
  )
  expect(screen.getByLabelText("7 reps")).toBeTruthy()
  // A later edit on the watch wins again.
  await act(async () =>
    useWatchStore.setState({ live: { ...live, reps: 10, counted: 9, edits: 3 } }),
  )
  expect(screen.getByLabelText("10 reps")).toBeTruthy()

  await logSet(screen)
  expect(useWatchStore.getState().session!.log).toEqual([
    [0, 0, 10, SOURCE.HAND, expect.any(Number)],
  ])
  await close()
})

test("keeps a count changed here when the watch moves past the set", async () => {
  const { screen, close } = await openWatchWorkout()
  await fireEvent.press(screen.getByLabelText("More reps"))

  // The link was down: the watch finished this set with its own count and moved on.
  const behind = useWatchStore.getState().session!
  await act(async () =>
    useWatchStore.getState().receive({
      ...behind,
      rev: behind.rev + 1,
      pos: 1,
      log: [[0, 0, 6, SOURCE.WRIST, 40]],
    }),
  )
  expect(useWatchStore.getState().session!.log).toEqual([
    [0, 0, 1, SOURCE.HAND, expect.any(Number)],
  ])
  await close()
})

test("warns when the watch drops during a workout", async () => {
  const { screen, close } = await openWatchWorkout()
  const warning = "Watch disconnected. Check your rep count before Done set."
  expect(screen.queryByText(warning)).toBeNull()
  await act(async () => useWatchStore.setState({ status: "searching", lost: "from-watch" }))
  expect(screen.getByText(warning)).toBeTruthy()
  await close()
})

test("asks whether to save a workout the watch brings back", async () => {
  const { screen, close } = await openWatchWorkout()
  await logSet(screen)
  expect(screen.queryByText("Save watch workout?")).toBeNull()

  await act(async () => useWatchStore.setState({ recovered: "from-watch" }))
  expect(screen.getByText("Save watch workout?")).toBeTruthy()
  await fireEvent.press(screen.getByText("Keep going"))
  expect(screen.queryByText("Save watch workout?")).toBeNull()

  await act(async () => useWatchStore.setState({ recovered: "from-watch" }))
  await fireEvent.press(screen.getByText("Save"))
  await fireEvent.press(screen.getByText("Save workout"))
  expect(writeWorkout).toHaveBeenCalledTimes(1)
  await close()
})

test("a saved workout goes to the health app with the watch's heart rate, when sync is on", async () => {
  jest.mocked(useAuth).mockReturnValue({
    user: { id: "user-1", currentWeightKg: 80, birthDate: "1996-01-01", gender: "male" },
  } as never)
  const routine = routineOn(planNow(), input)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const screen = await render(
    <QueryClientProvider client={queryClient}>
      <SessionScreen />
    </QueryClientProvider>,
  )
  await screen.findByRole("header", { name: routine.exercises[0]!.name })
  await fireEvent.press(screen.getByLabelText("More reps"))
  await logSet(screen)
  await fireEvent.press(screen.getByText("Finish"))
  await fireEvent.press(screen.getAllByText("Finish").at(-1)!)

  // Readings for this workout, and some for another, arrive before the save.
  const saveId = jest.mocked(writeSessionDraft).mock.calls.at(-1)![0].saveId!
  const at = Date.now()
  const { receiveHeartRate } = useWatchStore.getState()
  receiveHeartRate({ id: "other", bpm: [99], at: [at], high: false, limit: 180 })
  receiveHeartRate({ id: saveId, bpm: [140, 150], at: [at, at + 1000], high: false, limit: 180 })
  useHealthPrefs.setState({ syncWorkouts: true })

  await fireEvent.press(screen.getByText("Save workout"))
  // The record keeps the watch's average and highest heart rate, not the other workout's.
  expect(writeWorkout).toHaveBeenCalledWith(
    expect.objectContaining({
      body: expect.objectContaining({ avgHeartRateBpm: 145, maxHeartRateBpm: 150 }),
    }),
  )
  expect(writeWorkoutToDeviceHealth).toHaveBeenCalledWith(
    expect.objectContaining({
      id: saveId,
      userId: "user-1",
      title: routine.name,
      // Worked out from the weight, age and sex in the profile, and the readings.
      activeKcal: expect.any(Number),
      heartRate: [
        [at, 140],
        [at + 1000, 150],
      ],
    }),
  )
  await screen.unmount()
  queryClient.clear()
})

test("a workout is not sent to the health app with sync off, nor when the save fails", async () => {
  const routine = routineOn(planNow(), input)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const screen = await render(
    <QueryClientProvider client={queryClient}>
      <SessionScreen />
    </QueryClientProvider>,
  )
  await screen.findByRole("header", { name: routine.exercises[0]!.name })
  await logSet(screen)
  await fireEvent.press(screen.getByText("Finish"))
  await fireEvent.press(screen.getAllByText("Finish").at(-1)!)

  useHealthPrefs.setState({ syncWorkouts: true })
  jest.mocked(writeWorkout).mockRejectedValueOnce(new Error("Server error"))
  await fireEvent.press(screen.getByText("Save workout"))
  expect(writeWorkoutToDeviceHealth).not.toHaveBeenCalled()

  useHealthPrefs.setState({ syncWorkouts: false })
  await fireEvent.press(screen.getByText("Save workout"))
  expect(writeWorkout).toHaveBeenCalledTimes(2)
  expect(writeWorkoutToDeviceHealth).not.toHaveBeenCalled()
  await screen.unmount()
  queryClient.clear()
})
