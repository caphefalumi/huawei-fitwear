import { getLocales } from "expo-localization"

/**
 * The phone's country as two capital letters, such as "VN" or "US", for portions that differ
 * by country. Undefined when the phone's settings don't name one.
 */
export function deviceRegion(): string | undefined {
  try {
    const code = getLocales()[0]?.regionCode?.toUpperCase()
    return code && /^[A-Z]{2}$/.test(code) ? code : undefined
  } catch {
    return undefined
  }
}
