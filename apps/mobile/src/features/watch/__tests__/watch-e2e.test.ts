/**
 * The phone's WatchLink against the watch's own PhoneLink, joined by a fake Bluetooth link. The
 * watch's ArkTS files are copied here as TypeScript (decorators removed, platform modules stubbed)
 * so that the two real implementations of the handshake run against each other.
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import type { WatchBleListener } from "@/features/ble"
import { bytesToBase64 } from "@/features/ble/utils/codec"

import { usePairing } from "../pairing.store"
import { encodeFrames as phoneFrames } from "../protocol"
import { commitment, newKeyPair } from "../secure-link"
import { resetWatchSession, useWatchStore } from "../store"
import { WatchLink } from "../watch-link"

const LINK = join(__dirname, "../../../../../watch/entry/src/main/ets/features/link")
const OUT = join(__dirname, ".watch-ets")
mkdirSync(OUT, { recursive: true })
for (const name of ["SyncProtocol", "SecureLink", "PhoneLink"]) {
  const source = readFileSync(join(LINK, `${name}.ets`), "utf8")
    .replace(/^@ObservedV2\s*$/m, "")
    .replace(/^(\s*)@Trace /gm, "$1")
    .replace("'../ble/BleGattServerService'", "'./BleGattServerService'")
  writeFileSync(join(OUT, `${name}.ts`), source)
}
copyFileSync(join(LINK, "Nacl.js"), join(OUT, "Nacl.js"))
writeFileSync(
  join(OUT, "SyncProto.js"),
  readFileSync(join(LINK, "SyncProto.js"), "utf8").replace(
    "import $protobuf from '@ohos/protobufjs';",
    "import * as $protobuf from 'protobufjs/minimal';",
  ),
)
writeFileSync(
  join(OUT, "WatchRandom.ts"),
  "export const randomBytes = (n: number): Uint8Array => require('crypto').randomBytes(n)\n",
)
writeFileSync(
  join(OUT, "BackgroundLink.ts"),
  "export class BackgroundLink { start(_c: unknown) {} stop() {} }\n",
)
writeFileSync(
  join(OUT, "BleGattServerService.ts"),
  `export interface BleGattServerListener { onStatus: (t: string) => void; onConnection: (id: string) => void; onReceived: (t: string) => void }
export const fake: { service?: BleGattServerService; toPhone: (frame: string) => void } = { toPhone: () => {} }
export class BleGattServerService {
  constructor(public listener: BleGattServerListener) { fake.service = this }
  start(_c: unknown) {}
  stop() {}
  getEffectiveMaxPayload() { return 180 }
  async sendFrame(frame: string) { fake.toPhone(frame); return true }
}
`,
)

const mockClient = {
  listener: undefined as unknown as WatchBleListener,
  connect: jest.fn(async () => {}),
  disconnect: jest.fn(async () => {}),
  destroy: jest.fn(),
  setForeground: jest.fn(),
  maxPayload: jest.fn(() => 180),
  sendFrame: jest.fn(async (frame: string, _answered: boolean) => {
    queueMicrotask(() => fake.service!.listener.onReceived(frame))
    return true
  }),
}
jest.mock("@/features/ble", () => ({
  BLE_MAX_MESSAGE_BYTES: 180,
  WatchBleClient: jest.fn((listener: WatchBleListener) => {
    mockClient.listener = listener
    return mockClient
  }),
}))
jest.mock("@kit.AbilityKit", () => ({ common: {} }), { virtual: true })
jest.mock("@kit.PerformanceAnalysisKit", () => ({ hilog: { info() {}, warn() {}, error() {} } }), {
  virtual: true,
})
jest.mock("expo-crypto", () => ({
  getRandomBytes: (n: number) => require("crypto").randomBytes(n),
  randomUUID: () => "uuid",
}))
const mockStorage = new Map<string, string>()
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async (key: string) => mockStorage.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStorage.set(key, value)),
  deleteItemAsync: jest.fn(async (key: string) => void mockStorage.delete(key)),
}))
jest.mock("../telemetry", () => ({ ...jest.requireActual("../telemetry"), reportSync: jest.fn() }))

// After the files above exist.
const { fake } = require("./.watch-ets/BleGattServerService")
const { hexToKey } = require("./.watch-ets/SecureLink")
const { LinkState, PhoneLink } = require("./.watch-ets/PhoneLink")
const { SYNC_VERSION: WATCH_VERSION } = require("./.watch-ets/SyncProtocol")

const store = { phone: "", name: "", key: "" }
const seen: { pos: number }[] = []
const handlers = {
  allowedPhone: () => store.phone,
  allowPhone: (phone: string, name: string) => {
    store.phone = phone
    store.name = name
  },
  pairKey: () => store.key,
  savePairKey: (key: string) => {
    store.key = key
  },
  watchId: () => "watch-1",
  onReady: jest.fn(),
  planKey: () => "",
  onPlan: jest.fn(),
  onSession: (session: { pos: number }) => void seen.push(session),
  onReps: jest.fn(),
  onDay: jest.fn(),
  onUnconfirmed: jest.fn(),
}

const session = {
  id: "s1",
  rev: 1,
  plan: "Push",
  status: "active",
  at: 1000,
  end: 0,
  pos: 0,
  rest: 0,
  log: [],
  skip: [],
}

let watch: InstanceType<typeof PhoneLink>
let phone: WatchLink

/** Timers and the promise chains of both links, which a fake clock alone does not run through. */
async function settle(ms: number) {
  for (let step = 0; step < 6; step++) await jest.advanceTimersByTimeAsync(ms / 6)
  for (let step = 0; step < 20; step++) await Promise.resolve()
}

