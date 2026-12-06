import * as SecureStore from "expo-secure-store"

import type { WatchBleListener } from "@/features/ble"
import { binaryToBytes, bytesToBinary } from "@/features/ble/utils/codec"
import { fetchMeal, fetchMealSummary, writeMeal, type MealLog } from "@/features/meals"

import { createWatchNutrition, favoritesFrom, mealTypeAt } from "../nutrition"
import {
  encodeBody,
  encodeFrames,
  FrameAssembler,
  splitFrames,
  SYNC_VERSION,
  type SyncMessage,
  type WireDay,
  type WireFoodLog,
} from "../protocol"
import { establish, newKeyPair } from "../secure-link"
import { resetWatchSession } from "../store"
import { voochealth } from "../sync-proto"
import { WatchLink, type WatchNutrition } from "../watch-link"

const mockClient = {
  listener: undefined as unknown as WatchBleListener,
  connect: jest.fn(async () => {}),
  disconnect: jest.fn(async () => {}),
  destroy: jest.fn(),
  maxPayload: jest.fn(() => 2000),
  sendFrame: jest.fn(async (_frame: string) => true),
}
jest.mock("@/features/ble", () => ({
  BLE_MAX_MESSAGE_BYTES: 2000,
  WatchBleClient: jest.fn((listener: WatchBleListener) => {
    mockClient.listener = listener
    return mockClient
  }),
}))
jest.mock("expo-crypto", () => ({
  getRandomBytes: (length: number) => require("crypto").randomBytes(length),
  randomUUID: () => "uuid",
}))
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}))
jest.mock("@/features/meals", () => ({
  fetchMeal: jest.fn(),
  fetchMealSummary: jest.fn(),
  fromApiMeal: (value: unknown) => value,
  mealTypeLabel: (type: string) => type,
  toApiItem: (item: unknown) => item,
  writeMeal: jest.fn(async () => ({})),
  localDate: () => "2026-03-02",
  mealTitle: (meal: { items: { name: string }[] }) => meal.items[0].name,
}))

const meal = (id: string, name: string, loggedAt: string) =>
  ({
    id,
    loggedAt,
    imageUrl: `/meals/${id}/photo`,
    mealType: "lunch",
    items: [{ name, kcal: 500 }],
    kcal: 500.4,
    macros: { protein: 30.2, carbs: 50.6, fat: 12 },
  }) as unknown as MealLog

const source = {
  id: "m1",
  imageUrl: "/meals/m1/photo",
  items: [{ foodName: "Rice", estimatedWeightG: 250, caloriesKcal: 325 }],
}

let stored: string | null = null

beforeEach(() => {
  jest.clearAllMocks()
  stored = null
  jest.mocked(SecureStore.getItemAsync).mockImplementation(async () => stored)
  jest.mocked(SecureStore.setItemAsync).mockImplementation(async (_key, value) => {
    stored = value
  })
  jest.mocked(fetchMeal).mockResolvedValue(source as never)
  resetWatchSession()
})

const nutrition = (onSaved = jest.fn()) =>
  createWatchNutrition({ owner: "user-1", history: () => [], onSaved })
const log = { id: "log-1", ref: "m1", owner: "user-1", at: Date.parse("2026-03-02T12:30:00") }

const NONE = { protein: 0, carbs: 0, fat: 0 }

describe("a new account with no meals logged", () => {
  it("sends an empty meal list that stays a list over the radio", async () => {
    jest.mocked(fetchMealSummary).mockResolvedValue({
      targetDate: "2026-03-02",
      targets: null,
      consumed: { caloriesKcal: 0, proteinG: 0, carbsG: 0, fatG: 0 },
    } as never)
    const day = await nutrition().day()
    expect(day).toMatchObject({ kcalTarget: 0, kcalEaten: 0, favorites: [] })

    const [frame] = encodeFrames({ t: "day", day: day! }, 2000, 1)
    const bytes = frame!.slice(frame!.indexOf("#", 1) + 1)
    const { Envelope } = voochealth.watch.v1
    const sent = Envelope.decode(Uint8Array.from(bytes, (char) => char.charCodeAt(0))).day
    // A missing list means "unchanged", and the watch would keep the one it holds.
    expect(sent?.favorites).toBeTruthy()
    expect(sent?.favorites?.favorites).toEqual([])
  })
})

const wireDay = (over: Partial<WireDay>): WireDay => ({
  date: "2026-03-02",
  owner: "u1",
  kcalTarget: 2000,
  target: NONE,
  kcalEaten: 0,
  eaten: NONE,
  favorites: [],
  applied: [],
  ...over,
})

