import {
  clearDraftPayload,
  readDraftPayload,
  writeDraftPayload,
} from "@/features/workout/store/database.web"

test("a draft is stored per user and read back until it is cleared", async () => {
  expect(await readDraftPayload("user-a")).toBeNull()

  await writeDraftPayload("user-a", '{"sets":3}')
  await writeDraftPayload("user-b", '{"sets":1}')
  expect(await readDraftPayload("user-a")).toBe('{"sets":3}')
  expect(await readDraftPayload("user-b")).toBe('{"sets":1}')

  await writeDraftPayload("user-a", '{"sets":4}')
  expect(await readDraftPayload("user-a")).toBe('{"sets":4}')

  await clearDraftPayload("user-a")
  expect(await readDraftPayload("user-a")).toBeNull()
  expect(await readDraftPayload("user-b")).toBe('{"sets":1}')
})
