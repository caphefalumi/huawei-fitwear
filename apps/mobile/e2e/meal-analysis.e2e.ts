import { test } from "@e2e-dev/mobile"
import { expect } from "e2e"

import {
  byId,
  byText,
  closeCaptureSheet,
  launchClean,
  openSignIn,
  pause,
  scrollTo,
  signIn,
  waitVisible,
} from "./support"

// Sprint 2 evidence flow: a meal photo goes through the real analysis path on
// staging and comes back as items with kcal and macros for review. Nothing is
// logged, so the shared account keeps no meal. The pauses are for the recording:
// each screen stays still long enough to cut a clean frame from the video.
//
// CI pushes pho-bo.jpg (Wikimedia Commons, CC BY-SA 3.0, Codename5281) to the
// emulator before hao-hao-barcode.jpg, so the barcode photo is the newest one
// and this photo is the second in the library.
test(
  "analyses a meal photo into items with kcal and macros",
  { tags: ["e2e", "meals", "analysis"] },
  async ({ app, device, screen }) => {
    const ui = { app, device, screen }

    await launchClean(ui)
    await openSignIn(screen)
    await signIn(ui)

    await byId(screen, "tab-meals").tap()
    await waitVisible(byText(screen, "Meals history ›"), 20000)
    await byText(screen, "Capture meal").tap()
    await waitVisible(byText(screen, "Capture your meal"), 20000)
    await closeCaptureSheet(ui)

    // Pick the pho photo from the library; the photo uploads as soon as it is chosen.
    await byText(screen, "Choose from library").tap()
    const photos = screen.getByText(/^Photo taken on/, { visible: true })
    await waitVisible(photos.first(), 15000)
    await photos.nth(1).tap()
    await waitVisible(byText(screen, "Analyze photo"), 20000)
    await pause(2000)

    // Staging answers with the detector or, when it is unsure or off, with Gemma.
    await byText(screen, "Analyze photo").tap()
    await waitVisible(byText(screen, "Estimated total"), 120000)
    await pause(2500)

    // Totals first, then the items under them.
    await expect(byText(screen, "kcal")).toBeVisible()
    await expect(byText(screen, "Protein")).toBeVisible()
    await expect(byText(screen, "Carbs")).toBeVisible()
    await expect(byText(screen, "Fat")).toBeVisible()
    await expect(byText(screen, "Meal Details")).toBeVisible()
    await expect(
      byText(screen, "No items yet. Add a food or drink to estimate this meal."),
    ).toBeHidden()
    await scrollTo(
      screen,
      byText(screen, "Nutrition values are estimates. Review portions and label values as needed."),
      "down",
    )
    await pause(2500)

    // Leave without logging.
    await device.back()
    await pause(1000)
  },
)
