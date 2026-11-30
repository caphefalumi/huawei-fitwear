import { fireEvent, render } from "@testing-library/react-native"
import { router } from "expo-router"
import { Platform } from "react-native"

import { ThirdPartyServicesScreen } from "@/features/profile/screens/third-party-services-screen"

jest.mock("expo-router", () => ({ router: { back: jest.fn() } }))
jest.mock("@/features/health/components/device-health-settings", () => {
  const { Text } = jest.requireActual("react-native")
  return { DeviceHealthSettings: () => <Text>Device health settings</Text> }
})
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}))

afterEach(() => jest.clearAllMocks())

test("native shows the device health settings under the back header", async () => {
  jest.replaceProperty(Platform, "OS", "ios")
  const screen = await render(<ThirdPartyServicesScreen />)

  expect(screen.getByText("Third-party services")).toBeTruthy()
  expect(screen.getByText("Device health settings")).toBeTruthy()
})

test("web explains that health services need the phone apps", async () => {
  jest.replaceProperty(Platform, "OS", "web")
  const screen = await render(<ThirdPartyServicesScreen />)

  expect(
    screen.getByText("Health services are available in the iOS and Android apps."),
  ).toBeTruthy()
  expect(screen.queryByText("Device health settings")).toBeNull()
})

test("the back header returns to the previous screen", async () => {
  jest.replaceProperty(Platform, "OS", "ios")
  const screen = await render(<ThirdPartyServicesScreen />)

  await fireEvent.press(screen.getByText("Profile"))
  expect(router.back).toHaveBeenCalled()
})