test("offers the meals logged most often, each pointing at its latest copy", () => {
  const favorites = favoritesFrom([
    meal("a", "Pho", "2026-03-01T08:00:00Z"),
    meal("b", "Rice", "2026-02-27T08:00:00Z"),
    meal("c", "Rice", "2026-02-28T08:00:00Z"),
  ])
  expect(favorites.map((item) => [item.ref, item.name])).toEqual([
    ["c", "Rice"],
    ["a", "Pho"],
  ])
  expect(favorites[0]).toMatchObject({ kcal: 500, protein: 30, carbs: 51, fat: 12 })
})

test("logs a copy of the meal once, however often the watch asks", async () => {
  const onSaved = jest.fn()
  const sync = nutrition(onSaved)

  await sync.save([log])
  await sync.save([log])

  expect(writeMeal).toHaveBeenCalledTimes(1)
  expect(jest.mocked(writeMeal).mock.calls[0][0]).toMatchObject({
    path: "/meals",
    method: "POST",
    body: {
      mealType: "lunch",
      targetDate: "2026-03-02",
      items: [{ foodName: "Rice", estimatedWeightG: 250, caloriesKcal: 325 }],
      copyPhotoFrom: "m1",
    },
  })
  expect(onSaved).toHaveBeenCalledTimes(1)
  expect(stored).toBe('["log-1"]')
})

test("keeps a log that could not be saved and gives up on one that never can", async () => {
  jest.mocked(writeMeal).mockRejectedValueOnce(new Error("offline"))
  await nutrition().save([log])
  expect(stored).toBeNull()

  jest.mocked(fetchMeal).mockRejectedValueOnce(Object.assign(new Error("gone"), { status: 404 }))
  await nutrition().save([log])
  expect(stored).toBe('["log-1"]')
})

test("never logs another account's food", async () => {
  await nutrition().save([{ ...log, owner: "someone-else" }])
  expect(fetchMeal).not.toHaveBeenCalled()
  expect(writeMeal).not.toHaveBeenCalled()
})

test("reports today's totals with the logs they already include", async () => {
  stored = '["log-1"]'
  jest.mocked(fetchMealSummary).mockResolvedValueOnce({
    targetDate: "2026-03-02",
    targets: null,
    consumed: { caloriesKcal: 325.4, proteinG: 6, carbsG: 70, fatG: 1 },
  } as never)

  await expect(nutrition().day()).resolves.toMatchObject({
    date: "2026-03-02",
    owner: "user-1",
    kcalTarget: 0,
    kcalEaten: 325,
    applied: ["log-1"],
  })
})

test("lists only the newest saved logs, which cover every one the watch can still hold", async () => {
  stored = JSON.stringify(Array.from({ length: 40 }, (_, index) => `log-${index}`))
  jest.mocked(fetchMealSummary).mockResolvedValueOnce({
    targetDate: "2026-03-02",
    targets: null,
    consumed: { caloriesKcal: 0, proteinG: 0, carbsG: 0, fatG: 0 },
  } as never)

  const day = await nutrition().day()
  expect(day?.applied).toEqual(Array.from({ length: 20 }, (_, index) => `log-${index + 20}`))
})

test("reads the totals through the shared query when one is given", async () => {
  const summary = jest.fn(async () => ({
    targetDate: "2026-03-02",
    targets: null,
    consumed: { caloriesKcal: 10, proteinG: 0, carbsG: 0, fatG: 0 },
  }))
  const sync = createWatchNutrition({
    owner: "user-1",
    history: () => [],
    onSaved: jest.fn(),
    summary: summary as never,
  })

  await expect(sync.day()).resolves.toMatchObject({ kcalEaten: 10 })
  expect(summary).toHaveBeenCalledTimes(1)
  expect(fetchMealSummary).not.toHaveBeenCalled()
})

test("refetches the totals before a saved log is listed, so they always include it", async () => {
  const storedWhenSaved: (string | null)[] = []
  await nutrition(jest.fn(() => storedWhenSaved.push(stored))).save([log])
  expect(storedWhenSaved).toEqual([null])
  expect(stored).toBe('["log-1"]')
})

test("picks the meal type from the time of day", () => {
  const at = (hour: number) => mealTypeAt(new Date(2026, 2, 2, hour))
  expect([at(8), at(12), at(19), at(23), at(16)]).toEqual([
    "breakfast",
    "lunch",
    "dinner",
    "snack",
    "snack",
  ])
})

