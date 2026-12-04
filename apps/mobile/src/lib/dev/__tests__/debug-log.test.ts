import { beforeEach, describe, expect, it } from "@jest/globals"

import { formatBody, formatHeaders, recordNetwork, redact, useDebugLog } from "../debug-log"

beforeEach(() => useDebugLog.getState().clear())

describe("redact", () => {
  it("masks secret-looking keys at any depth", () => {
    expect(
      redact({
        email: "a@b.c",
        password: "hunter2",
        session: { token: "abc", user: { name: "Ann" } },
        apiKey: "k",
      }),
    ).toEqual({
      email: "a@b.c",
      password: "[redacted]",
      session: { token: "[redacted]", user: { name: "Ann" } },
      apiKey: "[redacted]",
    })
  })

  it("replaces long strings with their length", () => {
    expect(redact({ image: "x".repeat(1000) })).toEqual({ image: "[1000 characters]" })
  })
})

describe("formatBody", () => {
  it("pretty-prints JSON, redacted", () => {
    expect(formatBody('{"password":"p","name":"Ann"}')).toBe(
      '{\n  "password": "[redacted]",\n  "name": "Ann"\n}',
    )
  })

  it("keeps non-JSON text and returns null when there is no body", () => {
    expect(formatBody("<html>502</html>")).toBe("<html>502</html>")
    expect(formatBody(undefined)).toBeNull()
    expect(formatBody("")).toBeNull()
  })

  it("truncates very long bodies", () => {
    const text = formatBody("y".repeat(9000))
    expect(text).toContain("more characters")
    expect(text!.length).toBeLessThan(8100)
  })
})

describe("formatHeaders", () => {
  it("masks authorization and cookies", () => {
    expect(
      formatHeaders({
        Authorization: "Bearer secret-token",
        Cookie: "sid=1",
        Accept: "application/json",
      }),
    ).toEqual({
      Authorization: "Bearer [redacted]",
      Cookie: "[redacted]",
      Accept: "application/json",
    })
  })

  it("reads axios header objects through toJSON", () => {
    const headers = { toJSON: () => ({ "Content-Type": "application/json" }) }
    expect(formatHeaders(headers)).toEqual({ "Content-Type": "application/json" })
  })
})

describe("the log", () => {
  it("keeps only the newest entries", () => {
    for (let i = 0; i < 305; i += 1) {
      recordNetwork({
        method: "GET",
        url: `/n/${i}`,
        status: 200,
        durationMs: 1,
        requestHeaders: {},
        requestBody: null,
        responseHeaders: {},
        responseBody: null,
      })
    }
    const { entries } = useDebugLog.getState()
    expect(entries).toHaveLength(300)
    expect(entries[0]).toMatchObject({ url: "/n/5" })
  })
})
