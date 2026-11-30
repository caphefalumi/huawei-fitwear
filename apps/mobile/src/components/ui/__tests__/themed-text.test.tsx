import { render } from "@testing-library/react-native"
import { StyleSheet } from "react-native"

import { ThemedText } from "@/components/ui/themed-text"
import { Colors } from "@/theme"

function flatten(style: unknown) {
  return StyleSheet.flatten(style as never) as Record<string, unknown>
}

test("default text uses the primary text color and body size", async () => {
  const screen = await render(<ThemedText>Hello</ThemedText>)
  const style = flatten(screen.getByText("Hello").props.style)
  expect(style.color).toBe(Colors.light.text)
  expect(style.fontSize).toBe(16)
})

test("a named text color and a type change the style", async () => {
  const screen = await render(
    <ThemedText type="title" themeColor="textSecondary">
      Big
    </ThemedText>,
  )
  const style = flatten(screen.getByText("Big").props.style)
  expect(style.color).toBe(Colors.light.textSecondary)
  expect(style.fontSize).toBe(48)
})

test("the link variant uses the primary blue and caller style overrides apply last", async () => {
  const screen = await render(
    <ThemedText type="linkPrimary" style={{ fontSize: 99 }}>
      Link
    </ThemedText>,
  )
  const style = flatten(screen.getByText("Link").props.style)
  expect(style.color).toBe("#3c87f7")
  expect(style.fontSize).toBe(99)
})
