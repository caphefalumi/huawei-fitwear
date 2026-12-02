/**
 * Writes food_knowledge_base.sql from data/food-knowledge-base.csv.
 *
 *   bun run foods:build
 */
import { normalizeFoodSearch } from "../src/modules/foods/search-text"
import { FOOD_IMAGE_ORIGIN, parseLine, readFoodImages } from "./food-csv"

const CSV = new URL("../data/food-knowledge-base.csv", import.meta.url)
const SQL = new URL("./food_knowledge_base.sql", import.meta.url)
const GLYPHS: Record<string, string> = {
  dish: "wheat",
  staple: "wheat",
  protein: "drumstick",
  vegetable: "carrot",
  fruit: "carrot",
  drink: "droplet",
}
const COLUMNS = [
  "id",
  "name",
  "servingUnit",
  "glyph",
  "caloriesPer100",
  "proteinPer100G",
  "carbsPer100G",
  "fatPer100G",
  "searchName",
  "servingSize",
  "densityGMl",
  "imageUrl",
  "imageCredit",
]
// Keeps each statement well under D1's 100 KB limit.
const ROWS_PER_INSERT = 100

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const round = (value: number) => Math.round(value * 100) / 100

export async function buildFoodKnowledgeBaseSql(): Promise<string> {
  const [header, ...lines] = (await Bun.file(CSV).text()).replace(/^﻿/, "").split(/\r?\n/)
  const columns = parseLine(header!)
  const images = new Map((await readFoodImages()).rows.map((image) => [image.slug, image]))
  const rows = lines.filter(Boolean).map((line) => {
    const fields = parseLine(line)
    const field = (column: string) => {
      const value = fields[columns.indexOf(column)]
      if (!value) throw new Error(`Missing ${column}: ${line}`)
      return value
    }
    const number = (column: string) => {
      const value = Number(field(column))
      if (!Number.isFinite(value) || value < 0) throw new Error(`Bad ${column}: ${line}`)
      return value
    }
    const glyph = GLYPHS[field("group")]
    if (!glyph) throw new Error(`Unknown group: ${line}`)
    const drink = field("group") === "drink"
    const density = number("density_g_ml")
    // The CSV is all per 100 g; drinks are logged in ml, so convert them.
    const per100 = (column: string) => round(number(column) * (drink ? density : 1))
    const serving = number("serving_g")
    const image = images.get(field("slug"))
    return [
      quote(`kb-${field("slug")}`),
      quote(field("name_vi")),
      quote(drink ? "ml" : "g"),
      quote(glyph),
      per100("kcal_100g"),
      per100("protein_100g"),
      per100("carb_100g"),
      per100("fat_100g"),
      quote(`${normalizeFoodSearch(field("name_vi"))}|${normalizeFoodSearch(field("name_en"))}`),
      drink ? Math.round(serving / density) : serving,
      density,
      image?.file ? quote(`${FOOD_IMAGE_ORIGIN}/${image.file}`) : "NULL",
      image?.file
        ? quote(`Photo: ${[image.creator || "Unknown", image.license].filter(Boolean).join(", ")}`)
        : "NULL",
    ].join(",")
  })

  const update = COLUMNS.slice(1)
    .map((column) => `\`${column}\`=excluded.\`${column}\``)
    .join(",")
  const statements: string[] = []
  for (let start = 0; start < rows.length; start += ROWS_PER_INSERT) {
    statements.push(
      `INSERT INTO \`foods\` (${COLUMNS.map((column) => `\`${column}\``).join(",")}) VALUES\n` +
        rows
          .slice(start, start + ROWS_PER_INSERT)
          .map((row) => `(${row})`)
          .join(",\n") +
        `\nON CONFLICT(\`id\`) DO UPDATE SET ${update};`,
    )
  }
  return `-- Generated from data/food-knowledge-base.csv by "bun run foods:build". Do not edit.\n${statements.join("\n")}\n`
}

if (import.meta.main) await Bun.write(SQL, await buildFoodKnowledgeBaseSql())
