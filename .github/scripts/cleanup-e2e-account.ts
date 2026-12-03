import fs from "node:fs"
import path from "node:path"

type QueryResult = { results: Record<string, unknown>[]; meta: { changes: number } }
type Query = (sql: string, params: string[]) => Promise<QueryResult>
type Snapshot = {
  version: 3
  cloudflareAccountId: string
  databaseId: string
  userId: string
  sessionIds: string[]
  mealIds: string[]
  workoutIds: string[]
}
type Options = {
  email: string
  statePath: string
  cloudflareAccountId: string
  databaseId: string
  query: Query
}

export function createD1Query({
  cloudflareAccountId,
  databaseId,
  token,
  fetcher = fetch,
}: {
  cloudflareAccountId: string
  databaseId: string
  token: string
  fetcher?: typeof fetch
}): Query {
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cloudflareAccountId)}/d1/database/${encodeURIComponent(databaseId)}/query`
  return async (sql, params) => {
    let response: Response
    try {
      response = await fetcher(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ sql, params }),
      })
    } catch {
      throw new Error("D1 request failed")
    }
    if (!response.ok) {
      // Report only numeric Cloudflare error codes, never messages or query parameters.
      let codes: number[] = []
      let reason = ""
      try {
        const body = await response.json()
        if (Array.isArray(body?.errors)) {
          codes = body.errors
            .map((error: { code?: unknown }) => error?.code)
            .filter(Number.isSafeInteger)
          const messages = body.errors.map((error: { message?: unknown }) =>
            typeof error?.message === "string" ? error.message : "",
          )
          if (messages.some((message: string) => /no such table/i.test(message)))
            reason = "; missing table"
          else if (messages.some((message: string) => /no such column/i.test(message)))
            reason = "; missing column"
          else if (messages.some((message: string) => /syntax error/i.test(message)))
            reason = "; SQL syntax error"
        }
      } catch {}
      const operation = sql.startsWith('SELECT "id" FROM "user"')
        ? "account lookup"
        : sql.startsWith('SELECT "id" FROM "session"')
          ? "session lookup"
          : sql.startsWith('SELECT "id" FROM "meal_logs"')
            ? "meal lookup"
            : sql.startsWith('SELECT "id" FROM "workout_sessions"')
              ? "workout lookup"
              : "cleanup"
      throw new Error(
        `D1 ${operation} failed (HTTP ${response.status}${codes.length ? `; codes: ${codes.join(", ")}` : ""}${reason})`,
      )
    }
    let body
    try {
      body = await response.json()
    } catch {
      throw new Error("D1 returned invalid JSON")
    }
    // Never echo API error bodies: they may include SQL parameters or credentials.
    const result = body?.result?.[0]
    if (
      body?.success !== true ||
      !Array.isArray(body.errors) ||
      body.errors.length !== 0 ||
      !Array.isArray(body.result) ||
      body.result.length !== 1 ||
      result?.success !== true ||
      !Array.isArray(result.results) ||
      !Number.isSafeInteger(result.meta?.changes) ||
      result.meta.changes < 0
    ) {
      throw new Error("D1 query failed or returned an invalid result")
    }
    return result as QueryResult
  }
}

function readSnapshot(options: Options): Snapshot {
  let state
  try {
    state = JSON.parse(fs.readFileSync(options.statePath, "utf8"))
  } catch {
    throw new Error("Cleanup snapshot is missing or unreadable; refusing to delete account data")
  }
  const validIds = (ids: unknown) =>
    Array.isArray(ids) &&
    ids.every((id: unknown) => typeof id === "string" && id.length > 0) &&
    new Set(ids).size === ids.length
  if (
    state?.version !== 3 ||
    state.cloudflareAccountId !== options.cloudflareAccountId ||
    state.databaseId !== options.databaseId ||
    typeof state.userId !== "string" ||
    !state.userId ||
    !validIds(state.sessionIds) ||
    !validIds(state.mealIds) ||
    !validIds(state.workoutIds)
  ) {
    throw new Error("Cleanup snapshot is invalid or targets a different database")
  }
  return state as Snapshot
}

async function accountId({ query, email }: Options, expectedId?: string) {
  const { results } = await query('SELECT "id" FROM "user" WHERE "email" = ?', [email])
  const id = results[0]?.id
  if (results.length !== 1 || typeof id !== "string" || !id || (expectedId && id !== expectedId)) {
    throw new Error("Dedicated E2E account is missing or changed; refusing account cleanup")
  }
  return id
}

function idsFrom(results: unknown[], label: string) {
  return results.map((row) => {
    const id = (row as { id?: unknown }).id
    if (typeof id !== "string" || !id) throw new Error(`D1 returned an invalid ${label} ID`)
    return id
  })
}

async function sessionIds(query: Query, userId: string) {
  const { results } = await query('SELECT "id" FROM "session" WHERE "userId" = ?', [userId])
  return idsFrom(results, "session")
}

async function mealIds(query: Query, userId: string) {
  const { results } = await query('SELECT "id" FROM "meal_logs" WHERE "userId" = ?', [userId])
  return idsFrom(results, "meal log")
}

async function workoutIds(query: Query, userId: string) {
  const { results } = await query('SELECT "id" FROM "workout_sessions" WHERE "userId" = ?', [
    userId,
  ])
  return idsFrom(results, "workout")
}

export async function runAccountCommand(command: "snapshot" | "cleanup", options: Options) {
  if (command === "snapshot") {
    const userId = await accountId(options)
    const sessions = await sessionIds(options.query, userId)
    const meals = await mealIds(options.query, userId)
    const workouts = await workoutIds(options.query, userId)
    await accountId(options, userId)
    const state: Snapshot = {
      version: 3,
      cloudflareAccountId: options.cloudflareAccountId,
      databaseId: options.databaseId,
      userId,
      sessionIds: sessions,
      mealIds: meals,
      workoutIds: workouts,
    }
    // Exclusive creation prevents accidentally replacing the pre-run baseline.
    fs.writeFileSync(options.statePath, JSON.stringify(state), { mode: 0o600, flag: "wx" })
    return {
      baselineSessions: sessions.length,
      deletedSessions: 0,
      baselineMeals: meals.length,
      deletedMeals: 0,
      baselineWorkouts: workouts.length,
      deletedWorkouts: 0,
    }
  }

  // Load and validate before making any API request, especially on a failed snapshot step.
  const state = readSnapshot(options)
  await accountId(options, state.userId)
  const baselineSessions = new Set(state.sessionIds)
  const baselineMeals = new Set(state.mealIds)
  const createdSessions = (await sessionIds(options.query, state.userId)).filter(
    (id) => !baselineSessions.has(id),
  )
  const createdMeals = (await mealIds(options.query, state.userId)).filter(
    (id) => !baselineMeals.has(id),
  )
  const baselineWorkouts = new Set(state.workoutIds)
  const createdWorkouts = (await workoutIds(options.query, state.userId)).filter(
    (id) => !baselineWorkouts.has(id),
  )
  if (createdMeals.length) {
    try {
      for (let offset = 0; offset < createdMeals.length; offset += 99) {
        const chunk = createdMeals.slice(offset, offset + 99)
        const { results } = await options.query(
          `SELECT "caloriesKcal" FROM "meal_items" WHERE "foodName" = ? AND "mealLogId" IN (${chunk.map(() => "?").join(", ")})`,
          ["E2E Offline Meal", ...chunk],
        )
        for (const row of results) {
          if (typeof row.caloriesKcal === "number" && Number.isFinite(row.caloriesKcal)) {
            console.log(`Synthetic E2E meal calories: ${row.caloriesKcal}`)
          }
        }
      }
    } catch {
      console.log("Synthetic E2E meal diagnostics unavailable.")
    }
  }
  let deletedSessions = 0
  let deletedMeals = 0
  // D1 permits 100 bound parameters: one account ID plus at most 99 IDs.
  for (let offset = 0; offset < createdSessions.length; offset += 99) {
    const chunk = createdSessions.slice(offset, offset + 99)
    const result = await options.query(
      `DELETE FROM "session" WHERE "userId" = ? AND "id" IN (${chunk.map(() => "?").join(", ")})`,
      [state.userId, ...chunk],
    )
    deletedSessions += result.meta.changes
  }
  // Delete items explicitly: do not depend on D1 enforcing the schema's cascade.
  for (let offset = 0; offset < createdMeals.length; offset += 99) {
    const chunk = createdMeals.slice(offset, offset + 99)
    await options.query(
      `DELETE FROM "meal_items" WHERE "mealLogId" IN (${chunk.map(() => "?").join(", ")})`,
      chunk,
    )
    const result = await options.query(
      `DELETE FROM "meal_logs" WHERE "userId" = ? AND "id" IN (${chunk.map(() => "?").join(", ")})`,
      [state.userId, ...chunk],
    )
    deletedMeals += result.meta.changes
  }
  let deletedWorkouts = 0
  for (let offset = 0; offset < createdWorkouts.length; offset += 99) {
    const chunk = createdWorkouts.slice(offset, offset + 99)
    await options.query(
      `DELETE FROM "workout_sets" WHERE "workoutSessionId" IN (${chunk.map(() => "?").join(", ")})`,
      chunk,
    )
    const result = await options.query(
      `DELETE FROM "workout_sessions" WHERE "userId" = ? AND "id" IN (${chunk.map(() => "?").join(", ")})`,
      [state.userId, ...chunk],
    )
    deletedWorkouts += result.meta.changes
  }
  await accountId(options, state.userId)
  if ((await workoutIds(options.query, state.userId)).some((id) => !baselineWorkouts.has(id))) {
    throw new Error("New E2E workouts remain after cleanup")
  }
  if ((await sessionIds(options.query, state.userId)).some((id) => !baselineSessions.has(id))) {
    throw new Error("New E2E sessions remain after cleanup")
  }
  if ((await mealIds(options.query, state.userId)).some((id) => !baselineMeals.has(id))) {
    throw new Error("New E2E meals remain after cleanup")
  }
  return {
    baselineSessions: baselineSessions.size,
    deletedSessions,
    baselineMeals: baselineMeals.size,
    deletedMeals,
    baselineWorkouts: baselineWorkouts.size,
    deletedWorkouts,
  }
}

function requiredEnv(name: string) {
  const value = process.env[name]
  if (!value?.trim()) throw new Error(`Missing required environment variable: ${name}`)
  return value
}

if (import.meta.main) {
  try {
    const command = process.argv[2]
    if (command !== "snapshot" && command !== "cleanup") {
      throw new Error("Usage: bun .github/scripts/cleanup-e2e-account.ts <snapshot|cleanup>")
    }
    const email = requiredEnv("E2E_TEST_EMAIL")
    const statePath = requiredEnv("E2E_CLEANUP_STATE")
    const cloudflareAccountId = requiredEnv("CLOUDFLARE_ACCOUNT_ID")
    const token = requiredEnv("CLOUDFLARE_API_TOKEN")
    const config = JSON.parse(
      fs.readFileSync(path.join(import.meta.dir, "../../apps/backend/wrangler.json"), "utf8"),
    )
    const productionDatabaseId = config.d1_databases?.find(
      (binding: { binding: string }) => binding.binding === "DB",
    )?.database_id
    const databaseId = requiredEnv("E2E_D1_DATABASE_ID")
    if (typeof productionDatabaseId !== "string" || !productionDatabaseId) {
      throw new Error("Backend Wrangler configuration has no production DB database ID")
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(databaseId)) {
      throw new Error("E2E_D1_DATABASE_ID must be a valid UUID")
    }
    if (databaseId.toLowerCase() === productionDatabaseId.toLowerCase()) {
      throw new Error("Refusing to run account cleanup against the production D1 database")
    }
    const counts = await runAccountCommand(command, {
      email,
      statePath,
      cloudflareAccountId,
      databaseId,
      query: createD1Query({ cloudflareAccountId, databaseId, token }),
    })
    console.log(
      `E2E account ${command}: account preserved; ${counts.baselineSessions} baseline sessions; ${counts.deletedSessions} new sessions deleted; ${counts.baselineMeals} baseline meals; ${counts.deletedMeals} new meals deleted; ${counts.baselineWorkouts} baseline workouts; ${counts.deletedWorkouts} new workouts deleted`,
    )
  } catch (error) {
    console.error(error instanceof Error ? error.message : "E2E account cleanup failed")
    process.exitCode = 1
  }
}
