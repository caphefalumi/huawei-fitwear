import { getLocales } from "expo-localization"

import { deviceRegion } from "../region"

jest.mock("expo-localization", () => ({ getLocales: jest.fn() }))
const locales = jest.mocked(getLocales)

test("gives the phone's country as two capital letters", () => {
  locales.mockReturnValue([{ regionCode: "vn" }] as never)
  expect(deviceRegion()).toBe("VN")
})

test("gives nothing when the settings name no country, or something else", () => {
  locales.mockReturnValue([{ regionCode: null }] as never)
  expect(deviceRegion()).toBeUndefined()
  locales.mockReturnValue([{ regionCode: "419" }] as never)
  expect(deviceRegion()).toBeUndefined()
  locales.mockReturnValue([] as never)
  expect(deviceRegion()).toBeUndefined()
  locales.mockImplementation(() => {
    throw new Error("unavailable")
  })
  expect(deviceRegion()).toBeUndefined()
})
