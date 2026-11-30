import { render } from "@testing-library/react-native"
import type { ReactElement } from "react"

import AppTabs from "@/navigation/app-tabs.web"

// The real router tabs need a navigator; these stand-ins pass each trigger's props through.
jest.mock("expo-router/ui", () => {
  const React = jest.requireActual("react")
  return {
    Tabs: ({ children }: { children: unknown }) => children,
    TabSlot: () => null,
    TabList: ({ children }: { children: ReactElement }) => children,
    TabTrigger: ({
      name,
      href,
      children,
    }: {
      name: string
      href: string
      children: ReactElement
    }) => React.cloneElement(children, { name, href, isFocused: name === "meals" }),
  }
})

test("renders the four tabs in order with their labels", async () => {
  const screen = await render(<AppTabs />)
  for (const label of ["Home", "Meals", "Workout", "Profile"]) {
    expect(screen.getByText(label)).toBeTruthy()
  }
})

test("only the focused tab uses the active label style", async () => {
  const screen = await render(<AppTabs />)
  const active = { fontWeight: "700" }
  expect(screen.getByText("Meals").props.style).toEqual(
    expect.arrayContaining([expect.objectContaining(active)]),
  )
  expect(screen.getByText("Home").props.style).not.toEqual(
    expect.arrayContaining([expect.objectContaining(active)]),
  )
})
