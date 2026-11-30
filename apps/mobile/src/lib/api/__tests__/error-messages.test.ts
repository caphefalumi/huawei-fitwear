import {
  ApiError,
  apiErrorMessage,
  userFacingAccountDeleteError,
  userFacingAuthError,
  userFacingPasswordResetError,
  userFacingSessionError,
} from "@/lib/api/client"

describe("apiErrorMessage", () => {
  test("non-API errors fall back to a generic load or save message", () => {
    expect(apiErrorMessage(new Error("boom"))).toBe("Could not load your data. Try again.")
    expect(apiErrorMessage("oops", "meals", "save")).toBe("Could not save meals. Try again.")
    expect(apiErrorMessage(undefined, "that change", "save")).toBe(
      "Could not save your change. Try again.",
    )
  })

  test("a timeout tells the user their entries are kept when saving", () => {
    const timeout = new ApiError("slow", 0, "TIMEOUT")
    expect(apiErrorMessage(timeout, "meals")).toBe("Loading meals took too long. Try again.")
    expect(apiErrorMessage(timeout, "meals", "save")).toBe(
      "Saving meals took too long. Your entries are still here. Try again.",
    )
  })

  test("no connection is explained differently for loading and saving", () => {
    const offline = new ApiError("offline", 0, "NETWORK_ERROR")
    expect(apiErrorMessage(offline, "workouts")).toBe(
      "Could not connect to load workouts. Check your connection and try again.",
    )
    expect(apiErrorMessage(offline, "workouts", "save")).toBe(
      "Could not connect to save workouts. Check your connection and try again. Your entries are still here.",
    )
  })

  test.each([
    [401, "Your session expired. Sign in again."],
    [403, "You don't have access to this information."],
    [404, "This item no longer exists."],
    [429, "Too many requests. Wait a moment, then try again."],
    [400, "Some information needs attention. Check the fields and try again."],
    [422, "Some information needs attention. Check the fields and try again."],
    [503, "Something went wrong on our end. Try again."],
  ])("HTTP %i gets its plain-language message", (status, message) => {
    expect(apiErrorMessage(new ApiError("x", status))).toBe(message)
  })

  test("an unlisted client error uses the generic message for the intent", () => {
    const teapot = new ApiError("teapot", 418)
    expect(apiErrorMessage(teapot, "weights")).toBe("Could not load weights. Try again.")
    expect(apiErrorMessage(teapot, "weights", "save")).toBe("Could not save weights. Try again.")
  })
})

describe("userFacingAuthError", () => {
  test("messages are chosen by error code first, then status", () => {
    expect(userFacingAuthError(new ApiError("x", 400, "INVALID_SESSION"))).toBe(
      "Could not complete sign-in. Try again.",
    )
    expect(userFacingAuthError(new ApiError("x", 423, "ACCOUNT_LOCKED"))).toBe(
      "Account locked. Reset your password to regain access.",
    )
    expect(userFacingAuthError(new ApiError("x", 429, "RATE_LIMITED"))).toBe(
      "Too many attempts. Reset your password or try again later.",
    )
    expect(userFacingAuthError(new ApiError("x", 0, "TIMEOUT"))).toBe(
      "Can't connect. Check your connection and try again.",
    )
  })

  test("server errors never expose the raw message", () => {
    expect(userFacingAuthError(new ApiError("database exploded", 502))).toBe(
      "Something went wrong on our end. Try again.",
    )
  })

  test("known statuses map to their sign-in guidance", () => {
    expect(userFacingAuthError(new ApiError("x", 401))).toBe(
      "We could not sign you in. Check your email and password and try again.",
    )
    expect(userFacingAuthError(new ApiError("x", 409))).toBe(
      "This email is already linked to an account. Sign in or use a different email.",
    )
    expect(userFacingAuthError(new ApiError("x", 410))).toBe(
      "Account deletion has completed. Create a new account to continue.",
    )
  })

  test("anything unrecognised, or not an API error, falls back", () => {
    expect(userFacingAuthError(new ApiError("x", 418))).toBe("Something went wrong. Try again.")
    expect(userFacingAuthError(new Error("raw"))).toBe("Something went wrong. Try again.")
  })
})

