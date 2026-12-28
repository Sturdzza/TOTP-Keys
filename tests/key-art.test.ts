import { expect, test } from "bun:test";
import { defaultLook, keyArt } from "../src/shared/key-art";
import { defaultOptions } from "../src/shared/settings";
import { createPng } from "./helpers/png";

const countingFaces = ["ring", "bar", "minimal"] as const;
const key = { ...defaultLook, ...defaultOptions, period: 30 };

test("a name is drawn as text, and every face warns before the code expires", () => {
  for (const face of countingFaces) {
    const named = { ...key, face, label: "A&B<x>" };
    const image = keyArt({ ...named, seconds: 4 });
    expect(image).toContain("A&amp;B&lt;x&gt;");
    expect(image).toContain(defaultLook.warning);
    expect(keyArt({ ...named, seconds: 10 })).not.toContain(defaultLook.warning);
  }
});

test("a counter-based key has no countdown", () => {
  const image = keyArt({ ...key, hotp: true, label: "Work", seconds: 4 });
  expect(image).toBe(keyArt({ ...key, hotp: true, label: "Work", seconds: 30 }));
  expect(image).toContain(">Work<");
});

test("a key's own look replaces every default color and font", () => {
  const look = {
    background: "#010101",
    foreground: "#020202",
    accent: "#030303",
    warning: "#040404",
    font: "Georgia"
  };
  for (const face of countingFaces)
    for (const state of [{}, { status: "Typed" }, { code: "123456" }])
      for (const seconds of [4, 10]) {
        const image = keyArt({ ...key, ...look, face, label: "A", seconds, ...state });
        for (const color of image.match(/#[0-9a-f]{6}/g) ?? []) expect(Object.values(look)).toContain(color);
        expect(image).toContain(seconds === 4 ? look.warning : look.accent);
        expect(new Set(image.match(/font-family="[^"]*"/g))).toEqual(new Set(['font-family="Georgia"']));
      }
});

test("a logo replaces the name or the padlock", () => {
  const logo = createPng(96);
  const mail = { ...key, label: "Mail", logo, seconds: 20 };
  for (const face of ["ring", "bar"] as const) expect(keyArt({ ...mail, face })).not.toContain("Mail");
  const minimal = keyArt({ ...mail, face: "minimal" });
  expect(minimal).toContain("Mail");
  expect(minimal).not.toContain("<path");
  for (const face of countingFaces) expect(keyArt({ ...mail, face })).toContain(logo);
  expect(keyArt({ ...mail, face: "minimal", label: "" })).not.toContain("TOTP");
  expect(keyArt({ ...mail, face: "minimal", label: "", logo: undefined })).toContain("TOTP");
});

test("a locked key shows whose it is, and neither a code nor a color that changes with the time", () => {
  const logo = createPng(96);
  const locked = keyArt({ ...key, logo, locked: true, face: "code", code: "123456", seconds: 3 });
  for (const part of [logo, ">Locked<", defaultLook.accent]) expect(locked).toContain(part);
  expect(locked).not.toContain("456");
});

test("wide capitals stay inside the key", () => {
  // Measured widths in bold Georgia, the widest font for these names, per 1 px of font size.
  for (const [label, width] of [
    ["HEROKU", 4.9],
    ["GODADDY", 5.62]
  ] as const)
    for (const face of countingFaces) {
      const image = keyArt({ ...key, font: "Georgia", face, label, seconds: 20 });
      const fontSize = Number(image.match(new RegExp(`font-size="(\\d+)"[^>]*>${label}<`))?.[1]);
      expect(fontSize * width).toBeLessThan(144);
    }
});

test("the Code face shows the code with its name and countdown, and a padlock without a code", () => {
  const mail = { ...key, face: "code" as const, label: "Mail" };
  for (const [code, lines] of [
    ["123456", ["123", "456"]],
    ["1234567", ["123", "4567"]],
    ["12345678", ["1234", "5678"]]
  ] as const) {
    const image = keyArt({ ...mail, code, seconds: 20 });
    for (const text of ["Mail", ...lines]) expect(image).toContain(`>${text}<`);
    expect(image).not.toBe(keyArt({ ...mail, code, seconds: 19 }));
  }
  const cover = keyArt({ ...mail, seconds: 20 });
  expect(cover).toBe(keyArt({ ...mail, seconds: 3 }));
  expect(cover).toBe(keyArt({ ...mail, face: "minimal", seconds: 20 }));
});
