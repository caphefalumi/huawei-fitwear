import { commitment, establish, matchesCommitment, newKeyPair, SEALED } from "../secure-link"

/**
 * The watch's SecureLink.test.ets checks the same vectors, so that the two apps agree on every
 * byte: the keys, the code, the pair key and what a sealed message looks like.
 */
const bytes = (start: number) => Uint8Array.from({ length: 32 }, (_, index) => start + index)
const hex = (data: Uint8Array) => Buffer.from(data).toString("hex")
const fromHex = (text: string) => Uint8Array.from(Buffer.from(text, "hex"))

const phone = newKeyPair(() => bytes(1))
const watch = newKeyPair(() => bytes(0x80))
const PAIR_KEY = bytes(0xa0)
const BODY = Uint8Array.of(1, 2, 3, 4, 5)

test("derives the keys, the commitment and the code the watch derives", () => {
  expect(hex(phone.pub)).toBe("07a37cbc142093c8b755dc1b10e86cb426374ad16aa853ed0bdfc0b2b86d1c7c")
  expect(hex(watch.pub)).toBe("493e82fc74464a59268817623d2053c5eb8e2cc4a988b4fee179ec6b010d531d")
  expect(hex(commitment(phone.pub))).toBe("5737958cc7d7b90f705609c55af8691e")

  const [mine, theirs] = [
    establish("phone", phone, watch.pub, undefined)!,
    establish("watch", watch, phone.pub, undefined)!,
  ]
  expect(mine.code).toBe("496923")
  expect(theirs.code).toBe("496923")
  expect(hex(mine.pairKey)).toBe("814b9171ab71346d0b2f1ba9cb6fc0e8ac810ded2be724413225a20d12823ffd")
  expect(hex(theirs.pairKey)).toBe(hex(mine.pairKey))
})

test("seals what the watch seals, and opens what the watch opens", () => {
  const sealed = {
    new: {
      toWatch: "010000000052f9ff5bd9050a33748eb36fee7978bc4449f80c1f",
      toPhone: "010000000058110a49d83320585658f54e49e02354a2e1fa6e3d",
    },
    paired: {
      toWatch: "010000000003ccf4b3b809be90e7fdde9731ed1607b3a662c17f",
      toPhone: "0100000000d1cb9f465f3f4240e35b3b7ea1f8ecac47da110923",
    },
  }
  for (const [name, pairKey] of [
    ["new", undefined],
    ["paired", PAIR_KEY],
  ] as const) {
    const mine = establish("phone", phone, watch.pub, pairKey)!
    const theirs = establish("watch", watch, phone.pub, pairKey)!
    expect(hex(mine.seal(BODY)!)).toBe(sealed[name].toWatch)
    expect(hex(theirs.seal(BODY)!)).toBe(sealed[name].toPhone)
    expect(theirs.open(fromHex(sealed[name].toWatch))).toEqual(BODY)
    expect(mine.open(fromHex(sealed[name].toPhone))).toEqual(BODY)
  }
})

test("a watch that lacks the pair key cannot open what the phone seals, nor the phone its replies", () => {
  const mine = establish("phone", phone, watch.pub, PAIR_KEY)!
  const theirs = establish("watch", watch, phone.pub, undefined)!
  expect(theirs.open(mine.seal(BODY)!)).toBeUndefined()
  expect(mine.open(theirs.seal(BODY)!)).toBeUndefined()
})

test("counts messages: nothing is opened twice or out of date, and a gap is fine", () => {
  const mine = establish("phone", phone, watch.pub, undefined)!
  const theirs = establish("watch", watch, phone.pub, undefined)!
  const [first, second, third] = [mine.seal(BODY)!, mine.seal(BODY)!, mine.seal(BODY)!]

  expect(theirs.open(first)).toEqual(BODY)
  expect(theirs.open(first)).toBeUndefined()
  // The second never arrived; the third is still newer than anything opened.
  expect(theirs.open(third)).toEqual(BODY)
  expect(theirs.open(second)).toBeUndefined()
})

test("rejects a changed, a short and an unmarked message", () => {
  const mine = establish("phone", phone, watch.pub, undefined)!
  const theirs = establish("watch", watch, phone.pub, undefined)!
  const sealed = mine.seal(BODY)!

  for (const index of [0, 1, 5, sealed.length - 1]) {
    const changed = Uint8Array.from(sealed)
    changed[index]! ^= 1
    expect(theirs.open(changed)).toBeUndefined()
  }
  expect(theirs.open(sealed.slice(0, 20))).toBeUndefined()
  expect(theirs.open(Uint8Array.of(SEALED))).toBeUndefined()
  // Nothing that failed has used up the counter.
  expect(theirs.open(sealed)).toEqual(BODY)
})

test("keys of a handshake do not open another's", () => {
  const other = newKeyPair(() => bytes(0x40))
  const mine = establish("phone", phone, watch.pub, undefined)!
  const stranger = establish("watch", other, phone.pub, undefined)!
  expect(stranger.open(mine.seal(BODY)!)).toBeUndefined()
  // Someone between the two sees a different code on each side.
  expect(stranger.code).not.toBe(mine.code)
})

test("commits to a key, and refuses another", () => {
  const commit = commitment(phone.pub)
  expect(matchesCommitment(phone.pub, commit)).toBe(true)
  expect(matchesCommitment(watch.pub, commit)).toBe(false)
  expect(matchesCommitment(phone.pub, commit.slice(0, 15))).toBe(false)
})

test("refuses a key that cannot be used", () => {
  expect(establish("phone", phone, new Uint8Array(32), undefined)).toBeUndefined()
  expect(establish("phone", phone, new Uint8Array(31), undefined)).toBeUndefined()
})

test("does not seal beyond the last counter", () => {
  const channel = establish("phone", phone, watch.pub, undefined)!
  // The counter is private: set it as a link that has sent four billion messages would have.
  ;(channel as unknown as { sent: number }).sent = 0xffffffff + 1
  expect(channel.seal(BODY)).toBeUndefined()
})
