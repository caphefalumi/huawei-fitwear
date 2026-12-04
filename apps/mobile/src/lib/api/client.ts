import axios, { type AxiosResponse, type InternalAxiosRequestConfig } from "axios"

import { env } from "@/config/env"
import { formatBody, formatHeaders, recordNetwork } from "@/lib/dev/debug-log"

export const API_BASE_URL = env.apiUrl

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code = "API_ERROR",
    public readonly details?: unknown,
    public readonly retryAfterSec?: number,
  ) {
    super(message)
    this.name = "ApiError"
  }

  get retryable() {
    return this.code === "NETWORK_ERROR" || this.code === "TIMEOUT" || this.status >= 500
  }
}

export type ApiErrorIntent = "load" | "save"

export function apiErrorMessage(
  error: unknown,
  subject = "your data",
  intent: ApiErrorIntent = "load",
): string {
  const saveSubject = subject === "your data" || subject === "that change" ? "your change" : subject
  if (!(error instanceof ApiError)) {
    return intent === "save"
      ? `Could not save ${saveSubject}. Try again.`
      : `Could not load ${subject}. Try again.`
  }
  if (error.status === 0 && error.code === "TIMEOUT") {
    return intent === "save"
      ? `Saving ${saveSubject} took too long. Your entries are still here. Try again.`
      : `Loading ${subject} took too long. Try again.`
  }
  if (error.status === 0 || error.code === "NETWORK_ERROR") {
    return intent === "save"
      ? `Could not connect to save ${saveSubject}. Check your connection and try again. Your entries are still here.`
      : `Could not connect to load ${subject}. Check your connection and try again.`
  }
  if (error.status === 401) return "Your session expired. Sign in again."
  if (error.status === 403) return "You don't have access to this information."
  if (error.status === 404) return "This item no longer exists."
  if (error.status === 429) return "Too many requests. Wait a moment, then try again."
  if (error.status === 400 || error.status === 422) {
    return "Some information needs attention. Check the fields and try again."
  }
  if (error.status >= 500) return "Something went wrong on our end. Try again."
  return intent === "save"
    ? `Could not save ${saveSubject}. Try again.`
    : `Could not load ${subject}. Try again.`
}

const AUTH_ERROR_FALLBACK = "Something went wrong. Try again."

/** Owned copy for auth flows — never surface raw API `message` values. */
const AUTH_ERRORS_BY_CODE: Record<string, string> = {
  INVALID_SESSION: "Could not complete sign-in. Try again.",
  ACCOUNT_LOCKED: "Account locked. Reset your password to regain access.",
  RATE_LIMITED: "Too many attempts. Reset your password or try again later.",
  NETWORK_ERROR: "Can't connect. Check your connection and try again.",
  TIMEOUT: "Can't connect. Check your connection and try again.",
}

const AUTH_ERRORS_BY_STATUS: Record<number, string> = {
  400: "Check the information you entered and try again.",
  401: "We could not sign you in. Check your email and password and try again.",
  403: "You don't have access to this account.",
  404: "We could not find an account with that information.",
  409: "This email is already linked to an account. Sign in or use a different email.",
  410: "Account deletion has completed. Create a new account to continue.",
  422: "Some information needs attention. Check the fields and try again.",
  429: "Too many requests. Wait a moment, then try again.",
  503: "Sign-in is temporarily unavailable. Try again later.",
}

export function userFacingAuthError(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return AUTH_ERROR_FALLBACK
  }
  const byCode = AUTH_ERRORS_BY_CODE[error.code]
  if (byCode) return byCode
  if (error.status >= 500) {
    return "Something went wrong on our end. Try again."
  }
  const byStatus = AUTH_ERRORS_BY_STATUS[error.status]
  if (byStatus) return byStatus
  return AUTH_ERROR_FALLBACK
}

export function userFacingSessionError(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return "Could not restore your session. Sign in again."
  }
  if (error.code === "NETWORK_ERROR" || error.code === "TIMEOUT") {
    return "Could not restore your session. Sign in again when you're back online."
  }
  if (error.status === 401) {
    return "Your session expired. Sign in again."
  }
  if (error.status >= 500) {
    return "Something went wrong on our end. Sign in again."
  }
  return "Could not restore your session. Sign in again."
}

export type PasswordResetPhase = "request" | "verify" | "complete"

const PASSWORD_RESET_FALLBACK: Record<PasswordResetPhase, string> = {
  request: "Could not request a password reset. Try again.",
  verify: "This reset code is invalid or expired.",
  complete: "Could not reset your password. Try again.",
}

export function userFacingPasswordResetError(error: unknown, phase: PasswordResetPhase): string {
  if (!(error instanceof ApiError)) {
    return PASSWORD_RESET_FALLBACK[phase]
  }
  const byCode = AUTH_ERRORS_BY_CODE[error.code]
  if (byCode) return byCode
  if (phase === "request" && error.status === 503) {
    return "Password reset is temporarily unavailable. Try again later."
  }
  if (error.status >= 500) {
    return "Something went wrong on our end. Try again."
  }
  if (error.status === 429) {
    return AUTH_ERRORS_BY_STATUS[429]
  }
  if (phase === "verify" && (error.status === 400 || error.status === 422)) {
    return "This reset code is invalid or expired."
  }
  if (phase === "complete" && error.status === 400) {
    return "This reset token is invalid or expired. Request a new code."
  }
  if (phase === "complete" && error.status === 422) {
    return AUTH_ERRORS_BY_STATUS[422]
  }
  if (error.status === 400 || error.status === 422) {
    return AUTH_ERRORS_BY_STATUS[error.status]
  }
  return PASSWORD_RESET_FALLBACK[phase]
}

