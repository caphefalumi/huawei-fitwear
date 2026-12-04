import { test } from "@e2e-dev/mobile"
import { expect } from "e2e"

import {
  byId,
  byText,
  launchClean,
  maybeVisible,
  openSignIn,
  relaunch,
  scrollTo,
  signIn,
  tapAcrossModal,
  waitVisible,
} from "./support"

// Logs one set and saves the workout. The CI cleanup step removes it again.
test(
  "starts, logs and saves a workout",
  { tags: ["e2e", "workout"] },
  async ({ app, device, screen }) => {
    const ui = { app, device, screen }

    await launchClean(ui)
    await openSignIn(screen)
    await signIn(ui)

    await byId(screen, "tab-workout").tap()
    await waitVisible(byText(screen, "Workout plan"), 20000)
    // Today may be a rest day, so open the next routine instead of today's card.
    const routine = byText(screen, /^Next routine, /)
    await scrollTo(screen, routine, "down")
    await routine.tap()
    await scrollTo(screen, byText(screen, "Start workout"), "down")
    await byText(screen, "Start workout").tap()
    const backToBack = byText(screen, "Start anyway")
    if (await maybeVisible(backToBack, 3000)) await tapAcrossModal(backToBack)

    await waitVisible(byText(screen, "Done set"), 30000)
    // A set starts at 0, so count a rep before logging it.
    await byText(screen, "More reps").tap()
    await byText(screen, "Done set").tap()
    await waitVisible(byText(screen, "Skip rest"), 10000)
    await byText(screen, "Skip rest").tap()
    await waitVisible(byText(screen, "Done set"), 10000)

    await tapAcrossModal(byText(screen, /^Finish$/))
    await waitVisible(byText(screen, "Finish workout?"), 10000)
    await tapAcrossModal(screen.getByText(/^Finish$/, { visible: true }).last())
    await scrollTo(screen, byText(screen, "Save workout"), "down")
    await byText(screen, "Save workout").tap()
    await waitVisible(byText(screen, "Workout plan"), 30000)

    // After a restart the history comes from the server.
    await relaunch(ui)
    await byId(screen, "tab-workout").tap()
    await byText(screen, "Workout history ›").tap()
    await waitVisible(byText(screen, "Your saved workouts and sets."), 20000)
    await expect(byText(screen, "No workouts yet")).toBeHidden({ timeout: 20000 })
  },
)
