// Resets a password through the app, reading the emailed code from a Resend
// receiving inbox. Needs E2E_API_URL and E2E_RESEND_API_KEY (full access: a
// sending-only key cannot read received email).
import { test } from "@e2e-dev/mobile"
import { expect } from "e2e"

import {
  byId,
  byText,
  enter,
  field,
  hideKeyboard,
  launchClean,
  openSignIn,
  pause,
  skipHealthConnectOffer,
  waitVisible,
} from "./support"

const INBOX = "testing@tm-project.id.vn"
const SUBJECT = "Reset your VoocHealth password"

function env(name: string) {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set`)
  return value
}

/** Creates the inbox's account the first time; later runs find it there. */
async function ensureAccount() {
  const response = await fetch(new URL("/auth/sign-up", env("E2E_API_URL")), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: INBOX,
      password: crypto.randomUUID(),
      name: "Reset Test",
      gender: "male",
      birthDate: "1998-03-12",
      heightCm: 175,
      currentWeightKg: 72,
      targetWeightKg: 68,
      activityLevel: "moderately_active",
      fitnessGoal: "weight_loss",
      weeklySessions: 3,
    }),
  })
  // A client error here is "already registered"; if it is anything else, no
  // email arrives and the inbox wait below fails.
  if (response.status >= 500) throw new Error(`sign-up failed: HTTP ${response.status}`)
}

async function resend<T>(path: string): Promise<T> {
  const response = await fetch(`https://api.resend.com/emails/receiving${path}`, {
    headers: { authorization: `Bearer ${env("E2E_RESEND_API_KEY")}` },
  })
  if (!response.ok) throw new Error(`Resend inbox: HTTP ${response.status}`)
  return (await response.json()) as T
}

type Received = { id: string; to: string[]; subject: string }

async function resetEmails() {
  const { data } = await resend<{ data: Received[] }>("")
  return data.filter((email) => email.to.includes(INBOX) && email.subject === SUBJECT)
}

/** Waits for a reset email that was not in the inbox before the request. */
async function waitForCode(seen: Set<string>) {
  const deadline = Date.now() + 90_000
  while (Date.now() < deadline) {
    const email = (await resetEmails()).find((candidate) => !seen.has(candidate.id))
    if (email) {
      const { html } = await resend<{ html: string }>(`/${email.id}`)
      const code = />\s*(\d{4})\s*</.exec(html)?.[1]
      if (!code) throw new Error("The reset email has no 4-digit code")
      return code
    }
    await pause(3000)
  }
  throw new Error(`No reset email reached ${INBOX} within 90 seconds`)
}

test(
  "resets a password with the emailed code",
  { tags: ["e2e", "password-reset"] },
  async ({ app, device, screen }) => {
    const ui = { app, device, screen }
    const password = `Reset-${crypto.randomUUID()}`
    await ensureAccount()
    const seen = new Set((await resetEmails()).map((email) => email.id))

    await launchClean(ui)
    await openSignIn(screen)
    await byText(screen, "Forgot password?").tap()
    await waitVisible(byText(screen, "Reset your password."), 10000)
    await enter(device, field(screen, "example@gmail.com"), INBOX)
    await byText(screen, "Send reset code").tap()
    await waitVisible(byText(screen, "Check your email."), 20000)

    // The fourth digit submits the code.
    await field(screen, "4-digit reset code").pressSequentially(await waitForCode(seen))
    await waitVisible(byText(screen, "Choose a new password."), 20000)
    await enter(device, field(screen, "New password"), password)
    await screen.getByRole("button", "Reset password").tap()
    await waitVisible(byText(screen, "Password updated."), 20000)

    await byText(screen, "Back to log in").tap()
    await waitVisible(byText(screen, "Hi, welcome back."), 10000)
    await field(screen, "example@gmail.com").fill(INBOX)
    await byId(screen, "login-password").fill(password)
    await hideKeyboard(device)
    await byId(screen, "login-submit").tap()
    await skipHealthConnectOffer({ screen })
    await expect(byText(screen, "Today")).toBeVisible({ timeout: 30000 })
  },
)
