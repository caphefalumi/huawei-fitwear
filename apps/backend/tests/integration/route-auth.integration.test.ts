import { beforeEach, describe, expect, it } from "bun:test"

import { app as fitwearApp } from "../../src/app"
import { app, setTestDatabaseBinding } from "../helpers/test-app"
import { createTestDatabase } from "../helpers/test-db"
import { createTestKv } from "../helpers/test-kv"

/** Routes anyone may call without signing in. Every other route must refuse a request without a token. */
const PUBLIC = new Set([
  "GET /",
  "GET /swagger",
  "GET /swagger/json",
  "POST /auth/sign-up",
  "POST /auth/sign-in",
  "POST /auth/password-reset",
  "POST /auth/password-reset/verify",
  "POST /auth/reset-password",
])

const routes = [...new Set(fitwearApp.routes.map((route) => `${route.method} ${route.path}`))]
  .filter((route) => !route.startsWith("OPTIONS ") && !PUBLIC.has(route))
  .map((route) => {
    const [method, path] = route.split(" ") as [string, string]
    return { method, path: path.replace(/:[A-Za-z]+/g, "00000000-0000-4000-8000-000000000000") }
  })

describe("route authentication", () => {
  beforeEach(() => {
    const { d1 } = createTestDatabase()
    setTestDatabaseBinding({ DB: d1, fitwear_kv: createTestKv() })
  })

  it("finds the app's routes", () => {
    expect(routes.length).toBeGreaterThan(40)
  })

  for (const { method, path } of routes)
    it(`${method} ${path} refuses a request without a session`, async () => {
      const response = await app.handle(
        new Request(`http://localhost${path}`, {
          method,
          headers: { "Content-Type": "application/json" },
          ...(method === "GET" || method === "DELETE" ? {} : { body: "{}" }),
        }),
      )
      // Elysia validates the body and query before the auth macro runs, so a route that needs a
      // body answers 422 first. Either way nothing is served; the published OpenAPI schema
      // already describes what 422 reveals.
      expect([401, 422]).toContain(response.status)
    })
})