describe("userFacingSessionError", () => {
  test("offline or timed-out restores ask to sign in once back online", () => {
    expect(userFacingSessionError(new ApiError("x", 0, "NETWORK_ERROR"))).toBe(
      "Could not restore your session. Sign in again when you're back online.",
    )
    expect(userFacingSessionError(new ApiError("x", 0, "TIMEOUT"))).toBe(
      "Could not restore your session. Sign in again when you're back online.",
    )
  })

  test("expired sessions, server errors and other failures each have a message", () => {
    expect(userFacingSessionError(new ApiError("x", 401))).toBe(
      "Your session expired. Sign in again.",
    )
    expect(userFacingSessionError(new ApiError("x", 500))).toBe(
      "Something went wrong on our end. Sign in again.",
    )
    expect(userFacingSessionError(new ApiError("x", 404))).toBe(
      "Could not restore your session. Sign in again.",
    )
    expect(userFacingSessionError("unexpected")).toBe(
      "Could not restore your session. Sign in again.",
    )
  })
})

describe("userFacingPasswordResetError", () => {
  test("each phase has its own fallback", () => {
    expect(userFacingPasswordResetError(new Error("x"), "request")).toBe(
      "Could not request a password reset. Try again.",
    )
    expect(userFacingPasswordResetError(new Error("x"), "verify")).toBe(
      "This reset code is invalid or expired.",
    )
    expect(userFacingPasswordResetError(new Error("x"), "complete")).toBe(
      "Could not reset your password. Try again.",
    )
  })

  test("the verify step treats bad input as an invalid code", () => {
    expect(userFacingPasswordResetError(new ApiError("x", 400), "verify")).toBe(
      "This reset code is invalid or expired.",
    )
  })

  test("completing a reset with an expired token asks for a new code", () => {
    expect(userFacingPasswordResetError(new ApiError("x", 400), "complete")).toBe(
      "This reset token is invalid or expired. Request a new code.",
    )
    expect(userFacingPasswordResetError(new ApiError("x", 422), "complete")).toBe(
      "Some information needs attention. Check the fields and try again.",
    )
  })

  test("the request step reports a temporarily unavailable service", () => {
    expect(userFacingPasswordResetError(new ApiError("x", 503), "request")).toBe(
      "Password reset is temporarily unavailable. Try again later.",
    )
    expect(userFacingPasswordResetError(new ApiError("x", 503), "verify")).toBe(
      "Something went wrong on our end. Try again.",
    )
  })

  test("rate limiting and connectivity are shared with sign-in", () => {
    expect(userFacingPasswordResetError(new ApiError("x", 429), "request")).toBe(
      "Too many requests. Wait a moment, then try again.",
    )
    expect(userFacingPasswordResetError(new ApiError("x", 0, "NETWORK_ERROR"), "verify")).toBe(
      "Can't connect. Check your connection and try again.",
    )
    expect(userFacingPasswordResetError(new ApiError("x", 502), "complete")).toBe(
      "Something went wrong on our end. Try again.",
    )
  })
})

describe("userFacingAccountDeleteError", () => {
  test("explains connectivity, server and other failures", () => {
    expect(userFacingAccountDeleteError("nope")).toBe("Could not delete your account. Try again.")
    expect(userFacingAccountDeleteError(new ApiError("x", 0, "TIMEOUT"))).toBe(
      "Could not connect to delete your account. Check your connection and try again.",
    )
    expect(userFacingAccountDeleteError(new ApiError("x", 500))).toBe(
      "Something went wrong on our end. Try again.",
    )
  })
})
