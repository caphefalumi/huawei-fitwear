import { afterEach, expect, it, spyOn } from "bun:test"

import { app, setTestDatabaseBinding } from "../helpers/test-app"
import { createTestKv } from "../helpers/test-kv"

const logged = spyOn(console, "error").mockImplementation(() => {})
afterEach(() => logged.mockClear())

it("an unexpected error is logged but its message never reaches the caller", async () => {
  const internal = "D1_ERROR: no such table: users_internal"
  const broken = new Proxy(
    {},
    {
      get: () => () => {
        throw new Error(internal)
      },
    },
  )
  setTestDatabaseBinding({ DB: broken as unknown as D1Database, fitwear_kv: createTestKv() })

  for (const [method, path, body] of [
    ["POST", "/auth/sign-in", { email: "someone@example.test", password: "Password123!" }],
    ["GET", "/user/me", undefined],
  ] as const) {
    const response = await app.handle(
      new Request(`http://localhost${path}`, {
        method,
        headers: { "Content-Type": "application/json", Authorization: "Bearer token" },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
    )
    expect(response.status).toBe(500)
    const text = await response.text()
    expect(text).not.toContain("D1_ERROR")
    expect(JSON.parse(text)).toEqual({
      success: false,
      message: "Something went wrong. Try again.",
    })
  }
  expect(logged).toHaveBeenCalledTimes(2)
  expect(String(logged.mock.calls[0]![1])).toContain(internal)
})

it("validation errors still explain what is wrong", async () => {
  setTestDatabaseBinding({ fitwear_kv: createTestKv() })
  const response = await app.handle(
    new Request("http://localhost/auth/sign-in", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: 1 }),
    }),
  )
  expect(response.status).toBe(422)
})
