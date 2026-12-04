import { create } from "zustand"

/**
 * In-memory record of API calls and console output, shown by Developer options. It keeps the
 * newest entries only and never leaves the device. Secrets are masked and long values cut short
 * before they are stored.
 */

const MAX_ENTRIES = 300
const MAX_TEXT = 8_000
const MAX_STRING = 500
const SECRET_KEY = /password|token|secret|authorization|cookie|api[-_]?key/i

export type NetworkEntry = {
  kind: "network"
  id: number
  at: number
  method: string
  url: string
  status: number | null
  durationMs: number
  requestHeaders: Record<string, string>
  requestBody: string | null
  responseHeaders: Record<string, string>
  responseBody: string | null
  error?: string
}

export type LogEntry = {
  kind: "log"
  id: number
  at: number
  level: "log" | "info" | "warn" | "error"
  message: string
}

export type DebugEntry = NetworkEntry | LogEntry

type DebugLogState = {
  entries: DebugEntry[]
  clear: () => void
}

let nextId = 1

export const useDebugLog = create<DebugLogState>((set) => ({
  entries: [],
  clear: () => set({ entries: [] }),
}))

function push(entry: DebugEntry) {
  useDebugLog.setState((state) => ({ entries: [...state.entries, entry].slice(-MAX_ENTRIES) }))
}

export function recordNetwork(entry: Omit<NetworkEntry, "kind" | "id" | "at">) {
  push({ kind: "network", id: nextId++, at: Date.now(), ...entry })
}

function recordLog(level: LogEntry["level"], message: string) {
  push({ kind: "log", id: nextId++, at: Date.now(), level, message: truncate(message) })
}

function truncate(text: string) {
  if (text.length <= MAX_TEXT) return text
  return `${text.slice(0, MAX_TEXT)}\n… ${text.length - MAX_TEXT} more characters`
}

/** Masks secret-looking keys and replaces long strings, such as base64 photos, with their length. */
export function redact(value: unknown): unknown {
  if (typeof value === "string") {
    return value.length > MAX_STRING ? `[${value.length} characters]` : value
  }
  if (Array.isArray(value)) return value.map(redact)
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        SECRET_KEY.test(key) ? "[redacted]" : redact(item),
      ]),
    )
  }
  return value
}

/** Readable text for a request or response body. */
export function formatBody(data: unknown): string | null {
  if (data === undefined || data === null || data === "") return null
  if (typeof FormData !== "undefined" && data instanceof FormData) return "[multipart form data]"
  if (typeof data === "string") {
    try {
      return truncate(JSON.stringify(redact(JSON.parse(data)), null, 2))
    } catch {
      return truncate(data)
    }
  }
  try {
    return truncate(JSON.stringify(redact(data), null, 2))
  } catch {
    return "[unreadable]"
  }
}

/** Header names and values, with credentials masked. */
export function formatHeaders(headers: unknown): Record<string, string> {
  const source =
    headers && typeof (headers as { toJSON?: unknown }).toJSON === "function"
      ? (headers as { toJSON: () => Record<string, unknown> }).toJSON()
      : ((headers ?? {}) as Record<string, unknown>)
  return Object.fromEntries(
    Object.entries(source)
      .filter(([, value]) => value !== undefined && value !== null)
      .map(([name, value]) => {
        const lower = name.toLowerCase()
        if (lower === "authorization") {
          return [name, String(value).startsWith("Bearer ") ? "Bearer [redacted]" : "[redacted]"]
        }
        if (lower === "cookie" || lower === "set-cookie") return [name, "[redacted]"]
        return [name, String(value)]
      }),
  )
}

function describe(arg: unknown): string {
  if (typeof arg === "string") return arg
  if (arg instanceof Error) return `${arg.name}: ${arg.message}`
  try {
    return JSON.stringify(redact(arg)) ?? String(arg)
  } catch {
    return String(arg)
  }
}

let consoleCaptured = false

/** Copies console output into the log. Installed once; the original console still prints. */
export function captureConsole() {
  if (consoleCaptured) return
  consoleCaptured = true
  for (const level of ["log", "info", "warn", "error"] as const) {
    const original = console[level].bind(console)
    console[level] = (...args: unknown[]) => {
      original(...args)
      recordLog(level, args.map(describe).join(" "))
    }
  }
}
