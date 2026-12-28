import { cleanName } from "./clean-name";
import { algorithms, type CodeParameters, type Digits, isValidPeriod } from "./code-parameters";
import { groupedKey, normalizeSetupKey } from "./setup-key";

// Only a counter-based account (HOTP) has a counter.
export type SetupLink = CodeParameters & { secret: string; label?: string; issuer?: string; counter?: number };

export const isSetupLink = (text: string) => /^otpauth(-migration)?:/i.test(text);

// Signs of several links or keys copied together. Read as one link, the second key could end up in the name.
const severalSecrets = [
  /[\t\n\v\f\r\u2028\u2029]/,
  /(?!^)otpauth(-migration)?:/i,
  /[\s,;|](?:[A-Z2-7]{16,}|(?=[a-z]*[2-7])[a-z2-7]{16,})/
];
const parameterNames = ["secret", "issuer", "algorithm", "period", "digits", "counter"];

// Reads an "otpauth://" link. Returns nothing if any part of it is wrong or unclear.
export function parseSetupLink(text: string): SetupLink | undefined {
  try {
    const url = new URL(text);
    const type = url.host.toLowerCase();
    if (url.protocol !== "otpauth:" || !["totp", "hotp"].includes(type)) return;
    if (url.username || url.password || url.hash) return;
    if (severalSecrets.some((pattern) => pattern.test(text))) return;

    const parameters = url.searchParams;
    if (parameterNames.some((name) => parameters.getAll(name).length > 1)) return;
    // Steam codes use letters, which this plugin can't make.
    if (parameters.has("encoder")) return;

    const secret = normalizeSetupKey(parameters.get("secret") ?? "");
    const algorithm = readAlgorithm(parameters.get("algorithm") ?? "SHA1");
    const digits = parameters.get("digits") ?? "6";
    const period = parameters.get("period") ?? "30";
    const counter = parameters.get("counter") ?? "0";
    if (!secret || !algorithm || !/^[678]$/.test(digits)) return;
    if (!/^\d+$/.test(period) || !isValidPeriod(Number(period))) return;
    if (type === "hotp" && !/^\d{1,15}$/.test(counter)) return;

    const name = readName(url.pathname.slice(1), parameters.get("issuer"));
    if (/^steam$/i.test(name.issuer ?? "") || groupedKey.test(name.label ?? "")) return;

    return {
      secret,
      ...name,
      digits: Number(digits) as Digits,
      period: Number(period),
      algorithm,
      ...(type === "hotp" && { counter: Number(counter) })
    };
  } catch {
    return;
  }
}

// Accepts "SHA-1" and "sha_1" as well.
function readAlgorithm(value: string) {
  const name = value.toUpperCase().replace(/^SHA[-_]/, "SHA");
  return algorithms.find((algorithm) => algorithm === name);
}

// A path is "issuer:account" or only "account".
function readName(encodedPath: string, issuerParameter: string | null) {
  // Some services leave a plain % in the name.
  const path = cleanName(decodeURIComponent(encodedPath.replace(/%(?![0-9a-f]{2})/gi, "%25")));
  const [prefix, ...rest] = path.split(":");
  const hasPrefix = rest.length > 0;
  const issuer = cleanName(issuerParameter) || (hasPrefix ? prefix.trim() : undefined);
  const account = hasPrefix ? rest.join(":").trim() : path;
  return { issuer, label: [issuer, account].filter(Boolean).join(" ") || undefined };
}
