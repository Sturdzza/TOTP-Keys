import { test as anyTest, expect } from "bun:test";
import { mac } from "../src/system/mac";
import { runProgram, swap } from "./helpers/scripts";

const test = anyTest.skipIf(process.platform !== "darwin");
const activeFunction = /function active\(\) \{[\s\S]*?\n\}/;
const runScript = (script: string, values?: unknown[]) =>
  runProgram(["/usr/bin/osascript", "-l", "JavaScript", "-e", script], values ? JSON.stringify(values) : "");
// Without input, JSON.parse stops the script.
const stoppedWithoutInput = expect.stringContaining("JSON");

test("a code is typed only into the app of the tap, while it is valid", async () => {
  const now = Date.now();
  // Prints the keys instead of pressing them. Constants at the top say what else happens meanwhile.
  const script = swap(
    mac.typeCode,
    [
      activeFunction,
      `let keys = 0;
      const press = (key) => {
        keys++;
        $.NSFileHandle.fileHandleWithStandardOutput.writeData($(key).dataUsingEncoding($.NSUTF8StringEncoding));
      };
      function active() { return keys >= 2 && SWITCHES_APP ? 77 : 42; }
      const begin = Date.now();`
    ],
    [
      'Application("System Events")',
      `{
        quitDelay: () => { if (IS_SLOW) active = () => 77; },
        keystroke: press,
        keyCode: (key) => press("<" + key + ">")
      }`
    ],
    ["$.NSEvent.modifierFlags & 0x1E0000", "keys === 1 && Date.now() < begin + HELD_MS"]
  );
  const withConstants = (body: string, { switchesApp = false, heldMs = 0, isSlow = false } = {}) =>
    `const SWITCHES_APP = ${switchesApp}, HELD_MS = ${heldMs}, IS_SLOW = ${isSlow};\n${body}`;
  const type = ({ app = "42", enter = true, expires = now + 60000 }, meanwhile = {}) =>
    runScript(withConstants(script, meanwhile), [app, "012789", 0, now, expires, enter]);
  const asksPermission = script.replace("quitDelay: () => {", 'quitDelay: () => { press("asked");');

  const [withoutInput, typed, withEnter, otherApp, switched, expired, letGo, held, slow] = await Promise.all([
    // The plugin ended while its script was waiting. Even asking for permission would be wrong then.
    runScript(withConstants(asksPermission)),
    type({ enter: false }),
    type({}),
    type({ app: "43" }),
    type({}, { switchesApp: true }),
    type({ expires: now - 1 }),
    type({}, { heldMs: 1000 }),
    type({}, { heldMs: 60000 }),
    // System Events can take a moment to start, and the user can switch apps meanwhile.
    type({ enter: false }, { isSlow: true })
  ]);
  expect(withoutInput).toEqual({ out: "", err: stoppedWithoutInput });
  expect(typed).toEqual({ out: "012789", err: "" });
  expect(withEnter).toEqual({ out: "012789<36>", err: "" });
  expect(otherApp).toEqual({ out: "", err: "FOCUS_CHANGED" });
  expect(switched).toEqual({ out: "01", err: "FOCUS_CHANGED" });
  expect(expired).toEqual({ out: "", err: "CODE_EXPIRED" });
  expect(letGo).toEqual(withEnter);
  expect(held).toEqual({ out: "0", err: "KEY_HELD" });
  expect(slow).toEqual({ out: "", err: "FOCUS_CHANGED" });
});

test("a copy is marked as private, and only the plugin's own code is cleared", async () => {
  const now = Date.now();
  const valid = ["012345", now, now + 60000, now + 600];
  const textType = "public.utf8-plain-text";
  const copy = async (values?: unknown[], { app = 42, meanwhile = "" } = {}) => {
    // Every copy gets a clipboard of its own, never the real one.
    const board = `$.NSPasteboard.pasteboardWithName("totp-keys-${crypto.randomUUID()}")`;
    const script = swap(
      mac.copyCode,
      [activeFunction, `function active() { return ${app}; }`],
      ["$.NSPasteboard.generalPasteboard", board],
      [
        "const copied = board.changeCount;",
        `const copied = board.changeCount;
        const types = ObjC.deepUnwrap(board.types).filter((type) => type.includes(".")).sort();
        const shown = types + "=" + ObjC.unwrap(board.stringForType("${textType}")) + "|";
        $.NSFileHandle.fileHandleWithStandardOutput.writeData($(shown).dataUsingEncoding($.NSUTF8StringEncoding));
        ${meanwhile}`
      ]
    );
    const result = await runScript(script, values);
    const left = await runScript(`ObjC.import("AppKit");
      const board = ${board};
      const text = ObjC.unwrap(board.stringForType("${textType}"));
      board.releaseGlobally;
      text || ""`);
    return { ...result, left: left.out.trim() };
  };
  const copyOther = `board.clearContents; board.setStringForType("other", "${textType}");`;
  const [copied, otherCopy, expired, locked, withoutInput] = await Promise.all([
    copy(valid),
    copy(valid, { meanwhile: copyOther }),
    copy(valid.with(2, 1)),
    copy(valid, { app: 0 }),
    copy()
  ]);
  const shown = `org.nspasteboard.ConcealedType,org.nspasteboard.TransientType,${textType}=012345|COPIED`;
  expect(copied).toEqual({ out: shown, err: "", left: "" });
  expect(otherCopy).toEqual({ out: shown, err: "", left: "other" });
  expect(expired).toEqual({ out: "", err: "CODE_EXPIRED", left: "" });
  expect(locked).toEqual({ out: "", err: "FOCUS_CHANGED", left: "" });
  expect(withoutInput).toEqual({ out: "", err: stoppedWithoutInput, left: "" });
});

test("copied text is read unchanged, and nothing when there is none", async () => {
  const read = (fill: string) =>
    runScript(
      swap(
        mac.readClipboard,
        [
          'ObjC.import("AppKit");',
          `ObjC.import("AppKit");
          const board = $.NSPasteboard.pasteboardWithName("totp-keys-${crypto.randomUUID()}");
          board.clearContents;
          ${fill}`
        ],
        ["ObjC.unwrap($.NSPasteboard.generalPasteboard", "const text = ObjC.unwrap(board"],
        ['|| ""', '|| ""; board.releaseGlobally; text']
      )
    );
  const [text, nothing] = await Promise.all([
    read('if (!board.setStringForType("otpauth://totp/Café 日本", "public.utf8-plain-text")) throw Error("Not set");'),
    read("")
  ]);
  expect(text).toEqual({ out: "otpauth://totp/Café 日本\n", err: "" });
  expect(nothing).toEqual({ out: "\n", err: "" });
});
