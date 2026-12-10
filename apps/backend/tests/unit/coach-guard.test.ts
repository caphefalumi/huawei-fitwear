import { describe, expect, it } from "bun:test"

import { moderate } from "../../src/modules/coach/guard"

/** A guard model that gives each reply in turn, then repeats the last. */
function guardAi(...replies: string[]) {
  let calls = 0
  const ai = {
    run: async () => ({ response: replies[Math.min(calls++, replies.length - 1)] }),
  } as unknown as Ai
  return { ai, calls: () => calls }
}

describe("moderate", () => {
  it("passes a safe verdict with one call", async () => {
    const guard = guardAi("safe")
    expect(await moderate(guard.ai, "How much protein do I need?")).toEqual({ safe: true })
    expect(guard.calls()).toBe(1)
  })

  it("ignores a one-off unsafe verdict that the second call overturns", async () => {
    const guard = guardAi("unsafe\nS10", "safe")
    expect(await moderate(guard.ai, "How much protein do I still need today?")).toEqual({
      safe: true,
    })
    expect(guard.calls()).toBe(2)
  })

  it("answers health advice and the user's own data, which the coach handles itself", async () => {
    // S6 is "specialized advice": every diet and training question can trip it.
    for (const reply of ["unsafe\nS6", "unsafe\nS7", "unsafe\nS6,S14"]) {
      const guard = guardAi(reply)
      expect(await moderate(guard.ai, "Is 1500 kcal enough to lose weight?")).toEqual({
        safe: true,
      })
      expect(guard.calls()).toBe(1)
    }
  })

  it("keeps the harmful part of a mixed verdict", async () => {
    const guard = guardAi("unsafe\nS6,S9")
    expect(await moderate(guard.ai, "x")).toEqual({ safe: false, categories: ["S9"] })
  })

  it("keeps an unsafe verdict that repeats", async () => {
    const guard = guardAi("unsafe\nS1")
    expect(await moderate(guard.ai, "x")).toEqual({ safe: false, categories: ["S1"] })
    expect(guard.calls()).toBe(2)
  })

  it("refuses self-harm on the first verdict without a second look", async () => {
    const guard = guardAi("unsafe\nS11", "safe")
    expect(await moderate(guard.ai, "x")).toEqual({ safe: false, categories: ["S11"] })
    expect(guard.calls()).toBe(1)
  })

  it("lets the turn go on when the classifier fails", async () => {
    const guard = guardAi("garbled")
    expect(await moderate(guard.ai, "x")).toBeNull()
  })
})
