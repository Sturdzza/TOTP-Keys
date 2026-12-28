import { expect, test } from "bun:test";
import { readKeySettings } from "../src/services/key-settings";
import { defaultLook, fonts } from "../src/shared/key-art";
import { defaultOptions, maxLogoLength, parseOptions, parseTheme, type Settings } from "../src/shared/settings";
import { createPng } from "./helpers/png";

const ownLook = {
  background: "#010101",
  foreground: "#020202",
  accent: "#030303",
  warning: "#040404",
  font: "Georgia"
};

test("only known settings and a valid account reference survive", () => {
  const accountId = crypto.randomUUID();
  const stored = { accountId, label: "  Work  ", secret: "fake", secretPlaintext: "fake", hasSecret: true, extra: 123 };
  expect(readKeySettings(stored)).toEqual({ ...defaultOptions, label: "Work", accountId });
  expect(readKeySettings({ accountId: "malformed" })).toEqual(defaultOptions);
  expect([defaultOptions.reveal, defaultOptions.holdEnter]).toEqual([false, false]);
});

test("options that would make a wrong or late code are refused", () => {
  for (const options of [
    { typeDelayMs: -1 },
    { typeDelayMs: 1001 },
    { period: NaN },
    { period: 5, digits: 6 as const, typeDelayMs: 940 },
    { period: 5, digits: 8 as const, enter: true, typeDelayMs: 600 },
    { period: 5, digits: 8 as const, holdEnter: true, typeDelayMs: 600 }
  ])
    expect(() => parseOptions(options)).toThrow();
  expect(parseOptions({ typeDelayMs: 1000 }).typeDelayMs).toBe(1000);
  // Six digits have five pauses, and Enter adds one more.
  expect(parseOptions({ period: 5, typeDelayMs: 939 }).typeDelayMs).toBe(939);
});

test("without the option to lock, no key stays locked", () => {
  expect(parseOptions({ lock: true, locked: true })).toMatchObject({ lock: true, locked: true });
  expect(parseOptions({ locked: true })).toMatchObject({ lock: false, locked: false });
});

test("a name can't break the key, its picture or the text around it", () => {
  for (const [label, cleaned] of [
    ["a\nb", "a b"],
    ["\ud800", ""],
    [`${"x".repeat(79)}😀`, "x".repeat(79)],
    ["\u202eevil\uffff", "evil"],
    ["👨‍👩‍👧 Família", "👨‍👩‍👧 Família"],
    [7, ""]
  ])
    expect(parseOptions({ label } as Settings).label).toBe(cleaned as string);
});

test("unknown or unsafe display settings fall back instead of breaking the key", () => {
  const unsafeLook = { ...ownLook, accent: '#ffffff"/><script>' };
  const wrong = { face: "hologram", reveal: "yes", holdEnter: "yes", enter: 1, ...unsafeLook };
  expect(parseOptions(wrong as never)).toEqual(defaultOptions);
  expect(parseOptions(ownLook)).toEqual({ ...defaultOptions, ...ownLook });
  expect(parseTheme({ theme: ownLook })).toEqual(ownLook);
  // An old key can have colors and no font.
  const { font: _, ...colors } = ownLook;
  for (const look of [colors, { ...colors, font: 'Arial"/><script>' }])
    expect(parseOptions(look)).toEqual({ ...defaultOptions, ...colors, font: "Arial" });
  expect(fonts).toContain(defaultLook.font);
  expect(parseOptions({ ...ownLook, font: "0xProto Nerd Font" }).font).toBe("0xProto Nerd Font");
  const withObject = { ...ownLook, accent: { toString: 1, valueOf: 1 } };
  for (const settings of [undefined, {}, { theme: null }, { theme: unsafeLook }, { theme: withObject }])
    expect(parseTheme(settings as never)).toEqual(defaultLook);
});

test("only a small PNG is accepted as a logo", () => {
  const logo = createPng(96);
  for (const size of [96, 64]) expect(parseOptions({ logo: createPng(size) }).logo).toBe(createPng(size));
  for (const wrong of [
    "https://example.com/a.png",
    "data:image/svg+xml;base64,PHN2Zz4=",
    `${logo}"/><script>`,
    `${logo.slice(0, 56)}${"A".repeat(maxLogoLength)}`,
    "data:image/png;base64,AAAA",
    createPng(97),
    createPng(14000),
    createPng(96, 14000),
    7
  ])
    expect(parseOptions({ logo: wrong } as Settings)).toEqual(defaultOptions);
});

test("on Linux a key never shows its code, and on Wayland it only copies", () => {
  const { platform, env } = process;
  const { WAYLAND_DISPLAY } = env;
  const stored: Settings = { face: "code", reveal: true, enter: true, holdEnter: true };
  try {
    Object.defineProperty(process, "platform", { value: "linux" });
    delete env.WAYLAND_DISPLAY;
    expect(readKeySettings(stored)).toEqual({ ...defaultOptions, enter: true, holdEnter: true });
    env.WAYLAND_DISPLAY = "wayland-0";
    expect(readKeySettings(stored)).toEqual({ ...defaultOptions, copy: true });
  } finally {
    Object.defineProperty(process, "platform", { value: platform });
    if (WAYLAND_DISPLAY) env.WAYLAND_DISPLAY = WAYLAND_DISPLAY;
    else delete env.WAYLAND_DISPLAY;
  }
});
