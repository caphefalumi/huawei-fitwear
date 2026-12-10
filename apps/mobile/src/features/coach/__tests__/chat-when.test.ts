import { chatWhen } from "../screens/coach-screen"

test("a chat shows its day, and the time too when another chat has the same title", () => {
  const morning = { title: "How much protein?", updatedAt: "2026-12-09T09:05:00" }
  const evening = { title: "How much protein?", updatedAt: "2026-12-09T17:40:00" }
  const other = { title: "Plan my week", updatedAt: "2026-12-08T12:00:00" }

  expect(chatWhen(other, [morning, evening, other])).toBe("Dec 8")
  expect(chatWhen(morning, [morning, evening, other])).toBe("Dec 9, 9:05 AM")
  expect(chatWhen(evening, [morning, evening, other])).toBe("Dec 9, 5:40 PM")
})
