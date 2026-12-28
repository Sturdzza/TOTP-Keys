import { afterAll, test as anyTest, expect } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { credentialScript, linux } from "../src/system/linux";
import type { CredentialOperation } from "../src/system/types";
import { runProgram } from "./helpers/scripts";
import { until } from "./helpers/until";

const test = anyTest.skipIf(process.platform === "win32");

// Small programs that play those of a Linux desktop. Each run keeps its keys, clipboard and keyring in its own file.
const programs = mkdtempSync(join(tmpdir(), "totp-keys-"));
afterAll(() => rmSync(programs, { recursive: true }));
const fakeClipboard = `[ "$BROKEN" ] && exit 1
case "$*" in
  *help*) echo "--sensitive"; exit;;
  *-o|--no-newline) cat "$FILE"; exit;;
esac
trap 'printf "|CLEARED" >> "$FILE"; exit' TERM
printf "%s|%s" "$*" "$(cat)" >> "$FILE"
while :; do sleep 0.05; done`;
const fakePrograms = {
  loginctl: `echo "\${LOCKED:-no}"`,
  xdotool: `if [ "$1" = - ]; then cat >> "$FILE"
elif [ "$2" ]; then echo "\${WINDOW_NAME:-Editor}"
elif [ "$(cat "$FILE" 2>/dev/null | wc -l)" -ge "\${SWITCH_AFTER:-99}" ]; then echo 77
else echo 42; fi`,
  "secret-tool": `[ "$1" = search ] && { cat "$FILE" 2>/dev/null; exit; }
[ "$BROKEN" ] && exit 1
case $1 in
  store) echo "$*" > "$FILE.args"; cat > "$FILE";;
  lookup) cat "$FILE";;
  clear) rm "$FILE";;
esac 2>/dev/null`,
  xclip: fakeClipboard,
  "wl-copy": fakeClipboard,
  "wl-paste": fakeClipboard
};
for (const [name, script] of Object.entries(fakePrograms)) {
  writeFileSync(join(programs, name), `#!/bin/sh\n${script}\n`);
  chmodSync(join(programs, name), 0o755);
}

// Runs a script as the plugin does, but it finds the stand-ins first. With MISSING, it finds no program at all.
async function runScript(script: string, lines: unknown[], env: Record<string, string> = {}) {
  const file = env.FILE ?? join(programs, crypto.randomUUID());
  const path = env.MISSING ? "/bin" : `${programs}:/usr/bin:/bin`;
  const input = lines.map((line) => `${line}\n`).join("");
  const result = await runProgram(["/bin/sh", "-c", `PATH=${path}\n${script}`], input, { ...env, FILE: file });
  return { ...result, readFile: () => (existsSync(file) ? readFileSync(file, "utf8") : "") };
}

test("a code is typed only into the window of the tap, while it is valid", async () => {
  const now = Date.now();
  const { typeCode } = linux(false);
  const type = async ({ app = 42, enter = false, expires = now + 60000 }, env = {}) => {
    const { out, err, readFile } = await runScript(typeCode, [app, "012789", 0, now, expires, enter], env);
    return { out, err, keys: readFile() };
  };
  const [withoutInput, typed, withEnter, otherApp, own, switched, expired, locked, notInstalled] = await Promise.all([
    // The plugin ended while its script was waiting.
    runScript(typeCode, []),
    type({}),
    type({ enter: true }),
    type({ app: 43, enter: true }),
    type({}, { WINDOW_NAME: "OpenDeck" }),
    type({ enter: true }, { SWITCH_AFTER: "2" }),
    type({ expires: now - 1 }),
    type({}, { LOCKED: "yes" }),
    type({}, { MISSING: "1" })
  ]);
  const pressed = (...keys: string[]) => keys.map((key) => `key --clearmodifiers ${key}\n`).join("");
  const digits = pressed(..."012789");
  expect(withoutInput.readFile()).toBe("");
  expect(typed).toEqual({ out: "", err: "", keys: digits });
  expect(withEnter).toEqual({ out: "", err: "", keys: digits + pressed("Return") });
  expect(otherApp).toEqual({ out: "", err: "FOCUS_CHANGED", keys: "" });
  expect(own).toEqual(otherApp);
  expect(switched).toEqual({ out: "", err: "FOCUS_CHANGED", keys: pressed("0", "1") });
  expect(expired).toEqual({ out: "", err: "CODE_EXPIRED", keys: "" });
  expect(locked).toEqual(otherApp);
  expect(notInstalled).toEqual({ out: "", err: "NOT_INSTALLED", keys: "" });
});

