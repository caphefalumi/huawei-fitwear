import { APP_ICONS, currentIcon, isUnlocked, nativeIconName } from "../utils/app-icons"

const byName = (name: string) => APP_ICONS.find((icon) => icon.name === name)!

test("light, dark and red are always available; pet icons unlock at 7, 30 and 100 days", () => {
  expect(APP_ICONS.filter((icon) => isUnlocked(icon, 0)).map((icon) => icon.name)).toEqual([
    "Light",
    "Dark",
    "Red",
  ])
  expect(isUnlocked(byName("Happy"), 6)).toBe(false)
  expect(isUnlocked(byName("Happy"), 7)).toBe(true)
  expect(isUnlocked(byName("VeryHappy"), 30)).toBe(true)
  expect(isUnlocked(byName("Legend"), 99)).toBe(false)
  expect(isUnlocked(byName("Legend"), 100)).toBe(true)
})

test("the default icon is set by resetting, and unknown native names fall back to it", () => {
  expect(nativeIconName("Light")).toBeNull()
  expect(nativeIconName("Dark")).toBe("Dark")
  expect(currentIcon(null)).toBe("Light")
  expect(currentIcon("Legend")).toBe("Legend")
  expect(currentIcon("Removed")).toBe("Light")
})

test("every icon in app.json has a catalog entry and the other way round", () => {
  const config = require("../../../../app.json")
  const plugin = config.expo.plugins.find(
    (entry: unknown) => Array.isArray(entry) && entry[0] === "expo-alternate-app-icons",
  )
  const names = (plugin[1] as { name: string }[]).map((icon) => icon.name)
  expect(names.sort()).toEqual(
    APP_ICONS.filter((icon) => icon.name !== "Light")
      .map((icon) => icon.name)
      .sort(),
  )
})
