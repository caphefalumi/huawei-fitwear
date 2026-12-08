import { describe, expect, it } from "bun:test"

import { buildFoodKnowledgeBaseSql } from "../../scripts/build-food-knowledge-base"
import { readFoodImages } from "../../scripts/food-csv"
import { normalizeFoodSearch } from "../../src/modules/foods/search-text"
import { Foods } from "../../src/modules/foods/service"
import { createTestDatabase } from "../helpers/test-db"

const seed = await Bun.file(
  new URL("../../scripts/food_knowledge_base.sql", import.meta.url),
).text()

async function createCatalog() {
  const { d1 } = createTestDatabase()
  await d1.exec(seed)
  return d1
}

const names = async (d1: D1Database, q: string) =>
  (await Foods.search({ q, limit: 100 }, d1)).foods.map((food) => food.name)

describe("food search normalization", () => {
  it("ignores Vietnamese accents, case, and the stroke in đ", () => {
    expect(normalizeFoodSearch("ĐẬU ĐỎ")).toBe("dau do")
    expect(normalizeFoodSearch("Cà Phê")).toBe("ca phe")
    expect(normalizeFoodSearch("THỊT GÀ")).toBe("thit ga")
  })
})

describe("D1 food knowledge base", () => {
  it("is generated from the committed CSV", async () => {
    expect(seed.replaceAll("\r\n", "\n")).toBe(await buildFoodKnowledgeBaseSql())
  })

  it("only uses photos that were uploaded and whose licence allows cropping", async () => {
    const { rows } = await readFoodImages()
    expect(rows.filter((row) => !row.file || /\bND\b/i.test(row.license))).toEqual([])
  })

  it("finds Vietnamese names with or without accents, and English names", async () => {
    const d1 = await createCatalog()
    expect((await names(d1, "pho"))[0]).toBe("Phở")
    expect((await names(d1, "PHỞ"))[0]).toBe("Phở")
    expect(await names(d1, "steamed white rice")).toContain("Cơm trắng")
  })

  it("returns serving sizes, with drinks converted from per 100 g to per 100 ml", async () => {
    const d1 = await createCatalog()
    expect(await Foods.byId("kb-pho", d1)).toEqual({
      id: "kb-pho",
      name: "Phở",
      servingUnit: "g",
      glyph: "wheat",
      caloriesPer100: 83,
      proteinPer100G: 5,
      carbsPer100G: 10,
      fatPer100G: 2.5,
      servingSize: 600,
      densityGMl: 1,
      imageUrl: expect.stringMatching(
        /^https:\/\/food-media\.tm-project\.id\.vn\/pho-[0-9a-f]{10}\.webp$/,
      ),
      imageCredit: expect.stringMatching(/^Photo: .+, /),
    })
    // 42 kcal per 100 g at 1.04 g/ml, and a 390 g bottle.
    expect(await Foods.byId("kb-coca_cola", d1)).toMatchObject({
      servingUnit: "ml",
      caloriesPer100: 43.68,
      servingSize: 375,
    })
  })

  it("replaces edited rows on a rerun and keeps other foods", async () => {
    const d1 = await createCatalog()
    await d1.exec(
      "INSERT INTO foods (id, name, caloriesPer100, proteinPer100G, carbsPer100G, fatPer100G) VALUES ('custom', 'House rice', 1, 2, 3, 4)",
    )
    await d1.exec("UPDATE foods SET caloriesPer100 = 1 WHERE id = 'kb-pho'")
    await d1.exec(seed)
    expect((await Foods.byId("kb-pho", d1)).caloriesPer100).toBe(83)
    expect((await Foods.search({ q: "house rice" }, d1)).foods[0]?.id).toBe("custom")
  })

  it("gives the serving usual in the phone's country, or the catalogue's", async () => {
    const d1 = await createCatalog()
    const serving = async (region?: string) =>
      (await Foods.search({ q: "com tam", region }, d1)).foods.find(
        (food) => food.id === "kb-com_tam",
      )?.servingSize
    expect(await serving()).toBe(450)
    expect(await serving("US")).toBe(600)
    expect(await serving("AU")).toBe(550)
    expect(await serving("VN")).toBe(450)
    expect((await Foods.byId("kb-com_tam_suon_bi_cha", d1, "US")).servingSize).toBe(650)
    // Rerunning the seed replaces the servings rather than adding to them.
    await d1.exec(seed)
    expect(await serving("US")).toBe(600)
  })

  it("limits broad searches and treats SQL wildcard characters literally", async () => {
    const d1 = await createCatalog()
    expect((await Foods.search({ q: "a", limit: 2 }, d1)).foods).toHaveLength(2)
    expect((await Foods.search({ q: "_%" }, d1)).foods).toEqual([])
  })
})
