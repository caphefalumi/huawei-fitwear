/**
 * Encryption of the phone ↔ watch link, done in the app on top of one GATT characteristic: the
 * Bluetooth link itself is neither bonded nor encrypted (docs/watch/phone-sync.md, "Encryption").
 * Mirrors apps/mobile/src/features/watch/secure-link.ts, which describes the handshake and the
 * format of a sealed message — change both together.
 *
 * Nothing here touches the platform, so that the logic can be tested away from the device. The
 * source of random numbers is passed in.
 */
import { hash, scalarMult, scalarMultBase, secretbox, secretboxOpen } from './Nacl';

export const KEY_BYTES: number = 32;
export const COMMIT_BYTES: number = 16;
/** The first byte of a sealed message. No protobuf message starts with it (field number 0). */
export const SEALED: number = 0x01;
const COUNTER_BYTES: number = 4;
const NONCE_BYTES: number = 24;
const BOX_OVERHEAD: number = 16;
const MAX_COUNTER: number = 0xffffffff;
const CODE_DIGITS: number = 6;

export type Random = (length: number) => Uint8Array;

export class KeyPair {
  secret: Uint8Array;
  pub: Uint8Array;

  constructor(secret: Uint8Array, pub: Uint8Array) {
    this.secret = secret;
    this.pub = pub;
  }
}

function utf8(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index++) {
    out[index] = text.charCodeAt(index);
  }
  return out;
}

function join(parts: Uint8Array[]): Uint8Array {
  let size = 0;
  for (const part of parts) {
    size += part.length;
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** SHA-512 of a label and fixed-size parts, so one use of a hash cannot pass for another. */
function digest(label: string, parts: Uint8Array[]): Uint8Array {
  const all: Uint8Array[] = [utf8(label)];
  for (const part of parts) {
    all.push(part);
  }
  return hash(join(all));
}

export function newKeyPair(random: Random): KeyPair {
  const secret = random(KEY_BYTES);
  return new KeyPair(secret, scalarMultBase(secret));
}

/** What the phone sends before it reveals its public key. */
export function commitment(pub: Uint8Array): Uint8Array {
  return digest('fitwear/v1/commit', [pub]).slice(0, COMMIT_BYTES);
}

export function matchesCommitment(pub: Uint8Array, commit: Uint8Array): boolean {
  if (commit.length !== COMMIT_BYTES) {
    return false;
  }
  const expected = commitment(pub);
  let diff = 0;
  for (let index = 0; index < COMMIT_BYTES; index++) {
    diff |= expected[index] ^ commit[index];
  }
  return diff === 0;
}

function nonce(counter: number): Uint8Array {
  const out = new Uint8Array(NONCE_BYTES);
  out[0] = counter & 0xff;
  out[1] = (counter >>> 8) & 0xff;
  out[2] = (counter >>> 16) & 0xff;
  out[3] = (counter >>> 24) & 0xff;
  return out;
}

/** Keys and counters of one secured link; one per handshake, never reused. */
export class Channel {
  /** Six digits for the wearer to compare on both devices. */
  readonly code: string;
  /** What both devices keep after the wearer allowed this one, to authenticate later links. */
  readonly pairKey: Uint8Array;
  private sendKey: Uint8Array;
  private receiveKey: Uint8Array;
  private sent: number = 0;
  private received: number = -1;

  constructor(sendKey: Uint8Array, receiveKey: Uint8Array, code: string, pairKey: Uint8Array) {
    this.sendKey = sendKey;
    this.receiveKey = receiveKey;
    this.code = code;
    this.pairKey = pairKey;
  }

  /** A sealed message holding `body`; undefined once the counter has run out. */
  seal(body: Uint8Array): Uint8Array | undefined {
    if (this.sent > MAX_COUNTER) {
      return undefined;
    }
    const counter = this.sent++;
    const header = new Uint8Array(1 + COUNTER_BYTES);
    header[0] = SEALED;
    header[1] = counter & 0xff;
    header[2] = (counter >>> 8) & 0xff;
    header[3] = (counter >>> 16) & 0xff;
    header[4] = (counter >>> 24) & 0xff;
    return join([header, secretbox(body, nonce(counter), this.sendKey)]);
  }

  /** The message inside, or undefined if it was not sealed with this channel's key or is old. */
  open(sealed: Uint8Array): Uint8Array | undefined {
    if (sealed.length < 1 + COUNTER_BYTES + BOX_OVERHEAD || sealed[0] !== SEALED) {
      return undefined;
    }
    const counter = (sealed[1] | (sealed[2] << 8) | (sealed[3] << 16) | (sealed[4] << 24)) >>> 0;
    if (counter <= this.received) {
      return undefined;
    }
    const body = secretboxOpen(sealed.slice(1 + COUNTER_BYTES), nonce(counter), this.receiveKey);
    if (body === null) {
      return undefined;
    }
    this.received = counter;
    return body;
  }
}

/** Lower-case hex, to keep a key in the watch's preferences. */
export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let index = 0; index < bytes.length; index++) {
    out += (bytes[index] < 16 ? '0' : '') + bytes[index].toString(16);
  }
  return out;
}

/** The key saved with `bytesToHex`, or undefined if the text is not one. */
export function hexToKey(hex: string): Uint8Array | undefined {
  if (hex.length !== KEY_BYTES * 2) {
    return undefined;
  }
  const out = new Uint8Array(KEY_BYTES);
  for (let index = 0; index < KEY_BYTES; index++) {
    const value = parseInt(hex.slice(index * 2, index * 2 + 2), 16);
    if (isNaN(value)) {
      return undefined;
    }
    out[index] = value;
  }
  return out;
}

function isZero(bytes: Uint8Array): boolean {
  for (let index = 0; index < bytes.length; index++) {
    if (bytes[index] !== 0) {
      return false;
    }
  }
  return true;
}

/**
 * The channel both sides get from their own secret key and the other's public key. `pairKey` is
 * the one saved from an earlier pairing, if any. Undefined if the other's key is not usable.
 * `watchSide` is true on the watch, false on the phone.
 */
export function establish(
  watchSide: boolean,
  mine: KeyPair,
  theirs: Uint8Array,
  pairKey: Uint8Array | undefined,
): Channel | undefined {
  if (theirs.length !== KEY_BYTES) {
    return undefined;
  }
  const shared = scalarMult(mine.secret, theirs);
  // A key of low order makes the secret all zeros whatever our own key is.
  if (isZero(shared)) {
    return undefined;
  }
  const transcript = watchSide ? join([theirs, mine.pub]) : join([mine.pub, theirs]);
  const keys =
    pairKey !== undefined
      ? digest('fitwear/v1/keys/paired', [shared, transcript, pairKey])
      : digest('fitwear/v1/keys/new', [shared, transcript]);
  const toWatch = keys.slice(0, KEY_BYTES);
  const toPhone = keys.slice(KEY_BYTES);
  const word = digest('fitwear/v1/code', [shared, transcript]);
  const number = (word[0] * 16777216 + (word[1] << 16) + (word[2] << 8) + word[3]) % 1000000;
  let code = `${number}`;
  while (code.length < CODE_DIGITS) {
    code = `0${code}`;
  }
  const pair = digest('fitwear/v1/pair', [shared, transcript]).slice(0, KEY_BYTES);
  return watchSide
    ? new Channel(toPhone, toWatch, code, pair)
    : new Channel(toWatch, toPhone, code, pair);
}
