import { renderHook } from "@testing-library/react-native"
import { useColorScheme as useRNColorScheme } from "react-native"

import { useColorScheme } from "@/hooks/use-color-scheme.web"

// Only the scheme hook is needed; a partial mock avoids loading the native DevMenu under Jest.
jest.mock("react-native", () => ({ useColorScheme: jest.fn(() => "dark") }))

test("after the first client render, reports the system color scheme", async () => {
  const { result } = await renderHook(() => useColorScheme())
  expect(result.current).toBe("dark")
  expect(useRNColorScheme).toHaveBeenCalled()
})
