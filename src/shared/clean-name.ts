const maxLength = 80;
// Control characters, halves of an emoji, line breaks, and marks that turn the text around them.
const unsafeCharacters = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069\ufffe\uffff]+/gu;

// Makes a name safe to draw on a key.
export const cleanName = (value: unknown) =>
  typeof value === "string" ? value.slice(0, maxLength).replace(unsafeCharacters, " ").trim() : "";