for (const isWayland of [false, true])
  test(`a code is copied and cleared, and copied text is read ${isWayland ? "on Wayland" : "on X11"}`, async () => {
    const now = Date.now();
    const { copyCode, readClipboard } = linux(isWayland);
    const copy = (env = {}, expires = now + 60000) => runScript(copyCode, ["012345", now, expires, now + 1000], env);
    const [withoutInput, copied, expired, locked, broken, notInstalled, text, nothing] = await Promise.all([
      runScript(copyCode, []),
      copy(),
      copy({}, now - 1),
      copy({ LOCKED: "yes" }),
      copy({ BROKEN: "1" }),
      copy({ MISSING: "1" }),
      runScript(`printf "otpauth://totp/Café 日本" > "$FILE"\n${readClipboard}`, []),
      runScript(readClipboard, [], { BROKEN: "1" })
    ]);
    expect(withoutInput.readFile()).toBe("");
    expect(copied).toMatchObject({ out: "COPIED", err: "" });
    // The code arrives through a pipe, never as an argument that other programs can read.
    const copyArguments = isWayland ? "--foreground --sensitive" : "-quiet -selection clipboard";
    await until(() => copied.readFile() === `${copyArguments}|012345|CLEARED`);
    expect([expired, locked, notInstalled].map(({ out, err, readFile }) => [out, err, readFile()])).toEqual([
      ["", "CODE_EXPIRED", ""],
      ["", "FOCUS_CHANGED", ""],
      ["", "NOT_INSTALLED", ""]
    ]);
    expect(broken.out).toBe("");
    expect(text).toMatchObject({ out: "otpauth://totp/Café 日本", err: "" });
    expect(nothing).toMatchObject({ out: "", err: "" });
  });

test("the helper names the active window, but never on a locked computer or for OpenDeck itself", async () => {
  const ask = async (isWayland: boolean, env = {}) =>
    (await runScript(linux(isWayland).activeAppHelper, ["", ""], env)).out;
  const answers = await Promise.all([
    ask(false),
    ask(false, { WINDOW_NAME: "OpenDeck" }),
    ask(false, { LOCKED: "yes" }),
    ask(true),
    ask(true, { LOCKED: "yes" })
  ]);
  expect(answers).toEqual(["42\n42\n", "own\nown\n", "0\n0\n", "1\n1\n", "0\n0\n"]);
});

test("a setup key stays in the keyring, and a locked keyring never looks empty", async () => {
  const keyring = join(programs, "keyring");
  const run = (operation: CredentialOperation, env = {}) =>
    runScript(credentialScript(operation), ["mail", "JBSWY3DP"], { FILE: keyring, ...env });
  expect(await run("get")).toMatchObject({ out: "", err: "CREDENTIAL_NOT_FOUND" });
  expect(await run("save")).toMatchObject({ out: "\n", err: "" });
  expect(readFileSync(`${keyring}.args`, "utf8")).not.toContain("JBSWY3DP");
  expect(await run("get")).toMatchObject({ out: "JBSWY3DP\n", err: "" });
  for (const operation of ["get", "save", "delete"] as const)
    expect(await run(operation, { BROKEN: "1" })).toMatchObject({ out: "", err: "" });
  expect(await run("delete")).toMatchObject({ out: "\n", err: "" });
  expect(await run("delete")).toMatchObject({ out: "", err: "CREDENTIAL_NOT_FOUND" });
});