test("accepts well-formed food logs only", () => {
  const message = (logs: WireFoodLog[]) =>
    new FrameAssembler().push(encodeFrames({ t: "food", logs }, 2000, 1)[0]!)
  expect(message([log])).toBeDefined()
  expect(message([{ ...log, ref: "" }])).toBeUndefined()
  expect(message([{ ...log, at: 0 }])).toBeUndefined()
  expect(message(Array(21).fill(log))).toBeUndefined()
})

test("sends the day on connecting, saves the watch's logs, then sends the new totals", async () => {
  let eaten = 100
  const sync: WatchNutrition = {
    day: jest.fn(async () => wireDay({ kcalEaten: eaten })),
    save: jest.fn(async () => {
      eaten = 425
    }),
  }
  const link = new WatchLink("phone-1", sync)
  const settle = () => new Promise((resolve) => setImmediate(resolve))
  const keys = newKeyPair((length) => require("crypto").randomBytes(length))
  let channel: ReturnType<typeof establish>
  const deliver = (frames: string[]) => {
    for (const frame of frames) mockClient.listener.onMessage("watch-to-phone", frame, frame.length)
  }
  const receive = async (message: SyncMessage) => {
    const sealed = channel!.seal(binaryToBytes(encodeBody(message)))!
    deliver(splitFrames(bytesToBinary(sealed), 2000, 1))
    await settle()
  }
  // What the phone sent, as bodies; sealed ones are opened by a channel of their own.
  const sentBodies = () => {
    const opener = establish("watch", keys, phonePub!, undefined)!
    return mockClient.sendFrame.mock.calls
      .map(([frame]) => frame.slice(frame.indexOf("#", 1) + 1))
      .map((body) =>
        body.startsWith("") ? bytesToBinary(opener.open(binaryToBytes(body))!) : body,
      )
  }
  let phonePub: Uint8Array | undefined
  const days = () =>
    sentBodies()
      .map((body) =>
        voochealth.watch.v1.Envelope.decode(Uint8Array.from(body, (char) => char.charCodeAt(0))),
      )
      .flatMap((envelope) => (envelope.day ? [envelope.day.kcalEaten] : []))
  link.start()
  mockClient.listener.onStatus("connected")
  await settle()
  deliver(encodeFrames({ t: "welcome", v: SYNC_VERSION, ok: false, pub: keys.pub }, 2000, 1))
  await settle()
  const reveal = mockClient.sendFrame.mock.calls
    .map(([frame]) => new FrameAssembler().push(frame))
    .find((message) => message?.t === "key")
  if (reveal?.t !== "key") throw new Error("the phone sent no key")
  phonePub = reveal.pub
  channel = establish("watch", keys, phonePub, undefined)

  await receive({ t: "welcome", v: SYNC_VERSION, ok: true })
  await receive({ t: "food", logs: [log] })

  expect(sync.save).toHaveBeenCalledWith([log])
  expect(days()).toEqual([100, 425])
  link.destroy()
})

test("shows a meal before it is saved, from the meal the app already holds", async () => {
  const settle = jest.fn()
  const onPending = jest.fn((_meal: MealLog, _source: MealLog) => settle)
  const sync = createWatchNutrition({
    owner: "user-1",
    history: () => [source as unknown as MealLog],
    onPending,
    onSaved: jest.fn(),
  })

  jest.mocked(writeMeal).mockRejectedValueOnce(new Error("offline"))
  await sync.save([log])
  expect(onPending.mock.calls[0][0]).toMatchObject({ id: "watch-pending-log-1", imageUrl: null })
  expect(settle).toHaveBeenLastCalledWith()

  jest.mocked(writeMeal).mockResolvedValueOnce({ id: "m2" } as never)
  await sync.save([log])
  expect(settle).toHaveBeenLastCalledWith({ id: "m2" })
  expect(fetchMeal).not.toHaveBeenCalled()
})

test("offers only meals with a photo, from the latest copy that has one", () => {
  const bare = (id: string, name: string, day: string) => ({
    ...meal(id, name, `${day}T08:00:00Z`),
    imageUrl: null,
  })
  const favorites = favoritesFrom([
    meal("a", "Rice", "2026-02-27T08:00:00Z"),
    bare("b", "Rice", "2026-02-28"),
    bare("c", "Toast", "2026-03-01"),
    {
      ...meal("d", "Egg", "2026-02-20T08:00:00Z"),
      imageUrl: "https://food-media.tm-project.id.vn/egg.webp",
    },
  ])
  expect(favorites.map((item) => item.ref)).toEqual(["a", "d"])
})
