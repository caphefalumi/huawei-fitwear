import { describe, expect, it } from '@ohos/hypium';
import {
  Channel,
  KeyPair,
  bytesToHex,
  commitment,
  establish,
  hexToKey,
  matchesCommitment,
  newKeyPair,
} from '../main/ets/features/link/SecureLink';

/**
 * The phone's secure-link.test.ts checks the same vectors, so that the two apps agree on every
 * byte: the keys, the code, the pair key and what a sealed message looks like.
 */
function sequence(start: number): Uint8Array {
  const out = new Uint8Array(32);
  for (let index = 0; index < 32; index++) {
    out[index] = start + index;
  }
  return out;
}

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let index = 0; index < out.length; index++) {
    out[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return out;
}

const BODY: Uint8Array = fromHex('0102030405');

function phoneKeys(): KeyPair {
  return newKeyPair((): Uint8Array => sequence(1));
}

function watchKeys(): KeyPair {
  return newKeyPair((): Uint8Array => sequence(0x80));
}

export default function secureLinkTest() {
  describe('SecureLink', () => {
    it('derives the keys, the commitment and the code the phone derives', 0, () => {
      expect(bytesToHex(phoneKeys().pub)).assertEqual(
        '07a37cbc142093c8b755dc1b10e86cb426374ad16aa853ed0bdfc0b2b86d1c7c',
      );
      expect(bytesToHex(watchKeys().pub)).assertEqual(
        '493e82fc74464a59268817623d2053c5eb8e2cc4a988b4fee179ec6b010d531d',
      );
      expect(bytesToHex(commitment(phoneKeys().pub))).assertEqual(
        '5737958cc7d7b90f705609c55af8691e',
      );
      const channel = establish(true, watchKeys(), phoneKeys().pub, undefined) as Channel;
      expect(channel.code).assertEqual('496923');
      expect(bytesToHex(channel.pairKey)).assertEqual(
        '814b9171ab71346d0b2f1ba9cb6fc0e8ac810ded2be724413225a20d12823ffd',
      );
    });

    it('seals what the phone opens, and opens what the phone seals', 0, () => {
      const fresh = establish(true, watchKeys(), phoneKeys().pub, undefined) as Channel;
      expect(bytesToHex(fresh.seal(BODY) as Uint8Array)).assertEqual(
        '010000000058110a49d83320585658f54e49e02354a2e1fa6e3d',
      );
      expect(
        bytesToHex(
          fresh.open(fromHex('010000000052f9ff5bd9050a33748eb36fee7978bc4449f80c1f')) as Uint8Array,
        ),
      ).assertEqual('0102030405');

      const pairKey = sequence(0xa0);
      const paired = establish(true, watchKeys(), phoneKeys().pub, pairKey) as Channel;
      expect(bytesToHex(paired.seal(BODY) as Uint8Array)).assertEqual(
        '0100000000d1cb9f465f3f4240e35b3b7ea1f8ecac47da110923',
      );
      expect(
        bytesToHex(
          paired.open(
            fromHex('010000000003ccf4b3b809be90e7fdde9731ed1607b3a662c17f'),
          ) as Uint8Array,
        ),
      ).assertEqual('0102030405');
    });

    it('does not open without the pair key, twice, out of date or changed', 0, () => {
      const pairKey = sequence(0xa0);
      const phoneSealed = fromHex('010000000003ccf4b3b809be90e7fdde9731ed1607b3a662c17f');
      const without = establish(true, watchKeys(), phoneKeys().pub, undefined) as Channel;
      expect(without.open(phoneSealed) === undefined).assertTrue();

      const channel = establish(true, watchKeys(), phoneKeys().pub, pairKey) as Channel;
      const changed = phoneSealed.slice(0);
      changed[7] ^= 1;
      expect(channel.open(changed) === undefined).assertTrue();
      expect(channel.open(phoneSealed.slice(0, 20)) === undefined).assertTrue();
      expect(channel.open(fromHex('01')) === undefined).assertTrue();
      expect(channel.open(phoneSealed) !== undefined).assertTrue();
      expect(channel.open(phoneSealed) === undefined).assertTrue();
    });

    it('commits to a key, and refuses another', 0, () => {
      const commit = commitment(phoneKeys().pub);
      expect(matchesCommitment(phoneKeys().pub, commit)).assertTrue();
      expect(matchesCommitment(watchKeys().pub, commit)).assertFalse();
      expect(matchesCommitment(phoneKeys().pub, commit.slice(0, 15))).assertFalse();
    });

    it('refuses a key that cannot be used', 0, () => {
      expect(
        establish(true, watchKeys(), new Uint8Array(32), undefined) === undefined,
      ).assertTrue();
      expect(
        establish(true, watchKeys(), new Uint8Array(31), undefined) === undefined,
      ).assertTrue();
    });

    it('keeps a key as hex, and reads back only a whole one', 0, () => {
      const key = sequence(0xa0);
      expect(bytesToHex(hexToKey(bytesToHex(key)) as Uint8Array)).assertEqual(bytesToHex(key));
      expect(hexToKey('') === undefined).assertTrue();
      expect(hexToKey('zz'.repeat(32)) === undefined).assertTrue();
    });
  });
}
