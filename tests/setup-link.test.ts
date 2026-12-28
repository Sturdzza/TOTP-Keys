import { expect, test } from "bun:test";
import { parseSetupLink } from "../src/shared/setup-link";

const link = "otpauth://totp/Work?secret=JBSWY3DPEHPK3PXP";

test("a link gives the setup key, the name and the code options", () => {
  const text =
    "OTPAUTH://TOTP/Example:user@example.com?secret=jbswy3dpehpk3pxp&issuer=Example&algorithm=SHA256&digits=8&period=45";
  expect(parseSetupLink(text)).toEqual({
    secret: "JBSWY3DPEHPK3PXP",
    issuer: "Example",
    label: "Example user@example.com",
    digits: 8,
    period: 45,
    algorithm: "SHA256"
  });
  expect(parseSetupLink(`${link}&digits=7`)?.digits).toBe(7);
});

test("the algorithm can be written in several ways", () => {
  for (const [name, algorithm] of [
    ["SHA-1", "SHA1"],
    ["sha256", "SHA256"],
    ["SHA_512", "SHA512"]
  ])
    expect(parseSetupLink(`${link}&algorithm=${name}`)?.algorithm).toBe(algorithm as "SHA1");
});

test("a counter-based link keeps its counter, and a time-based one has none", () => {
  const counterLink = link.replace("totp", "hotp");
  expect(parseSetupLink(counterLink)?.counter).toBe(0);
  expect(parseSetupLink(`${counterLink}&counter=999999999999999`)?.counter).toBe(999999999999999);
  expect(parseSetupLink(`${link}&counter=42`)?.counter).toBeUndefined();
  for (const counter of ["", "-1", "1.5", "1e3", "1000000000000000", "1&counter=2"])
    expect(parseSetupLink(`${counterLink}&counter=${counter}`), counter).toBeUndefined();
  expect(parseSetupLink(link.replace("totp", "steam"))).toBeUndefined();
});

test("a link with unclear or unsupported options is refused", () => {
  for (const parameter of [
    "digits=9",
    "algorithm=md5",
    "algorithm=",
    "period=0",
    "period=86401",
    "period=1.5",
    "period=3e1",
    "period=-5",
    "secret=AA",
    "digits=8&digits=6",
    "encoder=steam",
    "issuer=Steam"
  ])
    expect(parseSetupLink(`${link}&${parameter}`), parameter).toBeUndefined();
  expect(parseSetupLink("otpauth://totp/Steam:me?secret=JBSWY3DPEHPK3PXP")).toBeUndefined();
});

test("odd characters in a name don't stop an account", () => {
  const labelOf = (name: string) => parseSetupLink(`otpauth://totp/${name}?secret=JBSWY3DPEHPK3PXP`)?.label;
  expect(labelOf("My%0AShop%00")).toBe("My Shop");
  expect(labelOf("%E2%80%AEShop")).toBe("Shop");
  expect(labelOf("%F0%9F%98%80%20Shop")).toBe("😀 Shop");
  // Some services leave a plain percent sign.
  expect(labelOf("100%25:me%")).toBe("100% me%");
});

test("links and keys that were copied together are refused, so no setup key can end up in a name", () => {
  const key = "GEZDGNBVGY3TQOJQ";
  for (const first of [
    "otpauth://totp/GitHub:me?secret=JBSWY3DPEHPK3PXP&issuer=GitHub",
    "otpauth://totp/me?issuer=GitHub&secret=JBSWY3DPEHPK3PXP",
    "otpauth://totp/me?secret=JBSWY3DPEHPK3PXP"
  ]) {
    expect(parseSetupLink(first)).toBeDefined();
    for (const gap of ["\n", "\r\n", "\r", "\t", " ", "  ", ",", ";", "\u00a0", "\u2028"])
      for (const second of [first, first.toUpperCase(), `otpauth://totp/me?secret=${key}`, key, key.toLowerCase()])
        expect(parseSetupLink(first + gap + second), JSON.stringify(gap + second)).toBeUndefined();
    expect(parseSetupLink(first + first)).toBeUndefined();
  }
  for (const gap of [" ", ",", "; "])
    expect(parseSetupLink(`otpauth://totp/me?secret=${key}&issuer=GitHub${gap}JBSW Y3DP EHPK 3PXP`)).toBeUndefined();
  expect(parseSetupLink(`${link}&issuer=A&issuer=B`)).toBeUndefined();
  // Some services leave plain spaces in their links.
  const spaced = "otpauth://totp/Acme Telecommunications:me?secret=JBSW Y3DP EHPK 3PXP&issuer=Acme Telecommunications";
  expect(parseSetupLink(spaced)?.issuer).toBe("Acme Telecommunications");
});
