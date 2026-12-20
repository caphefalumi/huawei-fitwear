import { openDatabaseAsync, type SQLiteDatabase } from "expo-sqlite"

/** The app's one database on the phone: workout drafts, the offline read cache and pending writes. */

export type CacheRow = { key: string; data: string; updatedAt: number }
export type OutboxRow = { id: string; userId: string; payload: string; createdAt: number }

let connection: Promise<SQLiteDatabase> | undefined
let pending = Promise.resolve()

async function open() {
  const db = await openDatabaseAsync("voochealth.db")
  try {
    await db.execAsync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS session_drafts (
        user_id TEXT PRIMARY KEY NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS query_cache (
        user_id TEXT NOT NULL,
        key TEXT NOT NULL,
        data TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, key)
      );
      CREATE INDEX IF NOT EXISTS idx_query_cache_updated_at ON query_cache(updated_at);
      CREATE TABLE IF NOT EXISTS outbox (
        id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, id)
      );
      CREATE INDEX IF NOT EXISTS idx_outbox_user_created ON outbox(user_id, created_at);
    `)
    return db
  } catch (error) {
    await db.closeAsync()
    throw error
  }
}

function run<T>(operation: (db: SQLiteDatabase) => Promise<T>): Promise<T> {
  // Preserve call order across autosave, discard, and a rapid return to the screen.
  const result = pending.then(async () => {
    connection ??= open().catch((error) => {
      connection = undefined
      throw error
    })
    return operation(await connection)
  })
  pending = result.then(
    () => undefined,
    () => undefined,
  )
  return result
}

export function readDraftPayload(userId: string) {
  return run(async (db) => {
    const row = await db.getFirstAsync<{ payload: string }>(
      "SELECT payload FROM session_drafts WHERE user_id = ?",
      userId,
    )
    return row?.payload ?? null
  })
}

export async function writeDraftPayload(userId: string, payload: string) {
  await run((db) =>
    db.runAsync(
      `INSERT INTO session_drafts (user_id, payload) VALUES (?, ?)
       ON CONFLICT(user_id) DO UPDATE SET payload = excluded.payload`,
      userId,
      payload,
    ),
  )
}

export async function clearDraftPayload(userId: string) {
  await run((db) => db.runAsync("DELETE FROM session_drafts WHERE user_id = ?", userId))
}

export function readCacheRows(userId: string): Promise<CacheRow[]> {
  return run((db) =>
    db.getAllAsync<CacheRow>(
      "SELECT key, data, updated_at AS updatedAt FROM query_cache WHERE user_id = ?",
      userId,
    ),
  )
}

export async function writeCacheRow(userId: string, row: CacheRow) {
  await run((db) =>
    db.runAsync(
      `INSERT INTO query_cache (user_id, key, data, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
      userId,
      row.key,
      row.data,
      row.updatedAt,
    ),
  )
}

export async function pruneCacheRows(before: number) {
  await run((db) => db.runAsync("DELETE FROM query_cache WHERE updated_at < ?", before))
}

export async function clearCacheRows() {
  await run((db) => db.runAsync("DELETE FROM query_cache"))
}

export async function addOutboxRow(row: OutboxRow) {
  await run((db) =>
    db.runAsync(
      "INSERT OR REPLACE INTO outbox (id, user_id, payload, created_at) VALUES (?, ?, ?, ?)",
      row.id,
      row.userId,
      row.payload,
      row.createdAt,
    ),
  )
}

/** Oldest first, the order they must reach the server in. */
export function readOutboxRows(userId: string): Promise<OutboxRow[]> {
  return run((db) =>
    db.getAllAsync<OutboxRow>(
      `SELECT id, user_id AS userId, payload, created_at AS createdAt FROM outbox
       WHERE user_id = ? ORDER BY created_at, rowid`,
      userId,
    ),
  )
}

/** Removes the row as it was sent: a newer value queued under the same ID stays. */
export async function removeOutboxRow({ userId, id, payload }: OutboxRow) {
  await run((db) =>
    db.runAsync(
      "DELETE FROM outbox WHERE user_id = ? AND id = ? AND payload = ?",
      userId,
      id,
      payload,
    ),
  )
}

export async function clearOutboxRows(userId: string) {
  await run((db) => db.runAsync("DELETE FROM outbox WHERE user_id = ?", userId))
}
