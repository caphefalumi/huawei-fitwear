/**
 * Fetches the photo chosen for each food in data/food-images.csv, crops it to a square WebP,
 * uploads new files to the public food image bucket and records their names in the CSV.
 *
 *   bun run foods:images     # then `bun run foods:build` to point the catalogue at them
 *
 * File names carry a hash of their bytes, so a changed photo gets a new URL and the bucket can
 * serve every file as immutable.
 */
import { createHash } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

import sharp from "sharp"

import { FOOD_IMAGE_BUCKET, readFoodImages, writeFoodImages } from "./food-csv"

const WORK = join(tmpdir(), "fitwear-food-images")
const SIZE = 400
const USER_AGENT = "VoocHealthFoodCatalogue/1.0 (food image build script)"

async function download(url: string): Promise<Buffer> {
  const cached = join(WORK, "sources", createHash("sha256").update(url).digest("hex"))
  try {
    return await readFile(cached)
  } catch {}
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, { headers: { "User-Agent": USER_AGENT } })
    if (response.ok) {
      const bytes = Buffer.from(await response.arrayBuffer())
      await writeFile(cached, bytes)
      return bytes
    }
    if (attempt === 4 || (response.status !== 429 && response.status < 500)) {
      throw new Error(`${response.status} fetching ${url}`)
    }
    await Bun.sleep(attempt * 3000)
  }
}

async function main() {
  const { columns, rows } = await readFoodImages()
  await mkdir(join(WORK, "sources"), { recursive: true })
  await mkdir(join(WORK, "out"), { recursive: true })
  const uploads: { key: string; file: string }[] = []
  for (const [index, row] of rows.entries()) {
    // Some sites serve JPEGs with header quirks that libjpeg warns about but decodes fine.
    const webp = await sharp(await download(row.source_url), { failOn: "error" })
      .rotate()
      .resize(SIZE, SIZE, { fit: "cover", position: sharp.strategy.attention })
      .webp({ quality: 78, effort: 6 })
      .toBuffer()
    const file = `${row.slug}-${createHash("sha256").update(webp).digest("hex").slice(0, 10)}.webp`
    if (file !== row.file) {
      const path = join(WORK, "out", file)
      await writeFile(path, webp)
      uploads.push({ key: file, file: path })
      row.file = file
    }
    if ((index + 1) % 50 === 0) console.log(`${index + 1} / ${rows.length}`)
  }
  if (uploads.length) {
    const list = join(WORK, "upload.json")
    await writeFile(list, JSON.stringify(uploads))
    const upload = Bun.spawnSync(
      [
        "bunx",
        "wrangler",
        "r2",
        "bulk",
        "put",
        FOOD_IMAGE_BUCKET,
        "--remote",
        "--filename",
        list,
        "--content-type",
        "image/webp",
        "--cache-control",
        "public, max-age=31536000, immutable",
      ],
      {
        cwd: fileURLToPath(new URL("..", import.meta.url)),
        stdio: ["inherit", "inherit", "inherit"],
      },
    )
    if (upload.exitCode !== 0) throw new Error("Upload failed; the CSV is unchanged.")
  }
  await writeFoodImages(columns, rows)
  console.log(`${uploads.length} uploaded, ${rows.length - uploads.length} unchanged`)
}

if (import.meta.main) await main()
