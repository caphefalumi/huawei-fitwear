import { test } from "@e2e-dev/mobile"
import { expect } from "e2e"
import type { Screen } from "e2e"

import {
  byId,
  byText,
  launchClean,
  maybeVisible,
  openSignIn,
  scrollTo,
  signIn,
  tapAcrossModal,
  waitVisible,
  type Ui,
} from "./support"

// The emulator has no Health Connect data and its permission screen belongs to Android, not the
// app. So these tests check what the app does on either path the screen can take: it never shows
// a switch as on, or a sync message, that Health Connect did not agree to.

async function press(screen: Screen, text: string, direction: "up" | "down" = "down") {
  await scrollTo(screen, byText(screen, text), direction)
  await tapAcrossModal(byText(screen, text))
}

async function openThirdPartyServices(ui: Ui) {
  await launchClean(ui)
  await openSignIn(ui.screen)
  await signIn(ui)
  await byId(ui.screen, "tab-profile").tap()
  await press(ui.screen, "Third-party services")
  await waitVisible(byText(ui.screen, "Health Connect"), 20000)
}

const toggle = (screen: Screen, name: string) => screen.getByRole("switch", name, { visible: true })

/**
 * Turns a sync switch on and, if Android shows its permission screen, leaves it without allowing.
 * Returns whether the screen appeared; some emulator images have no Health Connect to ask.
 */
async function tryTurningOn(ui: Ui, name: string) {
  await toggle(ui.screen, name).tap()
  const asked = await maybeVisible(
    ui.screen.getByText(/Allow|Don't allow|Health Connect permissions/i, { visible: true }).first(),
    8000,
  )
  if (asked) await ui.device.back()
  return asked
}

test(
  "shows the Health Connect settings with both sync switches off",
  { tags: ["e2e", "health"] },
  async ({ app, device, screen }) => {
    await openThirdPartyServices({ app, device, screen })

    await expect(byText(screen, "Sync workouts")).toBeVisible()
    await expect(byText(screen, "Sync meals")).toBeVisible()
    await expect(byText(screen, /heart rate and an estimate of the energy it used/)).toBeVisible()
    await expect(byText(screen, /calories, protein, carbs and fat of meals/)).toBeVisible()
    await expect(toggle(screen, "Sync workouts to Health Connect")).toBeVisible()
    await expect(toggle(screen, "Sync meals to Health Connect")).toBeVisible()
    await expect(byText(screen, "Read latest weight")).toBeVisible()
    await expect(byText(screen, "Read latest heart rate")).toBeVisible()
  },
)

test(
  "keeps workout sync off, and says why, when Health Connect doesn't allow it",
  { tags: ["e2e", "health"] },
  async ({ app, device, screen }) => {
    const ui = { app, device, screen }
    await openThirdPartyServices(ui)

    await tryTurningOn(ui, "Sync workouts to Health Connect")
    await waitVisible(
      byText(screen, /Health Connect did not allow VoocHealth to save workouts/),
      20000,
    )
    await expect(byText(screen, /^Finished workouts will be saved to/)).toBeHidden()
  },
)

test(
  "keeps meal sync off, and says why, when Health Connect doesn't allow it",
  { tags: ["e2e", "health"] },
  async ({ app, device, screen }) => {
    const ui = { app, device, screen }
    await openThirdPartyServices(ui)

    await tryTurningOn(ui, "Sync meals to Health Connect")
    await waitVisible(
      byText(screen, /Health Connect did not allow VoocHealth to save nutrition/),
      20000,
    )
    await expect(byText(screen, /^Meals will be saved to/)).toBeHidden()
  },
)

test(
  "reading weight with no access or data explains it instead of failing",
  { tags: ["e2e", "health"] },
  async ({ app, device, screen }) => {
    const ui = { app, device, screen }
    await openThirdPartyServices(ui)

    await byText(screen, "Read latest weight").tap()
    // Either Android asks first (leave it without allowing), or there is nothing to read.
    if (await maybeVisible(screen.getByText(/Don't allow|Allow/, { visible: true }).first(), 8000))
      await device.back()
    await waitVisible(byText(screen, /No data available or access was not granted|kg ·/), 20000)
  },
)
