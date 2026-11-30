import { render } from "@testing-library/react-native"

import { ThemedView } from "@/components/ui/themed-view"
import { Colors } from "@/theme"

test("fills with the theme background by default and passes other props through", async () => {
  const screen = await render(<ThemedView testID="card" />)
  expect(screen.getByTestId("card").props.style).toEqual(
    expect.arrayContaining([{ backgroundColor: Colors.light.background }]),
  )
})

test("uses the requested theme color and keeps the caller's style", async () => {
  const screen = await render(
    <ThemedView testID="raised" type="backgroundElement" style={{ padding: 4 }} />,
  )
  expect(screen.getByTestId("raised").props.style).toEqual(
    expect.arrayContaining([{ backgroundColor: Colors.light.backgroundElement }, { padding: 4 }]),
  )
})
