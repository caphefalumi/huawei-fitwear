import { afterEach, beforeEach, describe, expect, it, spyOn, type Mock } from "bun:test"

import detectorLabels from "../../data/detector-labels.json"
import { IGNORED_LABELS } from "../../src/modules/meals/detector"
import { app, setTestDatabaseBinding } from "../helpers/test-app"
import { createTestDatabase } from "../helpers/test-db"
import { createTestKv } from "../helpers/test-kv"

const seed = await Bun.file(
  new URL("../../scripts/food_knowledge_base.sql", import.meta.url),
).text()

const PHO = "Pho (Vietnamese noodle soup)"
const BANH_MI = "Banh mi (Vietnamese baguette sandwich)"
const gemmaItem = {
  foodName: "Gemma rice",
  estimatedWeightG: 100,
  caloriesKcal: 130,
  proteinG: 2.7,
  carbsG: 28,
  fatG: 0.3,
}

let d1: D1Database
let token: string
let gemmaCalls: number
let upstream: Mock<typeof fetch> | undefined

const ai = {
  run: async () => {
    gemmaCalls += 1
    return { choices: [{ message: { content: JSON.stringify({ items: [gemmaItem] }) } }] }
  },
} as unknown as Ai

function bind(extra: Record<string, unknown> = {}) {
  setTestDatabaseBinding({
    DB: d1,
    fitwear_kv: createTestKv(),
    AI: ai,
    FOOD_API_URL: "https://detector.test/",
    FOOD_API_KEY: "secret",
    ...extra,
  })
}

const post = (path: string, body: unknown, auth?: string) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
      },
      body: JSON.stringify(body),
    }),
  )

const analyze = (extra: Record<string, unknown> = {}) =>
  post(
    "/meals/analyze",
    { image: btoa("RIFF\0\0\0\0WEBPVP8 "), mimeType: "image/webp", ...extra },
    token,
  )

function detectorAnswers(...detections: [label: string, score: number][]) {
  upstream = spyOn(globalThis, "fetch").mockImplementation((async () =>
    Response.json({
      detections: detections.map(([label, score]) => ({ label, score })),
    })) as unknown as typeof fetch)
}

describe("meal analysis with the self-hosted detector", () => {
  beforeEach(async () => {
    ;({ d1 } = createTestDatabase())
    await d1.exec(seed)
    gemmaCalls = 0
    bind()
    const response = await post("/auth/sign-up", {
      email: "detector@fitwear.dev",
      password: "Password123!",
      name: "Detector Tester",
    })
    token = ((await response.json()) as { session: { token: string } }).session.token
  })
  afterEach(() => {
    upstream?.mockRestore()
    upstream = undefined
  })

  it("answers from the detector and knowledge base when every item reaches 0.8", async () => {
    detectorAnswers([PHO, 0.97], [BANH_MI, 0.8], ["Con nguoi (Human)", 0.4])
    expect(await (await analyze()).json()).toEqual({
      items: [
        {
          foodName: "Phở",
          estimatedWeightG: 600,
          servingUnit: "g",
          caloriesKcal: 498,
          proteinG: 30,
          carbsG: 60,
          fatG: 15,
          aiConfidence: 0.97,
        },
        expect.objectContaining({ foodName: "Bánh mì", estimatedWeightG: 180 }),
      ],
      aiConfidenceOverall: 0.8,
      source: "detector",
    })
    expect(gemmaCalls).toBe(0)
    const [url, init] = upstream!.mock.calls[0]!
    expect(url).toBe("https://detector.test/detect")
    expect(init?.headers).toMatchObject({ Authorization: "Bearer secret" })
    expect(new TextDecoder().decode(init?.body as Uint8Array)).toBe("RIFF\0\0\0\0WEBPVP8 ")
  })

  it.each<[string, [string, number][]]>([
    [
      "one item is below 0.8",
      [
        [PHO, 0.97],
        [BANH_MI, 0.79],
      ],
    ],
    ["nothing is found", []],
    ["only ignored classes are found", [["Chanh (Lime)", 0.99]]],
    ["a class is not in the knowledge base", [["Unknown dish", 0.99]]],
  ])("asks Gemma when %s", async (_, detections) => {
    detectorAnswers(...detections)
    expect(await (await analyze()).json()).toEqual({ items: [gemmaItem], source: "gemma" })
    expect(gemmaCalls).toBe(1)
  })

  it("asks Gemma when the detector is unreachable or sends junk", async () => {
    upstream = spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new Error("tunnel down"))
      .mockResolvedValueOnce(new Response("bad gateway", { status: 502 }))
      .mockResolvedValueOnce(Response.json({ detections: [{ label: PHO }] }))
    for (let i = 0; i < 3; i += 1) {
      expect(await (await analyze()).json()).toMatchObject({ source: "gemma" })
    }
    expect(gemmaCalls).toBe(3)
  })

  it("never asks Gemma in developer mode", async () => {
    detectorAnswers([PHO, 0.41])
    expect(await (await analyze({ developerMode: true })).json()).toMatchObject({
      items: [{ foodName: "Phở", aiConfidence: 0.41 }],
      source: "detector",
    })
    upstream!.mockRestore()
    detectorAnswers()
    expect(await (await analyze({ developerMode: true })).json()).toEqual({
      items: [],
      source: "detector",
    })
    upstream!.mockRestore()
    upstream = spyOn(globalThis, "fetch").mockRejectedValue(new Error("tunnel down"))
    expect((await analyze({ developerMode: true })).status).toBe(502)
    bind({ FOOD_API_KEY: undefined })
    expect((await analyze({ developerMode: true })).status).toBe(503)
    expect(gemmaCalls).toBe(0)
  })

  it("uses Gemma alone until the detector key is set", async () => {
    bind({ FOOD_API_KEY: undefined })
    upstream = spyOn(globalThis, "fetch")
    expect(await (await analyze()).json()).toMatchObject({ source: "gemma" })
    expect(upstream).not.toHaveBeenCalled()
  })

  it("serves cơm tấm at the size usual in the phone's country", async () => {
    detectorAnswers(["Com tam (Broken rice)", 0.95])
    const weight = async (extra: Record<string, unknown> = {}) =>
      ((await (await analyze(extra)).json()) as { items: { estimatedWeightG: number }[] }).items[0]
        ?.estimatedWeightG
    expect(await weight()).toBe(450)
    detectorAnswers(["Com tam (Broken rice)", 0.95])
    expect(await weight({ region: "US" })).toBe(600)
    // A country without its own serving keeps the catalogue's.
    detectorAnswers(["Com tam (Broken rice)", 0.95])
    expect(await weight({ region: "JP" })).toBe(450)
    expect((await analyze({ region: "usa" })).status).toBe(422)
  })

  it("logs cans in ml by their size", async () => {
    detectorAnswers(["coke_can_330", 0.9])
    expect(await (await analyze()).json()).toMatchObject({
      items: [{ foodName: "Coca-Cola", estimatedWeightG: 330, servingUnit: "ml" }],
    })
  })

  it("maps or ignores every class the models can report", async () => {
    const labels = Object.keys(detectorLabels)
    expect(labels.length + IGNORED_LABELS.size).toBe(64)
    expect(labels.filter((label) => IGNORED_LABELS.has(label))).toEqual([])
    for (const slug of Object.values(detectorLabels)) {
      const food = await d1.prepare("SELECT id FROM foods WHERE id = ?").bind(`kb-${slug}`).first()
      expect(food).toBeTruthy()
    }
  })
})
