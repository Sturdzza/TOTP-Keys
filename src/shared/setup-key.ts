// A setup key is the Base32 secret that a website shows next to its QR code.

// Four groups of four, such as "JBSW Y3DP EHPK 3PXP". A digit tells them from four short words.
export const groupedKey = /(?=[a-z\s-]{0,18}[2-7])(?:[a-z2-7]{4}[\s-]){3}[a-z2-7]{4}/i;

// Lowercase text needs a digit to count as a key. Otherwise long words would match.
const secretPatterns = [
  /otpauth/i,
  /[A-Z2-7]{16}|(?=[a-z]{0,15}[2-7])[a-z2-7]{16}/,
  groupedKey,
  // Only letters: four or more groups of four, all in one case. The last group may be shorter.
  /^(?:(?:[A-Z]{4}[\s-]?){4,}|(?:[a-z]{4}[\s-]?){4,})$/,
  /^(?:(?:[A-Z]{4}[\s-]){4,}[A-Z]{1,3}|(?:[a-z]{4}[\s-]){4,}[a-z]{1,3})$/
];
const compactKey = /^(?=.*[2-7])(?:[A-Z2-7]{16,}|[a-z2-7]{16,})$/;

// True for text that must never become a name, because names are part of exported profiles.
export const containsSecret = (text: string) =>
  secretPatterns.some((pattern) => pattern.test(text)) || compactKey.test(text.replace(/[\s=-]/g, ""));

// Returns the key in one standard form, or an empty text if it is not valid Base32.
export function normalizeSetupKey(text: string): string {
  const compact = text.replace(/[\s-]+/g, "").toUpperCase();
  const key = /^([A-Z2-7]{2,512})=*$/.exec(compact)?.[1] ?? "";
  // Other lengths don't add up to whole bytes.
  return [0, 2, 4, 5, 7].includes(key.length % 8) ? key : "";
}
