import { cryptoFramework } from '@kit.CryptoArchitectureKit';
import { util } from '@kit.ArkTS';
import { hash } from './Nacl';

const MAX_BYTES: number = 64;
const SYSTEM_BYTES: number = 64;
const UUID_BLOCKS: number = 2;

/**
 * Random bytes for the link's keys, at most 64. The operating system's random generator is the
 * entropy, the only thing taken from the platform's crypto API: the link's keys, encryption and
 * handshake are the app's own. Random UUIDs, the clock and Math.random are mixed in and SHA-512
 * spreads it all, so that a weakness in one source alone would not decide a key. If the system
 * generator fails, the other sources stand in.
 */
export function randomBytes(length: number): Uint8Array {
  let system = new Uint8Array(0);
  try {
    system = cryptoFramework.createRandom().generateRandomSync(SYSTEM_BYTES).data;
  } catch {
    system = new Uint8Array(0);
  }
  const seed = new Uint8Array(system.length + UUID_BLOCKS * 16 + 16);
  seed.set(system, 0);
  for (let block = 0; block < UUID_BLOCKS; block++) {
    seed.set(util.generateRandomBinaryUUID(false), system.length + block * 16);
  }
  const base = system.length + UUID_BLOCKS * 16;
  for (let part = 0; part < 4; part++) {
    const word = part === 0 ? Date.now() % 4294967296 : Math.floor(Math.random() * 4294967296);
    for (let byte = 0; byte < 4; byte++) {
      seed[base + part * 4 + byte] = Math.floor(word / Math.pow(2, 8 * byte)) % 256;
    }
  }
  return hash(seed).slice(0, Math.min(length, MAX_BYTES));
}
