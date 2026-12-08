/** The icons in app.json's expo-alternate-app-icons entry. "Light" is the default icon. */
export type AppIconName = "Light" | "Dark" | "Red" | "Happy" | "VeryHappy" | "Legend"

export type AppIcon = {
  name: AppIconName
  label: string
  /** Best streak, in days, that unlocks it. 0 means always available. */
  unlockAt: number
}

export const APP_ICONS: readonly AppIcon[] = [
  { name: "Light", label: "Light", unlockAt: 0 },
  { name: "Dark", label: "Dark", unlockAt: 0 },
  { name: "Red", label: "VoocHealth red", unlockAt: 0 },
  { name: "Happy", label: "Happy voọc", unlockAt: 7 },
  { name: "VeryHappy", label: "Very happy voọc", unlockAt: 30 },
  { name: "Legend", label: "Legend voọc", unlockAt: 100 },
]

export const DEFAULT_ICON: AppIconName = "Light"

export const isUnlocked = (icon: AppIcon, bestStreak: number) => bestStreak >= icon.unlockAt

/** The native name to set: null resets to the default icon. */
export const nativeIconName = (name: AppIconName) => (name === DEFAULT_ICON ? null : name)

/** Maps what the native module reports back to one of ours. */
export function currentIcon(native: string | null): AppIconName {
  return APP_ICONS.find((icon) => icon.name === native)?.name ?? DEFAULT_ICON
}