function startBoth() {
  watch = new PhoneLink()
  watch.start({}, handlers)
  fake.toPhone = (frame: string) =>
    mockClient.listener.onMessage("watch-to-phone", frame, frame.length)
  phone = new WatchLink("phone-1", undefined, "Pixel")
  phone.start()
}

async function connect(device = "dev1") {
  fake.service!.listener.onConnection(device)
  mockClient.listener.onStatus("connected")
  await settle(300)
}

async function drop() {
  mockClient.listener.onStatus("disconnected")
  fake.service!.listener.onConnection("")
  await settle(1500)
}

const publish = (over: object) =>
  useWatchStore.setState({
    session: { ...session, ...over } as never,
    outbox: useWatchStore.getState().outbox + 1,
  })

beforeEach(() => {
  jest.useFakeTimers()
  jest.clearAllMocks()
  mockStorage.clear()
  store.phone = store.name = store.key = ""
  seen.length = 0
  resetWatchSession()
  usePairing.setState({ enabled: true, watchId: "", pairKey: "", name: "" })
})
afterEach(() => {
  phone?.destroy()
  watch?.stop()
  jest.useRealTimers()
})

test("pairs on a code both devices show, then reconnects and talks sealed", async () => {
  startBoth()
  await connect()
  expect(useWatchStore.getState().status).toBe("approval")
  expect(watch.state).toBe(LinkState.APPROVAL)
  expect(watch.code).toMatch(/^\d{6}$/)
  expect(useWatchStore.getState().code).toBe(watch.code)
  expect(watch.phoneName).toBe("Pixel")

  watch.allow()
  await settle(300)
  expect(useWatchStore.getState().status).toBe("connected")
  expect(watch.state).toBe(LinkState.CONNECTED)
  expect(store.key).toHaveLength(64)
  expect(usePairing.getState().pairKey).toBe(bytesToBase64(hexToKey(store.key)!))
  expect(usePairing.getState().watchId).toBe("watch-1")

  publish({})
  await settle(300)
  expect(seen).toHaveLength(1)
  await watch.sendSession({ ...session, rev: 2, pos: 1 })
  await settle(300)
  expect(useWatchStore.getState().session?.pos).toBe(1)

  // The same devices meet again: no question, and the saved key stays.
  const key = store.key
  await drop()
  await connect()
  expect(useWatchStore.getState().status).toBe("connected")
  expect(watch.state).toBe(LinkState.CONNECTED)
  expect(store.key).toBe(key)
  await watch.sendSession({ ...session, rev: 3, pos: 2 })
  await settle(300)
  expect(useWatchStore.getState().session?.pos).toBe(2)

  // A quiet link is checked with a sealed hello, and answered.
  mockClient.disconnect.mockClear()
  await settle(30_000)
  expect(mockClient.disconnect).not.toHaveBeenCalled()
  expect(useWatchStore.getState().status).toBe("connected")
})

test("a stranger's hello and key do not disturb a link, before or after the phone proves it", async () => {
  startBoth()
  await connect()
  watch.allow()
  await settle(300)

  const attack = async (id: number) => {
    const attacker = newKeyPair((n) => require("crypto").randomBytes(n))
    const send = (message: Parameters<typeof phoneFrames>[0], frame: number) => {
      for (const part of phoneFrames(message, 180, frame)) fake.service!.listener.onReceived(part)
    }
    send({ t: "hello", v: WATCH_VERSION, phone: "phone-1", commit: commitment(attacker.pub) }, id)
    send({ t: "key", pub: attacker.pub }, id + 1)
    await settle(300)
  }

  // Before the phone has sealed anything, the stranger's keys are one candidate among others.
  await attack(90)
  expect(watch.state).toBe(LinkState.CONNECTED)
  publish({ rev: 2, pos: 1 })
  await settle(300)
  expect(seen).toHaveLength(1)
  await watch.sendSession({ ...session, rev: 5, pos: 3 })
  await settle(300)
  expect(useWatchStore.getState().session?.pos).toBe(3)

  // After it, the keys held are not replaced.
  await attack(95)
  await watch.sendSession({ ...session, rev: 6, pos: 4 })
  await settle(300)
  expect(useWatchStore.getState().session?.pos).toBe(4)
  publish({ rev: 9, pos: 5 })
  await settle(300)
  expect(seen.at(-1)!.pos).toBe(5)
})

test("a phone with a key the watch lost is not trusted, and not asked about", async () => {
  startBoth()
  await connect()
  watch.allow()
  await settle(300)
  await drop()

  store.key = ""
  await connect()
  expect(watch.state).toBe(LinkState.APPROVAL)
  await settle(7000)
  expect(useWatchStore.getState().status).not.toBe("connected")
  expect(useWatchStore.getState().error).toContain("Could not secure the link")
})

test("unpairing on the watch makes the phone forget it", async () => {
  startBoth()
  await connect()
  watch.allow()
  await settle(300)
  watch.unpair()
  await settle(300)
  expect(usePairing.getState().enabled).toBe(false)
  expect(usePairing.getState().pairKey).toBe("")
})

test("a second phone is refused in the clear", async () => {
  store.phone = "other-phone"
  store.key = "ab".repeat(32)
  startBoth()
  await connect()
  expect(watch.state).toBe(LinkState.SEARCHING)
  expect(useWatchStore.getState().error).toContain("paired with another phone")
})
