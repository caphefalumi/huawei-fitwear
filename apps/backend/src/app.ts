import { cors } from "@elysiajs/cors"
import { Elysia } from "elysia"
import { CloudflareAdapter } from "elysia/adapter/cloudflare-worker"

import { auth } from "./modules/auth"
import { coach } from "./modules/coach"
import { exercises } from "./modules/exercises"
import { foods } from "./modules/foods"
import { health } from "./modules/health"
import { meals } from "./modules/meals"
import { mealAnalysis } from "./modules/meals/analysis"
import { targets } from "./modules/targets"
import { user } from "./modules/user"
import { workouts } from "./modules/workouts"
import { fitwearOpenapi } from "./openapi-config"

export function buildFitwearApp() {
  return (
    new Elysia({ adapter: CloudflareAdapter })
      .use(
        cors({
          origin: true,
          methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
          allowedHeaders: ["Content-Type", "Authorization"],
          exposeHeaders: ["Content-Length"],
          maxAge: 600,
          credentials: false,
        }),
      )
      // An unexpected error is logged for Workers Logs, never sent to the caller: its message can
      // name tables, bindings or upstream services. Validation, not-found and deliberate statuses
      // keep their own responses.
      .onError(({ code, error, request, set }) => {
        if (code !== "UNKNOWN" && code !== "INTERNAL_SERVER_ERROR") return
        console.error(`${request.method} ${new URL(request.url).pathname} failed`, error)
        set.status = 500
        return { success: false, message: "Something went wrong. Try again." }
      })
      .use(fitwearOpenapi)
      .use(auth)
      .use(user)
      .use(foods)
      .use(targets)
      .use(meals)
      .use(mealAnalysis)
      .use(exercises)
      .use(workouts)
      .use(health)
      .use(coach)
      .get("/", () => ({
        name: "VoocHealth Backend API",
        status: "online",
        framework: "ElysiaJS",
        docs: "/swagger",
        openapi: "/swagger/json",
      }))
  )
}

export const app = buildFitwearApp().compile()
