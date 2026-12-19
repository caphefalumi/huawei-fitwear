import { test } from "@e2e-dev/mobile"

import {
  byId,
  byText,
  enter,
  isoDay,
  launchClean,
  maybeVisible,
  openSignIn,
  pause,
  scrollTo,
  signIn,
  swipeRowLeft,
  tapAcrossModal,
  waitHidden,
  waitVisible,
  type Ui,
} from "./support"

// Walks the "Automated Workout" user journeys and attaches a screenshot of each step
// to the run's artifacts. On the shared account it saves one workout (removed by the
// CI cleanup) and logs a current and target weight (kept). Injuries and exercise
// preferences stay on the device and go with the next clean launch.

/**
 * Adds a week of past workouts so the progress bars and history have something to
 * show. The CI cleanup removes every session created during the run.
 */
async function seedWeek() {
  // The backend the APK was built against, which is also the one the cleanup covers.
  // No fallback: seeding any other backend would leave the workouts there.
  const api = process.env.E2E_API_URL?.replace(/\/$/, "")
  if (!api) throw new Error("seedWeek: E2E_API_URL is not set")
  let token = ""
  const post = async (path: string, body: object) => {
    const response = await fetch(`${api}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    })
    if (!response.ok) throw new Error(`seedWeek: ${path} returned ${response.status}`)
    return (await response.json()) as { session: { token: string } }
  }
  const signedIn = await post("/auth/sign-in", {
    email: process.env.E2E_TEST_EMAIL,
    password: process.env.E2E_TEST_PASSWORD,
  })
  token = signedIn.session.token
  // [days ago, minutes]
  for (const [ago, minutes] of [
    [5, 52],
    [4, 74],
    [2, 61],
    [1, 85],
  ] as const) {
    const startedAt = new Date(Date.now() - ago * 24 * 60 * 60 * 1000)
    await post("/workouts/completed", {
      id: `e2e-planner-${Date.now()}-${ago}`,
      sessionTitle: "Push",
      workoutSplit: "Push",
      startedAt: startedAt.toISOString(),
      completedAt: new Date(startedAt.getTime() + minutes * 60 * 1000).toISOString(),
      sets: ["bench-press", "incline-dumbbell-press", "lateral-raise"].flatMap(
        (exerciseId, exercise) =>
          [12, 10, 9].map((reps, set) => ({
            exerciseId,
            setIndex: exercise * 3 + set + 1,
            weightKg: [40, 16, 7.5][exercise],
            targetReps: 10,
            userConfirmedReps: reps,
          })),
      ),
    })
  }
}

async function start(ui: Ui) {
  await launchClean(ui)
  await openSignIn(ui.screen)
  await signIn(ui)
}

async function shot({ app }: Ui, name: string) {
  // Let entrances and image loading finish.
  await pause(3000)
  await app.screenshot(name)
}

async function openWorkout(ui: Ui) {
  await start(ui)
  await byId(ui.screen, "tab-workout").tap()
  await waitVisible(byText(ui.screen, "Workout plan"), 20000)
}

async function press({ screen }: Ui, text: string | RegExp) {
  await scrollTo(screen, byText(screen, text), "down")
  await tapAcrossModal(byText(screen, text))
}

const tags = { tags: ["e2e", "planner"] }

test("1 browses exercises", tags, async ({ app, device, screen }) => {
  const ui = { app, device, screen }
  await openWorkout(ui)
  await shot(ui, "1a-workout-plan")
  await press(ui, /^Chest$/)
  await waitVisible(byText(screen, /Tap one to see how it's done/), 20000)
  await shot(ui, "1b-chest-exercises")
  await press(ui, /^Bench press$/)
  await waitVisible(byText(screen, "Technique guide"), 20000)
  await pause(3000)
  await shot(ui, "1c-exercise-guide")
})

test("2 does a workout", tags, async ({ app, device, screen }) => {
  const ui = { app, device, screen }
  await openWorkout(ui)
  // Rest days have nothing to start, so skip to a routine that has exercises.
  await press(ui, /^(Current|Next) routine, (?!Rest day)/)
  await waitVisible(byText(screen, "Start workout"), 20000)
  await shot(ui, "2a-routine")
  await press(ui, "Start workout")
  const backToBack = byText(screen, "Start anyway")
  if (await maybeVisible(backToBack, 3000)) await tapAcrossModal(backToBack)
  await waitVisible(byText(screen, "Done set"), 30000)
  await shot(ui, "2b-set")
  // A set starts at 0 and Done set waits for a rep.
  // The routine can move on to a timed exercise, whose stepper counts seconds.
  await byText(screen, /^More (reps|seconds)$/).tap()
  await byText(screen, "Done set").tap()
  await waitVisible(byText(screen, "Skip rest"), 10000)
  await shot(ui, "2c-rest")
  await byText(screen, "Skip rest").tap()
  await waitVisible(byText(screen, "Done set"), 10000)
  // The routine can move on to a timed exercise, whose stepper counts seconds.
  await byText(screen, /^More (reps|seconds)$/).tap()
  await byText(screen, "Done set").tap()
  await waitVisible(byText(screen, "Skip rest"), 10000)
  await tapAcrossModal(byText(screen, /^Finish$/))
  await waitVisible(byText(screen, "Finish workout?"), 10000)
  await tapAcrossModal(screen.getByText(/^Finish$/, { visible: true }).last())
  await waitVisible(byText(screen, "Save workout"), 20000)
  await shot(ui, "2d-summary")
  await byText(screen, "Save workout").tap()
  await waitVisible(byText(screen, "Workout plan"), 30000)
})

async function saveWeight(ui: Ui, row: RegExp, title: string, value: string, save: RegExp) {
  await press(ui, row)
  await waitVisible(byText(ui.screen, `Close ${title}`), 10000)
  await enter(ui.device, ui.screen.getByRole("textbox", { visible: true }).first(), value)
  await tapAcrossModal(byText(ui.screen, save))
  await waitHidden(byText(ui.screen, `Close ${title}`), 20000)
}

test("3 views progress", tags, async ({ app, device, screen }) => {
  const ui = { app, device, screen }
  await seedWeek()
  await start(ui)
  // Prerequisite: the progress screen needs a current and a target weight.
  await byId(screen, "tab-profile").tap()
  await press(ui, "Body & goals")
  await saveWeight(ui, /^Weight$/, "Update weight", "72.4", /^Save$/)
  await saveWeight(ui, /^Target weight$/, "Target weight", "68", /^Save$/)
  await scrollTo(screen, byText(screen, "Back to Profile"), "up")
  await byText(screen, "Back to Profile").tap()
  await byId(screen, "tab-home").tap()
  await shot(ui, "3a-today")
  await press(ui, "Latest weight")
  await waitVisible(byText(screen, "Training time"), 20000)
  await press(ui, /^Week$/)
  await shot(ui, "3b-progress-weight")
  await scrollTo(screen, byText(screen, "Weeks on plan"), "down")
  await shot(ui, "3c-progress-training")
})

test("4 adds an injury", tags, async ({ app, device, screen }) => {
  const ui = { app, device, screen }
  await start(ui)
  await byId(screen, "tab-profile").tap()
  await waitVisible(byText(screen, "Health data"), 20000)
  await shot(ui, "4a-profile")
  await press(ui, "Training & recovery")
  await press(ui, /^Injuries$/)
  await press(ui, "+ Add injury")
  await waitVisible(byText(screen, /^Knee$/), 10000)
  await shot(ui, "4b-pick-area")
  await tapAcrossModal(byText(screen, /^Knee$/))
  await tapAcrossModal(byText(screen, /^Severe$/))
  await tapAcrossModal(byText(screen, /^Add$/))
  await waitVisible(byText(screen, "Tap a date to change it."), 10000)
  await tapAcrossModal(byText(screen, /^Exclude, Until /))
  await waitVisible(byText(screen, "Exclude until when?"), 10000)
  const until = new Date()
  until.setDate(until.getDate() + 13)
  const day = byId(screen, `calendar-day-${isoDay(until)}`)
  if (!(await maybeVisible(day, 2000))) {
    await tapAcrossModal(byText(screen, "Next month"))
    if (!(await maybeVisible(day, 2000))) {
      await tapAcrossModal(byText(screen, "Previous month"))
      await tapAcrossModal(byText(screen, "Previous month"))
    }
  }
  await tapAcrossModal(day)
  await shot(ui, "4c-exclude-calendar")
  await tapAcrossModal(byText(screen, /^OK$/))
  await shot(ui, "4d-recovery-timeline")
  await press(ui, /^Save$/)
  await scrollTo(screen, byText(screen, "Back to Profile"), "up")
  await byText(screen, "Back to Profile").tap()
  await byId(screen, "tab-workout").tap()
  await waitVisible(byText(screen, "Recovery"), 20000)
  await shot(ui, "4e-adjusted-plan")
})

test("5 sets exercise preferences", tags, async ({ app, device, screen }) => {
  const ui = { app, device, screen }
  await openWorkout(ui)
  await press(ui, "Exercise preferences")
  await waitVisible(byText(screen, /^Liked exercises come first/), 20000)
  await shot(ui, "5a-preferences")
  await screen.getByText("Like", { visible: true }).first().tap()
  await scrollTo(screen, byText(screen, /^Push-up/), "down")
  await swipeRowLeft(screen, byText(screen, /^Push-up/))
  await waitVisible(byText(screen, /Not in your plan/), 10000)
  await shot(ui, "5b-liked-and-disliked")
})

test("6 reviews workout history", tags, async ({ app, device, screen }) => {
  const ui = { app, device, screen }
  await openWorkout(ui)
  await press(ui, "Workout history ›")
  await waitVisible(byText(screen, "Your saved workouts and sets."), 20000)
  await shot(ui, "6a-history")
  // Lift the list so the newest seeded session is clear of the bottom edge.
  await screen.swipe({ from: { x: 540, y: 1800 }, to: { x: 540, y: 700 }, duration: 600 })
  await press(ui, /^Push, /)
  await waitVisible(byText(screen, "Expand all"), 20000)
  await shot(ui, "6b-session")
  await press(ui, /, \d+ sets? - /)
  await waitVisible(byText(screen, "Goal"), 10000)
  await shot(ui, "6c-exercise-sets")
})
