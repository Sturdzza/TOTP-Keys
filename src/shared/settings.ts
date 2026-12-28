import { cleanName } from "./clean-name";
import { algorithms, type CodeParameters, defaultParameters, isIntegerBetween, isValidPeriod } from "./code-parameters";
import { defaultLook, type Face, faces, type Look } from "./key-art";

// Stream Deck stores these names with every key, so they can't change.
export type Options = CodeParameters &
  Partial<Look> & {
    // The account's own name, from its setup link.
    label: string;
    // The text in Stream Deck's Title field.
    title?: string;
    face: Face;
    logo?: string;
    // What a tap does. Without either, it types the code.
    copy: boolean;
    enter: boolean;
    typeDelayMs: number;
    // What a hold does: show the code, type it and press Enter, or copy it. Without any, it counts as a tap.
    reveal: boolean;
    holdEnter: boolean;
    holdCopy: boolean;
    // Whether two taps lock and unlock the key, and whether it is locked now.
    lock: boolean;
    locked: boolean;
    // Only for drawing the key. The stored record decides which kind of code is made.
    hotp: boolean;
  };
export type KeySettings = Options & { accountId?: string };
// What Stream Deck gives back. It can be incomplete, or come from another version.
export type Settings = Partial<KeySettings>;
export type GlobalSettings = { theme?: Partial<Look> };

export const defaultOptions: Options = {
  ...defaultParameters,
  label: "",
  face: "ring",
  copy: false,
  enter: false,
  typeDelayMs: 0,
  reveal: false,
  holdEnter: false,
  holdCopy: false,
  lock: false,
  locked: false,
  hotp: false
};

const maxTypeDelayMs = 1000;

export const isAccountId = (id: unknown): id is string =>
  typeof id === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id);

// Keeps only known options. Wrong code options throw, because they would make wrong codes.
// Wrong display options fall back, so a key from a newer version keeps working.
export function parseOptions(input: Settings): Options {
  const all = { ...defaultOptions, ...input };
  if (!hasValidCodeOptions(all)) throw new Error("Invalid key options");
  return {
    digits: all.digits,
    algorithm: all.algorithm,
    period: all.period,
    typeDelayMs: all.typeDelayMs,
    label: cleanName(all.label),
    // A title of only spaces hides the name.
    ...(all.title && { title: cleanName(all.title) || " " }),
    face: faces.includes(all.face) ? all.face : defaultOptions.face,
    ...(isLogo(all.logo) && { logo: all.logo }),
    copy: all.copy === true,
    enter: all.enter === true,
    reveal: all.reveal === true,
    holdEnter: all.holdEnter === true,
    holdCopy: all.holdCopy === true,
    lock: all.lock === true,
    locked: all.lock === true && all.locked === true,
    hotp: all.hotp === true,
    ...parseLook(input)
  };
}

function hasValidCodeOptions({ digits, algorithm, period, typeDelayMs, enter, holdEnter }: Options) {
  const validParameters = [6, 7, 8].includes(digits) && algorithms.includes(algorithm) && isValidPeriod(period);
  if (!validParameters || !isIntegerBetween(typeDelayMs, 0, maxTypeDelayMs)) return false;
  const pressesEnter = enter === true || holdEnter === true;
  return typingTimeMs({ digits, enter: pressesEnter, typeDelayMs }) + 300 < period * 1000;
}

// The pauses between the keystrokes of one code.
export const typingTimeMs = ({ digits, enter, typeDelayMs }: Pick<Options, "digits" | "enter" | "typeDelayMs">) =>
  typeDelayMs * (enter ? digits : digits - 1);

const isColor = (value: unknown) => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
const isFont = (value: unknown) => typeof value === "string" && /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,63}$/u.test(value);

// A key without a background color has no look of its own and follows the shared theme.
export function parseLook(input?: Partial<Look>): Look | undefined {
  if (!input?.background) return;
  const { background, foreground, accent, warning, font } = { ...defaultLook, ...input };
  if (![background, foreground, accent, warning].every(isColor)) return;
  return { background, foreground, accent, warning, font: isFont(font) ? font : defaultLook.font };
}

export const parseTheme = (settings?: GlobalSettings): Look => parseLook(settings?.theme) ?? defaultLook;

// Logos are part of the key's settings and drawn every second, so they stay small.
export const maxLogoLength = 40_000;
// 64 pixels always fit, even as pure noise.
export const logoSizes = [96, 64];
const pngPrefix = "data:image/png;base64,";
// A PNG starts with its width and height. Checking them stops a tiny file that unpacks into a huge image.
const logoStarts = logoSizes.map((size) => {
  const side = `\0\0\0${String.fromCharCode(size)}`;
  return pngPrefix + btoa(`\x89PNG\r\n\x1a\n\0\0\0\rIHDR${side}${side}`);
});

const isLogo = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length <= maxLogoLength &&
  logoStarts.some((start) => value.startsWith(start)) &&
  /^[A-Za-z0-9+/]+={0,2}$/.test(value.slice(pngPrefix.length));
