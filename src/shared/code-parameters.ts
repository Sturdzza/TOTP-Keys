type Algorithm = "SHA1" | "SHA256" | "SHA512";
export type Digits = 6 | 7 | 8;
export type CodeParameters = { digits: Digits; period: number; algorithm: Algorithm };

export const algorithms: readonly Algorithm[] = ["SHA1", "SHA256", "SHA512"];
export const defaultParameters: CodeParameters = { digits: 6, period: 30, algorithm: "SHA1" };

export const isIntegerBetween = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;

// In seconds, up to one day.
export const isValidPeriod = (value: unknown) => isIntegerBetween(value, 1, 86_400);

// The next number of a counter-based account. It has up to 15 digits.
export const isValidCounter = (value: unknown) => isIntegerBetween(value, 0, 999_999_999_999_999);
