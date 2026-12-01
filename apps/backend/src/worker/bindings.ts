import { AsyncLocalStorage } from "node:async_hooks"

import type { EmailMessage } from "../modules/email/queue"

export type WorkerBindings = Partial<
  Pick<Env, "DB" | "fitwear_kv" | "AI" | "MEAL_IMAGES" | "IMAGES" | "EMAIL_QUEUE">
> & {
  RESEND_API_KEY?: string
  RESEND_FROM?: string
  RESEND_WELCOME_TEMPLATE_ID?: string
  RESEND_PASSWORD_RESET_TEMPLATE_ID?: string
  FOOD_API_URL?: string
  FOOD_API_KEY?: string
}

const requestBindings = new AsyncLocalStorage<WorkerBindings>()

export function withWorkerBindings<T>(env: WorkerBindings, run: () => T): T {
  return requestBindings.run(env, run)
}

export function getDatabaseBinding(): D1Database | undefined {
  return requestBindings.getStore()?.DB
}

export function getKv(): KVNamespace | undefined {
  return requestBindings.getStore()?.fitwear_kv
}

export function getEmailConfig() {
  const bindings = requestBindings.getStore()
  return {
    apiKey: bindings?.RESEND_API_KEY,
    from: bindings?.RESEND_FROM,
    welcomeTemplateId: bindings?.RESEND_WELCOME_TEMPLATE_ID,
    passwordResetTemplateId: bindings?.RESEND_PASSWORD_RESET_TEMPLATE_ID,
  }
}

export function getEmailQueue(): Queue<EmailMessage> | undefined {
  return requestBindings.getStore()?.EMAIL_QUEUE
}

export function getAi(): Ai | undefined {
  return requestBindings.getStore()?.AI
}

/** The self-hosted meal detector. Undefined until both its address and key are set. */
export function getFoodDetector(): { url: string; key: string } | undefined {
  const bindings = requestBindings.getStore()
  const url = bindings?.FOOD_API_URL
  const key = bindings?.FOOD_API_KEY
  return url && key ? { url, key } : undefined
}

export function getImageTransformer(): ImagesBinding | undefined {
  return requestBindings.getStore()?.IMAGES
}

export function getMealImages(): R2Bucket | undefined {
  return requestBindings.getStore()?.MEAL_IMAGES
}
