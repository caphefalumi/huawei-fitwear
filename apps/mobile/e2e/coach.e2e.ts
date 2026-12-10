import { test } from "@e2e-dev/mobile"
import { expect } from "e2e"
import type { Locator, Screen } from "e2e"

import {
  byId,
  byText,
  enter,
  field,
  launchClean,
  maybeVisible,
  openSignIn,
  scrollTo,
  signIn,
  tapAcrossModal,
  waitHidden,
  waitVisible,
  type Ui,
} from "./support"

// The coach calls the real model on staging, so answers differ run to run and the waits are long.
// The checks are on what must hold whatever the model writes: the card the server builds, and
// that nothing changes before the user taps.
const ANSWER_WAIT = 120_000

async function openCoach({ app, device, screen }: Ui) {
  await launchClean({ app, device, screen })
  await openSignIn(screen)
  await signIn({ app, device, screen })
  await byId(screen, "tab-profile").tap()
  await press(screen, "Settings")
  await waitVisible(byText(screen, "Developer settings"), 20000)

  // The coach is a developer feature: turn on developer mode, then the AI coach switch.
  await screen.getByRole("switch", "Developer mode", { visible: true }).tap()
  await press(screen, "Developer options")
  await waitVisible(byText(screen, "AI coach"), 10000)
  await screen.getByRole("switch", "AI coach", { visible: true }).tap()
  await press(screen, "Back to Settings", "up")
  await press(screen, "AI coach")
  await waitVisible(byText(screen, "Ask about meals, workouts or habits"), 20000)
}

async function press(screen: Screen, text: string, direction: "up" | "down" = "down") {
  await scrollTo(screen, byText(screen, text), direction)
  await tapAcrossModal(byText(screen, text))
}

async function send(ui: Ui, question: string) {
  const { device, screen } = ui
  await enter(device, field(screen, "Ask about meals, workouts or habits"), question)
  // A tap right after the keyboard closes can be lost while the composer moves. The box empties
  // once the message is sent, so tap again until it does.
  for (let attempt = 0; attempt < 3; attempt++) {
    await byText(screen, "Send to the coach").tap()
    if (await maybeVisible(byText(screen, "Ask about meals, workouts or habits"), 3000)) return
  }
}

async function ask(ui: Ui, question: string) {
  await send(ui, question)
  await waitVisible(byText(ui.screen, "Looking at your logs…"), 15000)
}

/**
 * Asks for a workout and waits for its card. The model sometimes answers in words alone, or
 * suggests a rest day when the account has already trained, so ask once more in the same chat
 * before calling it a failure.
 */
async function askForWorkout(ui: Ui, question: string) {
  await askFor(ui, question, byText(ui.screen, "Use this workout"), "a workout card")
}

/** Sends a question and waits for the answer to finish, whatever it says. */
async function answer(ui: Ui, question: string) {
  await send(ui, question)
  await maybeVisible(byText(ui.screen, "Looking at your logs…"), 10000)
  await waitHidden(byText(ui.screen, "Looking at your logs…"), ANSWER_WAIT)
  await expect(byText(ui.screen, "Try again")).toBeHidden()
}

/** Asks for something the server draws, asking once more in the same chat if it is missing. */
async function askFor(ui: Ui, question: string, shown: Locator, kind: string) {
  for (const attempt of [question, `${question} Please put it in ${kind}.`]) {
    // The indicator is only a sign the request started. A quick answer can replace it between two
    // reads, so the wait is for the answer: the card, or the indicator gone and no card.
    await send(ui, attempt)
    await maybeVisible(byText(ui.screen, "Looking at your logs…"), 10000)
    await waitHidden(byText(ui.screen, "Looking at your logs…"), ANSWER_WAIT)
    if (await maybeVisible(shown, 15000)) return
  }
  await waitVisible(shown, 3000)
}

