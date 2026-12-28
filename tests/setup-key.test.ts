import { expect, test } from "bun:test";
import { containsSecret, normalizeSetupKey } from "../src/shared/setup-key";

test("only valid Base32 with a possible length is a setup key", () => {
  expect(normalizeSetupKey("ABC018DE")).toBe("");
  expect(normalizeSetupKey(" jbsw y3dp-ehpk3pxp= ")).toBe("JBSWY3DPEHPK3PXP");
  const validLengths = [1, 2, 3, 4, 5, 6, 7, 8, 512, 520].filter((length) => normalizeSetupKey("A".repeat(length)));
  expect(validLengths).toEqual([2, 4, 5, 7, 8, 512]);
});

test("a setup key or link is told apart from a name", () => {
  for (const text of [
    "JBSWY3DPEHPK3PXP",
    "jbsw y3dp ehpk 3pxp",
    "JBSW-Y3DP-EHPK-3PXP====",
    "ABCD EFGH IJKL MNOP",
    "abcdefghijklmnop",
    "ABCD EFGH IJKL MNOP QRST UVWX YZ",
    "abcde fghi2 jklmn opq",
    '"JBSWY3DPEHPK3PXP"',
    "Key:jbswy3dpehpk3pxpj",
    '"otpauth://totp/me?secret=JBSWY3DP"',
    "Link: otpauth-migration://offline?data=x",
    "GitHub jbsw y3dp ehpk 3pxp"
  ])
    expect(containsSecret(text), text).toBe(true);
  for (const text of [
    "",
    "GitHub",
    "Bank of America Personal",
    "Amazon web services 2",
    "john.smith.personal@example.com",
    "PayPal (work) 2",
    "Volkswagen-Versicherungsdienst",
    "Blue Bird Farm Shop",
    "amazon web services",
    "work github account",
    "amazon.web.services.2",
    "MICROSOFT AZURE PORTAL"
  ])
    expect(containsSecret(text), text).toBe(false);
});

test("a huge pasted text is checked at once", () => {
  const start = performance.now();
  for (const text of [`${"a".repeat(200000)}!`, `${"abc de fghij ".repeat(20000)}!`])
    expect(containsSecret(text)).toBe(false);
  expect(normalizeSetupKey(`${"=".repeat(200000)}x`)).toBe("");
  expect(performance.now() - start).toBeLessThan(500);
  for (const text of ["note abcdefghijklmnopqrstuvwxyz2", "abcd efgh ijkl mnop qrst 2xyz"])
    expect(containsSecret(text)).toBe(true);
});
