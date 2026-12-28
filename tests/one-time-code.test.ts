import { expect, test } from "bun:test";
import { generateHotp, generateTotp } from "../src/services/one-time-code";

// "1234567890" in Base32. The standards repeat it to the length of each hash.
const digits = "GEZDGNBVGY3TQOJQ";

test("time-based codes match the examples of RFC 6238", () => {
  const secrets = {
    SHA1: digits.repeat(2),
    SHA256: `${digits.repeat(3)}GEZA`,
    SHA512: `${digits.repeat(6)}GEZDGNA`
  };
  for (const [seconds, SHA1, SHA256, SHA512] of [
    [59, "94287082", "46119246", "90693936"],
    [1111111109, "07081804", "68084774", "25091201"],
    [1111111111, "14050471", "67062674", "99943326"],
    [1234567890, "89005924", "91819424", "93441116"],
    [2000000000, "69279037", "90698825", "38618901"],
    [20000000000, "65353130", "77737706", "47863826"]
  ] as const) {
    const generate = (algorithm: keyof typeof secrets) =>
      generateTotp({ secret: secrets[algorithm], digits: 8, period: 30, algorithm, timestamp: seconds * 1000 });
    expect([generate("SHA1"), generate("SHA256"), generate("SHA512")]).toEqual([SHA1, SHA256, SHA512]);
  }
});

test("counter-based codes match the examples of RFC 4226", () => {
  const codes = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
  for (const [counter, code] of codes.entries())
    expect(generateHotp({ secret: digits.repeat(2), digits: 6, algorithm: "SHA1", counter })).toBe(code);
});
