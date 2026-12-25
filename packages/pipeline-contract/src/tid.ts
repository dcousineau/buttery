/**
 * Mint the record key of a boxed recipe. Shared because both sides box recipes:
 * the web app on request, and the sweep when it autoimports one.
 *
 * A TID (https://atproto.com/specs/tid): 53 bits of microseconds since the epoch
 * and a 10-bit clock id, in 13 characters that sort by time.
 */

const ALPHABET = "234567abcdefghijklmnopqrstuvwxyz";

/** Two processes minting in the same microsecond differ here. */
const clockId = BigInt(Math.floor(Math.random() * 1024));

let lastMicros = 0n;

export function mintTid(): string {
  const now = BigInt(Date.now()) * 1000n;
  lastMicros = now > lastMicros ? now : lastMicros + 1n;
  let bits = (lastMicros << 10n) | clockId;
  let out = "";
  for (let i = 0; i < 13; i++) {
    out = ALPHABET[Number(bits & 31n)] + out;
    bits >>= 5n;
  }
  return out;
}
