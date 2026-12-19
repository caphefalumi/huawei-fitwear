import { test } from "@e2e-dev/mobile"
import { expect } from "e2e"
import type { Screen, TextMatch } from "e2e"

import {
  byId,
  byText,
  closeSheet,
  launchClean,
  openSignIn,
  scrollTo,
  signIn,
  tapAcrossModal,
  waitVisible,
  type Ui,
} from "./support"

// Opens the main screens and sheets and uses their way back. Nothing is saved to
// the server: the CI cleanup only removes new sessions and meals, so any other
// write would stay on the shared account.

async function start(ui: Ui) {
  await launchClean(ui)
  await openSignIn(ui.screen)
  await signIn(ui)
}

async function press(screen: Screen, text: TextMatch, direction: "up" | "down" = "down") {
  await scrollTo(screen, byText(screen, text), direction)
  await tapAcrossModal(byText(screen, text))
}

/** Opens a screen, checks something only it shows, and goes back with its own button. */
async function visit(screen: Screen, open: TextMatch, shows: TextMatch, back: string) {
  await press(screen, open)
  await waitVisible(byText(screen, shows), 20000)
  await press(screen, back, "up")
}

/** Opens a sheet and closes it without saving. */
async function openAndClose(screen: Screen, row: TextMatch, title: string) {
  await press(screen, row)
  const close = byText(screen, `Close ${title}`)
  await waitVisible(close, 10000)
  await closeSheet(close, close)
}

test("opens the Today screens", { tags: ["e2e", "screens"] }, async ({ app, device, screen }) => {
  await start({ app, device, screen })

  await visit(screen, /^Watch - /, "Huawei Watch", "Back")
  await visit(screen, "Latest weight", "Training time", "Back to Today")
  await scrollTo(screen, byText(screen, "Today"), "up")
  await expect(byText(screen, "Today")).toBeVisible()
})

test(
  "opens the Profile screens and sheets",
  { tags: ["e2e", "screens"] },
  async ({ app, device, screen }) => {
    await start({ app, device, screen })
    await byId(screen, "tab-profile").tap()
    await waitVisible(byText(screen, "Health data"), 20000)

    await openAndClose(screen, "Edit name", "Edit name")

    await press(screen, "Body & goals")
    for (const [row, title] of [
      [/^Weight$/, "Update weight"],
      [/^Birthdate$/, "Birthdate"],
      [/^Sex \/ gender$/, "Sex"],
      [/^Height$/, "Height"],
      [/^Daily activity$/, "Daily activity"],
      [/^Goal$/, "Goal / target"],
      [/^Target weight$/, "Target weight"],
    ] as const) {
      await openAndClose(screen, row, title)
    }
    await press(screen, "Back to Profile", "up")

    await press(screen, "Training & recovery")
    for (const title of ["Workout frequency", "Session length", "Emphasis", "Experience"]) {
      await openAndClose(screen, new RegExp(`^${title}$`), title)
    }
    await visit(screen, /^Training weights$/, "Training weights", "Back")
    await visit(screen, /^Exercise preferences$/, /^Liked exercises come first/, "Back")
    await press(screen, /^Injuries$/)
    await openAndClose(screen, "+ Add injury", "Add injury")
    await press(screen, "Back", "up")
    await press(screen, "Back to Profile", "up")

    await visit(screen, "My progress", "Training time", "Back to Today")
    await byId(screen, "tab-profile").tap()
    await visit(screen, "My workouts", "Your saved workouts and sets.", "Back to Workout plan")
    await byId(screen, "tab-profile").tap()
    await visit(screen, "Third-party services", /Health Connect/, "Back to Profile")

    await press(screen, "Account & privacy")
    await waitVisible(byText(screen, "Export workout history"), 20000)
    // Opened only. Nothing in the sheet is tapped except its close button.
    await openAndClose(screen, /^Delete account$/, "Delete your account?")
    await press(screen, "Back to Profile", "up")
  },
)

test("opens the Workout screens", { tags: ["e2e", "screens"] }, async ({ app, device, screen }) => {
  await start({ app, device, screen })
  await byId(screen, "tab-workout").tap()
  await waitVisible(byText(screen, "Workout plan"), 20000)

  await visit(screen, "Workout history ›", "Your saved workouts and sets.", "Back to Workout plan")
  for (const group of ["Chest", "Back"]) {
    await visit(
      screen,
      new RegExp(`^${group}$`),
      /Tap one to see how it's done/,
      "Back to Workout plan",
    )
  }
})

test(
  "toggles developer mode and signs out",
  { tags: ["e2e", "screens"] },
  async ({ app, device, screen }) => {
    await start({ app, device, screen })
    await byId(screen, "tab-profile").tap()
    await press(screen, "Settings")
    await waitVisible(byText(screen, "Developer settings"), 20000)

    const developerMode = screen.getByRole("switch", "Developer mode", { visible: true })
    await developerMode.tap()
    await visit(screen, "Developer options", "Developer options", "Back to Settings")
    await developerMode.tap()
    await expect(byText(screen, /^Developer options$/)).toBeHidden()

    await press(screen, /^Sign out$/)
    await press(screen, "Cancel")
    await expect(byText(screen, "Developer settings")).toBeVisible()
    await press(screen, /^Sign out$/)
    await waitVisible(byText(screen, "Sign out?"), 10000)
    await tapAcrossModal(screen.getByText(/^Sign out$/, { visible: true }).last())
    await waitVisible(byText(screen, "Hi, welcome back."), 30000)
  },
)
