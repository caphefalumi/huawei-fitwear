/**
 * Encryption of the phone ↔ watch link, done in the app on top of one GATT characteristic: the
 * Bluetooth link itself is neither bonded nor encrypted (docs/watch/phone-sync.md, "Encryption").
 * Mirrors apps/watch/entry/src/main/ets/features/link/SecureLink.ets — change both together.
 *
 * Handshake, once per connection:
 *   1. The phone sends its hello with a commitment to its X25519 public key.
 *   2. The watch answers with its own public key.
 *   3. The phone reveals its key; the watch checks it against the commitment.
 * Both then hold the same X25519 secret. Session keys come from it, from both public keys and, once
 * paired, from a secret only the two devices know (the pair key). Without that secret a stranger
 * cannot read or forge a message, and a watch or phone that lacks it cannot open the other's.
 * The first time, there is no pair key: the wearer compares the six-digit code both devices show,
 * which differs if someone sits between them, and taps Allow. Committing to the key first is what
 * stops that someone from trying keys until the codes match.
 *
 * A sealed message is `0x01`, a 4-byte counter, then the NaCl secretbox (XSalsa20-Poly1305) of the
 * message with a nonce made from the counter. Each direction has its own key and counter, and a
 * message whose counter is not above the last one opened is dropped, so nothing replays.
 */

import nacl from "tweetnacl"

export const KEY_BYTES = 32
export const COMMIT_BYTES = 16
/** The first byte of a sealed message. No protobuf message starts with it (field number 0). */
export const SEALED = 0x01
const COUNTER_BYTES = 4
const NONCE_BYTES = 24
const MAX_COUNTER = 0xffffffff

export type Role = "phone" | "watch"
export type KeyPair = { secret: Uint8Array; pub: Uint8Array }
export type Random = (length: number) => Uint8Array

function utf8(text: string): Uint8Array {
  return Uint8Array.from(text, (char) => char.charCodeAt(0))
}

function join(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

/** SHA-512 of a label and fixed-size parts, so one use of a hash cannot pass for another. */
function digest(label: string, ...parts: Uint8Array[]): Uint8Array {
  return nacl.hash(join(utf8(label), ...parts))
}

export function newKeyPair(random: Random): KeyPair {
  const secret = random(KEY_BYTES)
  return { secret, pub: nacl.scalarMult.base(secret) }
}

/** What the phone sends before it reveals its public key. */
export function commitment(pub: Uint8Array): Uint8Array {
  return digest("fitwear/v1/commit", pub).slice(0, COMMIT_BYTES)
}

export function matchesCommitment(pub: Uint8Array, commit: Uint8Array): boolean {
  const expected = commitment(pub)
  if (commit.length !== COMMIT_BYTES) return false
  let diff = 0
  for (let index = 0; index < COMMIT_BYTES; index++) diff |= expected[index]! ^ commit[index]!
  return diff === 0
}

/** Keys and counters of one secured link; one per handshake, never reused. */
export class Channel {
  /** Six digits for the wearer to compare on both devices. */
  readonly code: string
  /** What both devices keep after the wearer allowed this one, to authenticate later links. */
  readonly pairKey: Uint8Array
  private sent = 0
  private received = -1

  constructor(
    private readonly sendKey: Uint8Array,
    private readonly receiveKey: Uint8Array,
    code: string,
    pairKey: Uint8Array,
  ) {
    this.code = code
    this.pairKey = pairKey
  }

  /** A sealed message holding `body`; undefined once the counter has run out. */
  seal(body: Uint8Array): Uint8Array | undefined {
    if (this.sent > MAX_COUNTER) return undefined
    const counter = this.sent++
    const header = new Uint8Array(1 + COUNTER_BYTES)
    header[0] = SEALED
    new DataView(header.buffer).setUint32(1, counter, true)
    return join(header, nacl.secretbox(body, nonce(counter), this.sendKey))
  }

  /** The message inside, or undefined if it was not sealed with this channel's key or is old. */
  open(sealed: Uint8Array): Uint8Array | undefined {
    if (sealed.length < 1 + COUNTER_BYTES + nacl.secretbox.overheadLength) return undefined
    if (sealed[0] !== SEALED) return undefined
    const counter = new DataView(sealed.buffer, sealed.byteOffset, sealed.length).getUint32(1, true)
    if (counter <= this.received) return undefined
    const body = nacl.secretbox.open(
      sealed.subarray(1 + COUNTER_BYTES),
      nonce(counter),
      this.receiveKey,
    )
    if (!body) return undefined
    this.received = counter
    return body
  }
}

function nonce(counter: number): Uint8Array {
  const out = new Uint8Array(NONCE_BYTES)
  new DataView(out.buffer).setUint32(0, counter, true)
  return out
}

/**
 * The channel both sides get from their own secret key and the other's public key. `pairKey` is
 * the one saved from an earlier pairing, if any. Undefined if the other's key is not usable.
 */
export function establish(
  role: Role,
  mine: KeyPair,
  theirs: Uint8Array,
  pairKey: Uint8Array | undefined,
): Channel | undefined {
  if (theirs.length !== KEY_BYTES) return undefined
  const shared = nacl.scalarMult(mine.secret, theirs)
  // A key of low order makes the secret all zeros whatever our own key is.
  if (shared.every((byte) => byte === 0)) return undefined
  const [phone, watch] = role === "phone" ? [mine.pub, theirs] : [theirs, mine.pub]
  const transcript = join(phone, watch)
  const keys = pairKey
    ? digest("fitwear/v1/keys/paired", shared, transcript, pairKey)
    : digest("fitwear/v1/keys/new", shared, transcript)
  const [toWatch, toPhone] = [keys.slice(0, KEY_BYTES), keys.slice(KEY_BYTES)]
  const number = new DataView(digest("fitwear/v1/code", shared, transcript).buffer).getUint32(0)
  return new Channel(
    role === "phone" ? toWatch : toPhone,
    role === "phone" ? toPhone : toWatch,
    String(number % 1_000_000).padStart(6, "0"),
    digest("fitwear/v1/pair", shared, transcript).slice(0, KEY_BYTES),
  )
}
