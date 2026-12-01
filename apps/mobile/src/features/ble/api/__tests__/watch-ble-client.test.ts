import { PermissionsAndroid, Platform } from "react-native"

import { WatchBleClient } from "../watch-ble-client"

type Monitor = (error: unknown, characteristic: null) => void

const mockDevice = {
  id: "watch",
  mtu: 185,
  connect: jest.fn(),
  cancelConnection: jest.fn(async () => {}),
  onDisconnected: jest.fn(() => ({ remove: jest.fn() })),
  discoverAllServicesAndCharacteristics: jest.fn(async () => {}),
  monitorCharacteristicForService: jest.fn(),
  readCharacteristicForService: jest.fn(),
  requestConnectionPriority: jest.fn(async () => {}),
}
jest.mock("react-native-ble-plx", () => ({
  BleManager: jest.fn(() => ({
    state: async () => "PoweredOn",
    onStateChange: () => ({ remove: jest.fn() }),
    startDeviceScan: (_uuids: unknown, _options: unknown, found: Function) =>
      found(null, mockDevice),
    stopDeviceScan: jest.fn(),
  })),
  ConnectionPriority: {},
  ScanMode: {},
  State: { PoweredOn: "PoweredOn", Unknown: "Unknown", Resetting: "Resetting" },
}))
jest.mock("@/lib/analytics/posthog", () => ({ captureException: jest.fn() }))

test("drops the link when notifications fail, even while the first read is waiting", async () => {
  if (Platform.OS === "android") {
    jest.spyOn(PermissionsAndroid, "requestMultiple").mockResolvedValue({
      "android.permission.BLUETOOTH_SCAN": "granted",
      "android.permission.BLUETOOTH_CONNECT": "granted",
    } as never)
    jest.spyOn(PermissionsAndroid, "request").mockResolvedValue("granted")
  }
  let monitor: Monitor = () => {}
  mockDevice.connect.mockResolvedValue(mockDevice)
  mockDevice.monitorCharacteristicForService.mockImplementation((_s, _c, listener: Monitor) => {
    monitor = listener
    return { remove: jest.fn() }
  })
  mockDevice.readCharacteristicForService.mockImplementation(async () => {
    monitor({ message: "notify change failed", attErrorCode: 15, reason: null }, null)
    throw new Error("read failed")
  })
  const listener = {
    onStatus: jest.fn(),
    onDeviceName: jest.fn(),
    onError: jest.fn(),
    onMessage: jest.fn(),
  }

  await new WatchBleClient(listener).connect()
  await new Promise((resolve) => setTimeout(resolve, 0))

  expect(listener.onError).toHaveBeenLastCalledWith("Notify failed: notify change failed (ATT 15)")
  expect(mockDevice.cancelConnection).toHaveBeenCalled()
  expect(listener.onStatus).not.toHaveBeenCalledWith("connected")
  expect(listener.onStatus).toHaveBeenLastCalledWith("disconnected")
})
