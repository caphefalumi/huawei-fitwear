// Web is used for UI testing only. Everything here lasts until the page reloads.
import type { CacheRow, OutboxRow } from "./database"

const drafts = new Map<string, string>()
const cache = new Map<string, CacheRow & { userId: string }>()
const outbox = new Map<string, OutboxRow>()

export async function readDraftPayload(userId: string) {
  return drafts.get(userId) ?? null
}

export async function writeDraftPayload(userId: string, payload: string) {
  drafts.set(userId, payload)
}

export async function clearDraftPayload(userId: string) {
  drafts.delete(userId)
}

export async function readCacheRows(userId: string): Promise<CacheRow[]> {
  return [...cache.values()].filter((row) => row.userId === userId)
}

export async function writeCacheRow(userId: string, row: CacheRow) {
  cache.set(`${userId} ${row.key}`, { ...row, userId })
}

export async function pruneCacheRows(before: number) {
  for (const [key, row] of cache) if (row.updatedAt < before) cache.delete(key)
}

export async function clearCacheRows() {
  cache.clear()
}

export async function addOutboxRow(row: OutboxRow) {
  outbox.set(`${row.userId} ${row.id}`, row)
}

export async function readOutboxRows(userId: string): Promise<OutboxRow[]> {
  return [...outbox.values()]
    .filter((row) => row.userId === userId)
    .sort((a, b) => a.createdAt - b.createdAt)
}

export async function removeOutboxRow({ userId, id, payload }: OutboxRow) {
  const key = `${userId} ${id}`
  if (outbox.get(key)?.payload === payload) outbox.delete(key)
}

export async function clearOutboxRows(userId: string) {
  for (const [id, row] of outbox) if (row.userId === userId) outbox.delete(id)
}
