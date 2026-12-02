import { File, Paths } from "expo-file-system"
import { Platform } from "react-native"
import type { StoreApi } from "zustand"

import { captureException } from "@/lib/analytics/posthog"

const fileName = (owner: string, name: string) => `${name}-${encodeURIComponent(owner)}.json`

/** The text of one of the account's files on this device, or null when it has none. */
export function readAccountFile(owner: string, name: string): string | null {
  const key = fileName(owner, name)
  if (Platform.OS === "web") return globalThis.localStorage?.getItem(key) ?? null
  const file = new File(Paths.document, key)
  return file.exists ? file.textSync() : null
}

/** Replaces one of the account's files whole, so an interrupted write never leaves half of one. */
export function writeAccountFile(owner: string, name: string, text: string) {
  const key = fileName(owner, name)
  if (Platform.OS === "web") {
    if (!globalThis.localStorage) throw new Error("Storage is unavailable")
    globalThis.localStorage.setItem(key, text)
    return
  }
  const saved = new File(Paths.document, key)
  const temporary = new File(Paths.document, `${key}.part`)
  try {
    temporary.create({ overwrite: true })
    temporary.writeSync(text)
    temporary.moveSync(saved, { overwrite: true })
  } finally {
    if (temporary.uri !== saved.uri && temporary.exists) temporary.delete()
  }
}

/**
 * Keeps some of a store's fields in one of the account's files: loads them, with the defaults for
 * any not saved or not valid, then writes each change. The returned function stops saving and
 * puts the defaults back, so the next account to sign in never sees this one's settings.
 */
export function keepForAccount<T extends object>(
  store: Pick<StoreApi<T>, "getState" | "getInitialState" | "setState" | "subscribe">,
  owner: string,
  name: string,
  keys: readonly (keyof T)[],
  /** The fields of `saved` that are valid; the rest fall back to their defaults. */
  parse: (saved: Record<string, unknown>) => Partial<T>,
) {
  const pick = (state: T) =>
    Object.fromEntries(keys.map((key) => [key, state[key]])) as unknown as Partial<T>
  let saved: Partial<T> = {}
  try {
    const text = readAccountFile(owner, name)
    const data: unknown = text ? JSON.parse(text) : null
    if (data && typeof data === "object" && !Array.isArray(data)) {
      saved = parse(data as Record<string, unknown>)
    }
  } catch (error) {
    captureException(error)
  }
  store.setState({ ...pick(store.getInitialState()), ...saved })

  let last = JSON.stringify(pick(store.getState()))
  const unsubscribe = store.subscribe((state) => {
    const text = JSON.stringify(pick(state))
    if (text === last) return
    last = text
    try {
      writeAccountFile(owner, name, text)
    } catch (error) {
      captureException(error)
    }
  })
  return () => {
    unsubscribe()
    store.setState(pick(store.getInitialState()))
  }
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value)

export const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string")

/** A record of numbers within [min, max], or undefined if any entry is not one. */
export const numberRecord = (value: unknown, min: number, max: number) =>
  isRecord(value) &&
  Object.values(value).every(
    (item) => typeof item === "number" && Number.isFinite(item) && item >= min && item <= max,
  )
    ? (value as Record<string, number>)
    : undefined
