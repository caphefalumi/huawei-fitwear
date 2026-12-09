import { render } from "@testing-library/react-native"
import { Text } from "react-native"

import { Screen } from "@/components/ui/screen"
import { Palette } from "@/theme"

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 0, left: 0, right: 0 }),
}))

test("an opaque backing the height of the status bar sits over the scrolled content", async () => {
  const screen = await render(
    <Screen>
      <Text>Content</Text>
    </Screen>,
  )
  expect(screen.getByText("Content")).toBeTruthy()
  expect(screen.getByTestId("status-backing")).toHaveStyle({
    position: "absolute",
    top: 0,
    height: 24,
    backgroundColor: Palette.background,
  })
})
