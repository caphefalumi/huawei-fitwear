import { render } from "@testing-library/react-native"

import { AnimatedSplashOverlay } from "@/components/animated-icon.web"

test("the web build renders no splash animation", async () => {
  const screen = await render(<AnimatedSplashOverlay />)
  expect(screen.toJSON()).toBeNull()
})
