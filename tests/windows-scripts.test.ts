import { test as anyTest, expect } from "bun:test";
import type { CredentialOperation } from "../src/system/types";
import { credentialScript, windows } from "../src/system/windows";
import { runProgram, type Swap, swap } from "./helpers/scripts";

// Windows uses its own PowerShell. Elsewhere PowerShell 7 runs the same scripts, if it is installed.
const shell = Bun.which("powershell") ?? Bun.which("pwsh");
const test = anyTest.skipIf(!shell);
const timeoutMs = 60000;

// Plays the functions of user32.dll. Environment variables say what they answer, and every pressed key is printed.
const fakeNative = `Add-Type -TypeDefinition 'using System; namespace Totp { public static class Native {
  static int keys = 0; static uint copies = 5; static DateTime start = DateTime.UtcNow;
  static long Number(string name, long fallback) { var v = Environment.GetEnvironmentVariable(name); return v == null ? fallback : long.Parse(v); }
  public static IntPtr GetForegroundWindow() { return new IntPtr(keys >= Number("SWITCH_AFTER", 99) ? 77 : Number("WINDOW", 42)); }
  public static uint GetWindowThreadProcessId(IntPtr window, out uint owner) { owner = (uint)Number("OWNER", 0); return 1; }
  public static uint GetClipboardSequenceNumber() { return Number("OTHER_COPY", 0) == 1 ? ++copies : copies; }
  public static short GetAsyncKeyState(int key) {
    var isHeld = key == Number("HELD_KEY", 0) && keys == 1 && (DateTime.UtcNow - start).TotalSeconds < Number("HELD_SECONDS", 60);
    return (short)(isHeld ? -32768 : 0);
  }
  public static uint MapVirtualKey(uint key, uint type) { return key - 1; }
  public static void keybd_event(byte key, byte scan, uint flags, UIntPtr extra) { if (flags == 2) keys++; Console.Out.Write(key + ":" + scan + ":" + flags + " "); }
} }'`;

// Plays the session functions. STATE holds the level, the connection state and the lock state, or "refused".
const fakeSession = `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; namespace Totp { public static class Session {
  public static int GetSystemMetrics(int index) { if (index != 0x1000) throw new Exception(); return Environment.GetEnvironmentVariable("REMOTE") == "1" ? 1 : 0; }
  public static bool WTSQuerySessionInformationW(IntPtr server, int id, int info, out IntPtr buffer, out int bytes) {
    buffer = IntPtr.Zero; bytes = 0;
    if (server != IntPtr.Zero || id != -1 || info != 25) throw new Exception();
    var state = Environment.GetEnvironmentVariable("STATE");
    if (state == "refused") return false;
    var values = state.Split((char)44);
    buffer = Marshal.AllocHGlobal(32); bytes = 32;
    for (var i = 0; i < 3; i++) Marshal.WriteInt32(buffer, i == 0 ? 0 : 8 + 4 * i, int.Parse(values[i]));
    return true;
  }
  public static void WTSFreeMemory(IntPtr buffer) { Marshal.FreeHGlobal(buffer); }
} }'`;

// Plays the clipboard, and prints what would be on it.
const fakeForms = `Add-Type -TypeDefinition 'using System; namespace System.Windows.Forms {
  public class DataObject {
    public string All = "";
    public void SetText(string text) { All += "text=" + text; }
    public void SetData(string name, bool convert, object data) { All += " " + name + "=" + BitConverter.ToString(((System.IO.MemoryStream)data).ToArray()); }
  }
  public static class Clipboard {
    public static void SetDataObject(object data, bool keep, int tries, int pause) { Console.Out.Write(((DataObject)data).All + "|"); }
    public static void Clear() { Console.Out.Write("|CLEARED"); }
  }
}'`;

// The lock screen is a process in the same session. PowerShell plays it here.
const lockedComputer: Swap = [
  "GetProcessesByName('LogonUI')",
  "GetProcessesByName([Diagnostics.Process]::GetCurrentProcess().ProcessName)"
];

const runPowerShell = (script: string, input = "", env = {}) =>
  runProgram([shell ?? "", "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], input, {
    // Without this, PowerShell 7 needs a language library that a small Linux system lacks.
    DOTNET_SYSTEM_GLOBALIZATION_INVARIANT: "1",
    ...env
  });

