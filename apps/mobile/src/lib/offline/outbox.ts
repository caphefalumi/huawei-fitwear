/**
 * Writes made while the server cannot be reached. They are kept in the phone's database and sent
 * in order once it can, so only requests that are safe to send twice belong here.
 */
import { onlineManager, type QueryClient } from "@tanstack/react-query"
import { useSyncExternalStore } from "react"
import { AppState } from "react-native"

import { showToast } from "@/components/feedback/toast"
import { captureException } from "@/lib/analytics/posthog"
import { ApiError, apiRequest } from "@/lib/api/client"
import { addOutboxRow, readOutboxRows, removeOutboxRow } from "@/lib/storage/database"

export type PendingWrite = {
  /** The same ID for the same change, so queuing it twice keeps one. */
  id: string
  path: string
  method: "POST" | "PUT" | "DELETE"
  body?: unknown
  /** What it is, for the message if the server refuses it: "workout", "weight", "meal". */
  label: string
}

export const QUEUED_MESSAGE = "Saved on this phone. It uploads when you're back online."

const RETRY_MS = 30_000

let count = 0
const listeners = new Set<() => void>()
let uploading: Promise<void> | null = null
let onUploaded: () => void = () => {}
/** Whose uploads are running: `null` once signed out. */
let signedIn: string | null | undefined

export const isUnreachable = (error: unknown) => error instanceof ApiError && error.status === 0

/** Anything that may succeed later: no connection, a server fault, or a request to wait. */
const isTemporary = (error: unknown) =>
  !(error instanceof ApiError) ||
  error.status === 0 ||
  error.status >= 500 ||
  [401, 408, 429].includes(error.status)

function setCount(next: number) {
  count = next
  for (const listener of listeners) listener()
}

const refreshCount = async (userId: string) => setCount((await readOutboxRows(userId)).length)

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** How many writes are waiting to upload. */
export const usePendingUploads = () =>
  useSyncExternalStore(
    subscribe,
    () => count,
    () => count,
  )

async function upload(userId: string) {
  let sent = 0
  for (const row of await readOutboxRows(userId)) {
    // Never send one account's change with the next account's sign-in.
    if (signedIn !== undefined && signedIn !== userId) return
    const write = JSON.parse(row.payload) as PendingWrite
    try {
      await apiRequest(write.path, { method: write.method, body: write.body })
      sent++
    } catch (error) {
      // Already gone is what a delete wanted.
      const gone = write.method === "DELETE" && error instanceof ApiError && error.status === 404
      if (!gone) {
        if (isTemporary(error)) break
        captureException(error)
        showToast({ message: `A saved ${write.label} was refused by the server and removed.` })
      }
    }
    await removeOutboxRow(row)
  }
  await refreshCount(userId)
  if (sent) onUploaded()
}

/** Sends what is waiting, one upload at a time. */
export function flushOutbox(userId: string): Promise<void> {
  uploading ??= upload(userId)
    .catch((error) => {
      captureException(error)
    })
    .finally(() => {
      uploading = null
    })
  return uploading
}

async function queue(userId: string, write: PendingWrite) {
  const row = { id: write.id, userId, payload: JSON.stringify(write), createdAt: Date.now() }
  await addOutboxRow(row)
  await refreshCount(userId)
}

const waiting = async (userId: string) => (await readOutboxRows(userId).catch(() => [])).length > 0

/**
 * Runs `send` now, or keeps `write` for later if the server cannot be reached or earlier writes
 * are still waiting. Any other failure is thrown.
 */
export async function sendOrQueue<T>(
  userId: string,
  write: PendingWrite,
  send: () => Promise<T>,
): Promise<{ queued: false; result: T } | { queued: true }> {
  // Earlier writes go first: this one may depend on them.
  if (await waiting(userId)) {
    await flushOutbox(userId)
    if (await waiting(userId)) {
      await queue(userId, write)
      return { queued: true }
    }
  }
  try {
    return { queued: false, result: await send() }
  } catch (error) {
    if (!isUnreachable(error)) throw error
    await queue(userId, write)
    return { queued: true }
  }
}

/** Uploads on reconnect, on return to the app and every 30 s while something is waiting. */
export function startOutbox(client: QueryClient, userId: string) {
  signedIn = userId
  onUploaded = () => {
    for (const root of ["meals", "workouts", "health"]) {
      void client.invalidateQueries({ queryKey: [root, userId] })
    }
  }
  const flush = () => {
    if (onlineManager.isOnline()) void flushOutbox(userId)
  }
  void refreshCount(userId)
    .then(flush)
    .catch(() => {})
  const online = onlineManager.subscribe(flush)
  const foreground = AppState.addEventListener("change", (state) => {
    if (state === "active") flush()
  })
  const timer = setInterval(() => {
    if (count) flush()
  }, RETRY_MS)
  return () => {
    online()
    foreground?.remove()
    clearInterval(timer)
    onUploaded = () => {}
    signedIn = null
    setCount(0)
  }
}
