import { createHmac } from "node:crypto";
import type { CodeParameters } from "../shared/code-parameters";

type Input = CodeParameters & { secret: string };

// A time-based code (TOTP, RFC 6238). Its counter is the number of periods since 1970.
export function generateTotp({ timestamp = Date.now(), ...input }: Input & { timestamp?: number }) {
  return generateHotp({ ...input, counter: Math.floor(timestamp / 1000 / input.period) });
}

// A counter-based code (HOTP, RFC 4226).
export function generateHotp({ secret, digits, algorithm, counter }: Omit<Input, "period"> & { counter: number }) {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac(algorithm, decodeBase32(secret)).update(message).digest();
  // The last four bits say where the number starts. Its first bit is dropped.
  const offset = digest[digest.length - 1] & 15;
  const number = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(number % 10 ** digits).padStart(digits, "0");
}

function decodeBase32(secret: string) {
  const bits = Array.from(secret, (character) => {
    const value = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(character);
    if (value < 0) throw new Error("Invalid secret");
    return value.toString(2).padStart(5, "0");
  }).join("");
  return Uint8Array.from(bits.match(/.{8}/g) ?? [], (byte) => Number.parseInt(byte, 2));
}