const runScript = (script: string, lines: unknown[], env = {}, ...swaps: Swap[]) =>
  runPowerShell(
    swap(script, [/Add-Type -Name Native[\s\S]*?GetAsyncKeyState\(int key\);'/, fakeNative], ...swaps),
    lines.join("\n"),
    env
  );

// What the stand-in prints for each key that goes down and up.
const pressed = (...keys: number[]) => keys.map((key) => `${key}:${key - 1}:0 ${key}:${key - 1}:2 `).join("");

test(
  "a code is typed only into the app of the tap, while it is valid",
  async () => {
    const now = Date.now();
    type Request = { app?: unknown; code?: string; enter?: boolean; expires?: number };
    const type = (
      { app = 42, code = "012789", enter = true, expires = now + 60000 }: Request,
      env = {},
      ...swaps: Swap[]
    ) => runScript(windows.typeCode, [app, code, 0, now, expires, enter], env, ...swaps);
    const [withoutInput, typed, withEnter, highNumber, otherApp, switched, expired, locked, letGo, held] =
      await Promise.all([
        // The plugin ended while its script was waiting.
        runScript(windows.typeCode, []),
        type({ enter: false }),
        type({}),
        // Windows can number a window above 2^31, which PowerShell reads as negative.
        type({ app: 4294967254, code: "1", enter: false }, { WINDOW: "-42" }),
        type({ app: 43 }),
        type({}, { SWITCH_AFTER: "2" }),
        type({ expires: now - 1 }),
        type({}, {}, lockedComputer),
        // Someone presses Ctrl after the first digit, and lets go or not.
        type({}, { HELD_KEY: "17", HELD_SECONDS: "2" }),
        type({}, { HELD_KEY: "17" })
      ]);
    const digits = pressed(96, 97, 98, 103, 104, 105);
    expect(withoutInput.out).toBe("");
    expect(typed).toEqual({ out: digits, err: "" });
    expect(withEnter).toEqual({ out: digits + pressed(13), err: "" });
    expect(highNumber).toEqual({ out: pressed(97), err: "" });
    expect(otherApp).toEqual({ out: "", err: "FOCUS_CHANGED" });
    expect(switched).toEqual({ out: pressed(96, 97), err: "FOCUS_CHANGED" });
    expect(expired).toEqual({ out: "", err: "CODE_EXPIRED" });
    expect(locked).toEqual({ out: "", err: "FOCUS_CHANGED" });
    expect(letGo).toEqual(withEnter);
    expect(held).toEqual({ out: pressed(96), err: "KEY_HELD" });
  },
  timeoutMs
);

test(
  "a copy stays out of the clipboard history, and only the plugin's own code is cleared",
  async () => {
    const now = Date.now();
    const formsSwap: Swap = ["Add-Type -AssemblyName System.Windows.Forms", fakeForms];
    const copy = (expires: number, env = {}, ...swaps: Swap[]) =>
      runScript(windows.copyCode, ["012345", now, expires, now + 500], env, formsSwap, ...swaps);
    const [withoutInput, copied, otherCopy, expired, locked] = await Promise.all([
      runScript(windows.copyCode, [], {}, formsSwap),
      copy(now + 60000),
      copy(now + 60000, { OTHER_COPY: "1" }),
      copy(now - 1),
      copy(now + 60000, {}, lockedComputer)
    ]);
    const formats = [
      "ExcludeClipboardContentFromMonitorProcessing",
      "CanIncludeInClipboardHistory",
      "CanUploadToCloudClipboard"
    ];
    const clipboard = `text=012345 ${formats.map((format) => `${format}=00-00-00-00`).join(" ")}|COPIED`;
    expect(withoutInput).toEqual(expired);
    expect(copied).toEqual({ out: `${clipboard}|CLEARED`, err: "" });
    expect(otherCopy).toEqual({ out: clipboard, err: "" });
    expect(expired).toEqual({ out: "", err: "CODE_EXPIRED" });
    expect(locked).toEqual({ out: "", err: "FOCUS_CHANGED" });
  },
  timeoutMs
);

test(
  "copied text is read unchanged, and nothing when there is none",
  async () => {
    const read = (content: string) => runPowerShell(swap(windows.readClipboard, ["Get-Clipboard -Raw", content]));
    const [text, nothing] = await Promise.all([read("'otpauth://totp/Café 日本'"), read("$null")]);
    expect(text).toEqual({ out: "otpauth://totp/Café 日本", err: "" });
    expect(nothing).toEqual({ out: "", err: "" });
  },
  timeoutMs
);

test(
  "the helpers answer every line, and know Stream Deck, a lock and a remote desktop",
  async () => {
    const twoQuestions = ["", "", ""];
    const askApp = (env = {}, ...swaps: Swap[]) => runScript(windows.activeAppHelper, twoQuestions, env, ...swaps);
    const askLock = async (STATE: string, REMOTE = "0") => {
      const session: Swap = [/Add-Type -Name Session[\s\S]*?GetSystemMetrics\(int index\);'/, fakeSession];
      return (await runScript(windows.lockHelper, twoQuestions, { STATE, REMOTE }, session)).out;
    };
    const [app, own, locked, unlockedAnswers, lockedAnswers] = await Promise.all([
      askApp(),
      askApp({ OWNER: String(process.ppid) }),
      askApp({}, lockedComputer),
      Promise.all([askLock("1,0,1"), askLock("refused")]),
      Promise.all([askLock("1,0,0"), askLock("1,4,1"), askLock("1,0,-1"), askLock("2,0,1"), askLock("1,0,1", "1")])
    ]);
    expect(app).toEqual({ out: "42\n42\n", err: "HELPER_READY" });
    expect(own).toEqual({ out: "own\nown\n", err: "HELPER_READY" });
    expect(locked).toEqual({ out: "0\n0\n", err: "HELPER_READY" });
    expect([...unlockedAnswers, ...lockedAnswers]).toEqual([...Array(2).fill("1\n1\n"), ...Array(5).fill("0\n0\n")]);
  },
  timeoutMs
);

test(
  "a setup key is kept for good and on this computer only, and comes back unchanged",
  async () => {
    const replaceCall = (name: string, code: string): Swap => [
      new RegExp(`\\[DllImport[^;]*${name}\\(([^)]*)\\);`),
      code
    ];
    const fakeStore = (error: string): Swap[] => [
      replaceCall(
        "CredRead",
        `public static bool CredRead(string target, int type, int flags, out IntPtr p) {
          var c = new CREDENTIAL(); c.CredentialBlob = Marshal.StringToCoTaskMemUni("JBSWY3DP"); c.CredentialBlobSize = 16;
          p = Marshal.AllocCoTaskMem(Marshal.SizeOf(c)); Marshal.StructureToPtr(c, p, false); return target == "mail"; }`
      ),
      replaceCall(
        "CredWrite",
        `public static bool CredWrite(ref CREDENTIAL c, int flags) {
          var text = Marshal.PtrToStringUni(c.CredentialBlob, c.CredentialBlobSize / 2);
          Console.Write(c.TargetName + "," + c.UserName + "," + c.Type + "," + c.Persist + "," + text); return true; }`
      ),
      replaceCall("CredDelete", "public static bool CredDelete(string target, int type, int flags) { return false; }"),
      [/\[Runtime.InteropServices.Marshal\]::GetLastWin32Error\(\)/g, error]
    ];
    const run = (operation: CredentialOperation, lines: string[], error = "0") =>
      runPowerShell(swap(credentialScript(operation), ...fakeStore(error)), lines.join("\n"));
    const [saved, read, notFound, alreadyDeleted, denied] = await Promise.all([
      run("save", ["mail", "JBSWY3DP"]),
      run("get", ["mail"]),
      run("get", ["other"], "1168"),
      run("delete", ["mail"], "1168"),
      run("delete", ["mail"], "5")
    ]);
    // The 2 survives signing out and never roams.
    expect(saved).toEqual({ out: "mail,com.sturdza.totp,1,2,JBSWY3DP\n", err: "" });
    expect(read).toEqual({ out: "JBSWY3DP\n", err: "" });
    expect(notFound).toEqual({ out: "", err: "CREDENTIAL_NOT_FOUND" });
    expect(alreadyDeleted).toEqual(notFound);
    expect(denied.err).toContain("Credential Manager failed: 5");
  },
  timeoutMs
);
