/** Reads the food knowledge base's CSV files, shared by the build and image scripts. */

export const FOOD_IMAGE_BUCKET = "voochealth-food-images"
/** The public custom domain of FOOD_IMAGE_BUCKET. */
export const FOOD_IMAGE_ORIGIN = "https://food-media.tm-project.id.vn"
const IMAGES_CSV = new URL("../data/food-images.csv", import.meta.url)

export type FoodImageRow = Record<
  "slug" | "file" | "source_url" | "page_url" | "creator" | "license" | "license_url",
  string
>

export function parseLine(line: string): string[] {
  const fields: string[] = []
  const pattern = /("(?:[^"]|"")*"|[^,]*)(,|$)/g
  for (const match of line.matchAll(pattern)) {
    const field = match[1]!
    fields.push(field.startsWith('"') ? field.slice(1, -1).replaceAll('""', '"') : field)
    if (!match[2]) break
  }
  return fields
}

export async function readFoodImages(): Promise<{ columns: string[]; rows: FoodImageRow[] }> {
  const [header, ...lines] = (await Bun.file(IMAGES_CSV).text()).replace(/^﻿/, "").split(/\r?\n/)
  const columns = parseLine(header!)
  const rows = lines.filter(Boolean).map((line) => {
    const fields = parseLine(line)
    return Object.fromEntries(columns.map((column, i) => [column, fields[i] ?? ""])) as FoodImageRow
  })
  return { columns, rows }
}

const csvField = (value: string) =>
  /[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value

export async function writeFoodImages(columns: string[], rows: FoodImageRow[]) {
  const lines = rows.map((row) =>
    columns.map((column) => csvField(row[column as keyof FoodImageRow] ?? "")).join(","),
  )
  await Bun.write(IMAGES_CSV, `${[columns.join(","), ...lines].join("\n")}\n`)
}
