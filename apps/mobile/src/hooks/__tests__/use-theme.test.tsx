import { renderHook } from "@testing-library/react-native"

import { useColorScheme } from "@/hooks/use-color-scheme"
import { useTheme } from "@/hooks/use-theme"
import { Colors } from "@/theme"

jest.mock("@/hooks/use-color-scheme", () => ({ useColorScheme: jest.fn() }))

test("returns the dark palette when the system is dark", async () => {
  jest.mocked(useColorScheme).mockReturnValue("dark")
  const { result } = await renderHook(() => useTheme())
  expect(result.current).toBe(Colors.dark)
})

test("returns the light palette for light and unknown schemes", async () => {
  jest.mocked(useColorScheme).mockReturnValue("light")
  expect((await renderHook(() => useTheme())).result.current).toBe(Colors.light)

  jest.mocked(useColorScheme).mockReturnValue(null)
  expect((await renderHook(() => useTheme())).result.current).toBe(Colors.light)
})
