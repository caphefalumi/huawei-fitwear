// Writes a coverage table from an lcov report to the GitHub Actions job summary.
// Usage: bun .github/scripts/coverage-summary.ts <title> <lcov.info>
import { appendFileSync, readFileSync } from "node:fs"

const [title, report] = process.argv.slice(2)
if (!title || !report) throw new Error("usage: coverage-summary.ts <title> <lcov.info>")

type Counts = { found: number; hit: number }
type File = { path: string; lines: Counts; functions: Counts }

const files: File[] = readFileSync(report, "utf8")
  .split("end_of_record")
  .flatMap((record) => {
    const value = (key: string) => record.match(new RegExp(`^${key}:(.*)$`, "m"))?.[1]?.trim()
    const path = value("SF")?.replaceAll("\\", "/")
    // Only app code counts, not test helpers.
    if (!path?.startsWith("src/")) return []
    return [
      {
        path,
        lines: { found: Number(value("LF")), hit: Number(value("LH")) },
        functions: { found: Number(value("FNF")), hit: Number(value("FNH")) },
      },
    ]
  })
if (files.length === 0) throw new Error(`no src/ files in ${report}`)

const percent = ({ found, hit }: Counts) => (found === 0 ? 100 : (hit / found) * 100)
const cell = (counts: Counts) => `${percent(counts).toFixed(1)}% (${counts.hit}/${counts.found})`
const total = (key: "lines" | "functions"): Counts =>
  files.reduce(
    (sum, file) => ({ found: sum.found + file[key].found, hit: sum.hit + file[key].hit }),
    { found: 0, hit: 0 },
  )

const rows = files
  .toSorted((a, b) => percent(a.lines) - percent(b.lines) || a.path.localeCompare(b.path))
  .map((file) => `| ${file.path} | ${cell(file.lines)} | ${cell(file.functions)} |`)

const markdown = [
  `### ${title} coverage`,
  "",
  `Lines: **${cell(total("lines"))}**, functions: **${cell(total("functions"))}**`,
  "",
  `<details><summary>${files.length} files, least covered first</summary>`,
  "",
  "| File | Lines | Functions |",
  "| --- | --- | --- |",
  ...rows,
  "",
  "</details>",
  "",
].join("\n")

if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown)
// The totals also go to the log.
console.log(markdown.split("\n", 3).join("\n"))