export function userFacingAccountDeleteError(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return "Could not delete your account. Try again."
  }
  if (error.code === "NETWORK_ERROR" || error.code === "TIMEOUT") {
    return "Could not connect to delete your account. Check your connection and try again."
  }
  if (error.status >= 500) {
    return "Something went wrong on our end. Try again."
  }
  return "Could not delete your account. Try again."
}

const REQUEST_TIMEOUT_MS = 12_000
let apiToken: string | null = null
let accountRequestsPaused = false
const expirationListeners = new Set<() => void>()
const apiClient = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: false,
  timeout: REQUEST_TIMEOUT_MS,
})

// Capture the bearer before dispatch; sign-out may clear it in the same turn.
apiClient.interceptors.request.use(
  (config) => {
    if (apiToken) config.headers.set("Authorization", `Bearer ${apiToken}`)
    return config
  },
  undefined,
  { synchronous: true },
)

function retryAfterSeconds(details: unknown, header: unknown): number | undefined {
  if (details && typeof details === "object" && "retryAfterSec" in details) {
    const seconds = details.retryAfterSec
    if (typeof seconds === "number" && Number.isFinite(seconds) && seconds >= 0) {
      return Math.ceil(seconds)
    }
  }
  if (typeof header !== "string") return undefined
  const value = header.trim()
  if (/^\d+$/.test(value)) {
    const seconds = Number(value)
    return Number.isFinite(seconds) ? seconds : undefined
  }
  if (/^[+-]?\d/.test(value)) return undefined
  const deadline = Date.parse(value)
  return Number.isFinite(deadline)
    ? Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
    : undefined
}

const requestStartedAt = new WeakMap<object, number>()

// Synchronous, like the bearer interceptor above: an async interceptor would defer the whole chain.
apiClient.interceptors.request.use(
  (config) => {
    requestStartedAt.set(config, Date.now())
    return config
  },
  undefined,
  { synchronous: true },
)

function recordExchange(
  config: InternalAxiosRequestConfig | undefined,
  response?: AxiosResponse,
  error?: string,
) {
  if (!config) return
  const started = requestStartedAt.get(config)
  recordNetwork({
    method: (config.method ?? "get").toUpperCase(),
    url: apiClient.getUri(config),
    status: response?.status ?? null,
    durationMs: started === undefined ? 0 : Date.now() - started,
    requestHeaders: formatHeaders(config.headers),
    requestBody: formatBody(config.data),
    responseHeaders: formatHeaders(response?.headers),
    responseBody: response ? formatBody(response.data) : null,
    error,
  })
}

apiClient.interceptors.response.use(
  (response) => {
    recordExchange(response.config, response)
    return response
  },
  (cause: unknown) => {
    if (axios.isAxiosError(cause)) {
      recordExchange(cause.config, cause.response, cause.message)
    }
    return handleApiFailure(cause)
  },
)

function handleApiFailure(cause: unknown): Promise<never> {
  // Aborts are not connection failures and must remain recognizable to Query.
  if (axios.isCancel(cause)) return Promise.reject(cause)
  if (!axios.isAxiosError(cause)) return Promise.reject(cause)

  const response = cause.response
  if (response) {
    if (
      response.status === 401 &&
      apiToken &&
      cause.config?.headers.get("Authorization") === `Bearer ${apiToken}`
    ) {
      apiToken = null
      for (const listener of expirationListeners) listener()
    }
    const data: unknown = response.data
    const error = data && typeof data === "object" ? (data as Record<string, unknown>) : {}
    return Promise.reject(
      new ApiError(
        typeof error.message === "string" ? error.message : "The request could not be completed.",
        response.status,
        typeof error.code === "string" ? error.code : "API_ERROR",
        data,
        retryAfterSeconds(data, response.headers["retry-after"]),
      ),
    )
  }
  if (cause.code === "ECONNABORTED" || cause.code === "ETIMEDOUT") {
    return Promise.reject(new ApiError("The request timed out.", 0, "TIMEOUT"))
  }
  if (cause.code === "ERR_NETWORK") {
    return Promise.reject(
      new ApiError(
        "Could not reach the server. Check your connection and try again.",
        0,
        "NETWORK_ERROR",
      ),
    )
  }
  return Promise.reject(new ApiError("The request could not be sent.", 0, "REQUEST_ERROR"))
}

export function setApiToken(token: string | null) {
  apiToken = token
}

export function pauseAccountRequests(paused: boolean) {
  accountRequestsPaused = paused
}

export function onSessionExpired(listener: () => void) {
  expirationListeners.add(listener)
  return () => {
    expirationListeners.delete(listener)
  }
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string
    body?: unknown
    signal?: AbortSignal
    validateSession?: true
    timeoutMs?: number
  } = {},
): Promise<T> {
  if (!path.startsWith("/") || path.startsWith("//")) {
    throw new ApiError("API paths must begin with a single slash.", 0, "INVALID_PATH")
  }
  if (apiToken && accountRequestsPaused && !options.validateSession) {
    throw new ApiError("Reconnect to use this feature.", 0, "OFFLINE")
  }
  const response = await apiClient.request<T>({
    url: path,
    method: options.method ?? "GET",
    data: options.body,
    headers: {
      Accept: "application/json",
      ...(options.body instanceof FormData
        ? { "Content-Type": "multipart/form-data" }
        : options.body !== undefined
          ? { "Content-Type": "application/json" }
          : {}),
    },
    signal: options.signal,
    ...(options.timeoutMs ? { timeout: options.timeoutMs } : {}),
  })
  return response.data
}
