// Types of Nacl.js, which scripts/sync-proto.ts writes from node_modules/tweetnacl. ArkTS reads the
// types of a JavaScript file from a .d.ets beside it.

/** X25519 public key of a 32-byte secret. */
export declare function scalarMultBase(secret: Uint8Array): Uint8Array;

/** X25519 shared secret of our secret key and their public key. */
export declare function scalarMult(secret: Uint8Array, pub: Uint8Array): Uint8Array;

/** SHA-512. */
export declare function hash(message: Uint8Array): Uint8Array;

/** XSalsa20-Poly1305: the message sealed with a 24-byte nonce and a 32-byte key. */
export declare function secretbox(
  message: Uint8Array,
  nonce: Uint8Array,
  key: Uint8Array,
): Uint8Array;

/** What `secretbox` sealed, or null if the box was not made with this nonce and key. */
export declare function secretboxOpen(
  box: Uint8Array,
  nonce: Uint8Array,
  key: Uint8Array,
): Uint8Array | null;