test(
  "the coach answers a question and starts a new chat",
  { tags: ["e2e", "coach"] },
  async ({ app, device, screen }) => {
    const ui = { app, device, screen }
    await openCoach(ui)

    // The empty chat offers questions to start with.
    await expect(byText(screen, "Am I on track this week?")).toBeVisible()
    await byText(screen, "How much protein do I still need today?").tap()
    await waitVisible(byText(screen, "Looking at your logs…"), 15000)
    await waitHidden(byText(screen, "Looking at your logs…"), ANSWER_WAIT)
    // The question stays on screen as the user's bubble, and the coach never errors out.
    await expect(byText(screen, "How much protein do I still need today?")).toBeVisible()
    await expect(byText(screen, "Try again")).toBeHidden()
    // An ordinary question must never meet the safety refusal.
    await expect(byText(screen, /^I can't help with that./)).toBeHidden()

    // A request outside fitness is refused with the app's fixed reply, not answered.
    await ask(ui, "Write me a Python script that scrapes a website")
    await waitVisible(
      byText(screen, /^I can only help with your workouts, meals, sleep and healthy habits\./),
      ANSWER_WAIT,
    )

    await byText(screen, "New chat").tap()
    await waitVisible(byText(screen, "What should I train today?"), 15000)
  },
)

test(
  "a workout the coach suggests is used only after the user taps",
  { tags: ["e2e", "coach"] },
  async ({ app, device, screen }) => {
    const ui = { app, device, screen }
    await openCoach(ui)

    await askForWorkout(
      ui,
      "What should I train today? Give it to me as a workout I can use, even if I already trained.",
    )

    // The server builds the card from the exercise library; nothing is applied yet.
    const use = byText(screen, "Use this workout")
    await waitVisible(use, 10000)
    await expect(byText(screen, /^Replaces (today's|your next) .* routine\./)).toBeVisible()
    await expect(byText(screen, /exercises, \d+ sets, about \d+ min/)).toBeVisible()
    await expect(byText(screen, /^✓ Now /)).toBeHidden()

    await use.tap()
    await waitVisible(byText(screen, /^✓ Now (today's|your next) workout$/), 20000)
    await expect(byText(screen, "View routine")).toBeVisible()
    await expect(byText(screen, "Not now")).toBeHidden()
  },
)

test(
  "a workout the coach suggests can be turned down",
  { tags: ["e2e", "coach"] },
  async ({ app, device, screen }) => {
    const ui = { app, device, screen }
    await openCoach(ui)

    await askForWorkout(
      ui,
      "Suggest a dumbbell workout for me to do today, even if I already trained",
    )

    await byText(screen, "Not now").tap()
    await waitVisible(byText(screen, /^Not used: /), 15000)
    await expect(byText(screen, "Use this workout")).toBeHidden()
  },
)

test(
  "one chat keeps going: a question, a meal, a chart, then it reopens and continues",
  { tags: ["e2e", "coach"] },
  async ({ app, device, screen }) => {
    const ui = { app, device, screen }
    await openCoach(ui)
    // A title no other run uses, so this chat's row is the only one like it.
    const first = `Protein check ${Date.now() % 100000}: how much protein do I still need today`

    // Turn 1: an ordinary question gets an answer.
    await answer(ui, first)
    await expect(byText(screen, first)).toBeVisible()

    // Turn 2 leans on turn 1: a meal for what is left, drawn as a card the user saves.
    await askFor(
      ui,
      "Suggest one dinner I could log that covers that protein.",
      byText(screen, /^Save .* dinner$/),
      "a meal card",
    )

    // Turn 3: a chart from the user's own logs. The e2e account logs meals, so calories exist.
    await askFor(
      ui,
      "Show my calories over the last two weeks as a chart.",
      byText(screen, /^Calories per day, last \d+ days\./),
      "a chart",
    )
    // The chart answers touch: a day shows its own value, and the chips switch what it shows.
    const plot = byText(screen, /^Calories per day, one day at a time/)
    await plot.tap()
    await expect(byText(screen, /^[A-Z][a-z]{2} \d{1,2}: /)).toBeVisible()
    await byText(screen, "30 days").tap()
    await waitVisible(byText(screen, /^Calories per day, last 30 days\./), 20000)

    // Turn 4: asking changes the chart too, starting from the one on screen.
    await askFor(
      ui,
      "Make that chart 90 days instead.",
      byText(screen, /^Calories per day, last 90 days\./),
      "a chart",
    )
    // Every question so far stays on screen in the same chat.
    await scrollTo(screen, byText(screen, first), "up")
    await expect(byText(screen, first)).toBeVisible()

    // A new chat lists this one once; opening it shows the earlier turns.
    await byText(screen, "New chat").tap()
    const row = byText(screen, new RegExp(`^Open chat: ${first}`))
    await scrollTo(screen, row, "down")
    await row.tap()
    await waitVisible(byText(screen, first), 20000)
    // A reopened chat opens at its latest turn, as chat apps do; the earlier ones are above.
    await scrollTo(
      screen,
      byText(screen, "Suggest one dinner I could log that covers that protein."),
      "up",
    )

    // Turn 5 continues the reopened chat.
    await answer(ui, "Thanks. Is that enough protein for building muscle?")
    await expect(
      byText(screen, "Thanks. Is that enough protein for building muscle?"),
    ).toBeVisible()

    // Deleting asks first, then the row is gone.
    await byText(screen, "New chat").tap()
    await scrollTo(screen, row, "down")
    await row.longPress()
    await waitVisible(byText(screen, "Delete this chat?"), 10000)
    await byText(screen, "Delete").tap()
    await waitHidden(row, 20000)
  },
)
