import { FACES, GEAR, petLayers, petSvg } from "../components/vooc-art"
import type { PetMood, PetStage } from "../utils/streak"

const MOODS = Object.keys(FACES) as PetMood[]
const STAGES = Object.keys(GEAR) as PetStage[]

/** The brand palette, plus the blues that read as tears. */
const ALLOWED = new Set([
  "#9D2332", // accent
  "#E2A6AD", // accent soft
  "#D98C95", // fuming flush, between the soft accent and the accent
  "#C39B65", // tan cap
  "#F8F6EF", // cream ruff
  "#FFFFFF",
  "#C96B63", // mouth and cheeks
  "#51A9BD", // tears
  "#A9DEEA",
])

describe("the voọc art", () => {
  it("draws every mood at every stage in the brand palette", () => {
    for (const mood of MOODS)
      for (const stage of STAGES) {
        const svg = petSvg(mood, stage)
        const colours = [...svg.matchAll(/(?:fill|stroke)="(#[0-9A-F]{6})"/gi)].map((match) =>
          match[1].toUpperCase(),
        )
        expect(colours.length).toBeGreaterThan(5)
        expect(colours.filter((colour) => !ALLOWED.has(colour))).toEqual([])
      }
  })

  it("grows a headband at 7 days, a medal at 30 and a crown at 100", () => {
    const shapes = (stage: PetStage) => petLayers("ready", stage, "full").face.length
    expect(shapes("young")).toBe(shapes("baby") + 2)
    expect(shapes("grown")).toBe(shapes("young") + 4)
    expect(shapes("legend")).toBe(shapes("grown") + 1)
  })

  it("blinks only with open eyes", () => {
    expect(FACES.ready.eyes.length).toBeGreaterThan(0)
    expect(FACES.waiting.eyes.length).toBeGreaterThan(0)
    // Smiling, starry and squeezed eyes are drawn closed.
    expect(FACES.happy.eyes).toEqual([])
    expect(FACES.veryHappy.eyes).toEqual([])
    expect(FACES.crying.eyes).toEqual([])
  })

  it("crops small pets to the head, without effects or the medal", () => {
    const full = petLayers("crying", "grown", "full")
    const compact = petLayers("crying", "grown", "compact")
    expect(full.fx.length).toBeGreaterThan(0)
    expect(compact.fx).toEqual([])
    expect(compact.face.length).toBe(full.face.length - 4)
    expect(petSvg("crying", "grown", "compact")).toContain('viewBox="50 42 416 416"')
  })

  it("flushes the ruff when cross", () => {
    expect(petLayers("annoyed", "baby", "full").head[1].fill).toBe("#E2A6AD")
    expect(petLayers("ready", "baby", "full").head[1].fill).toBe("#F8F6EF")
  })
})
