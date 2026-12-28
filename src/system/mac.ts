import { spawn } from "node:child_process";
import { type CredentialOperation, type System, serviceName } from "./types";

// Everything a Mac runs, as JavaScript for Automation.

// The active app also counts as 0 while another user is on screen.
const base = `ObjC.import("AppKit");
ObjC.import("CoreGraphics");
function open() {
  const session = ObjC.castRefToObject($.CGSessionCopyCurrentDictionary());
  const flag = (name) => ObjC.unwrap(session.objectForKey(name));
  return !flag("CGSSessionScreenIsLocked") && !!flag("kCGSSessionOnConsoleKey");
}
function active() {
  const pid = open() ? $.NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier : 0;
  return pid === ${process.ppid} ? "own" : pid;
}`;

// A waiting script gets no input when the plugin ends. JSON.parse then stops it.
const baseWithInput = `${base}
function input() {
  const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  return JSON.parse(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding)));
}`;

// How long typing waits for the user to let go of Shift and similar keys.
const releaseLimitMs = 3000;
const typeCode = `${baseWithInput}
function run() {
  const [target, code, delay, start, expires, enter] = input();
  function check() {
    const pid = active();
    if (!pid || String(pid) !== target) throw Error("FOCUS_CHANGED");
    if (Date.now() >= expires) throw Error("CODE_EXPIRED");
  }
  // Shift, Control, Option or Command would turn a digit into a shortcut.
  const held = () => $.NSEvent.modifierFlags & 0x1E0000;
  function waitUntil(time) {
    const limit = Math.max(time, Date.now()) + ${releaseLimitMs};
    // AppKit only notices a change of the active app while its run loop runs.
    do {
      const interval = Math.max(0.01, Math.min(0.05, (time - Date.now()) / 1000));
      $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(interval));
      check();
      if (Date.now() >= limit) throw Error("KEY_HELD");
    } while (Date.now() < time || held());
  }
  const events = Application("System Events");
  // Starts System Events, and asks for permission, before the first check instead of after it.
  events.quitDelay();
  for (let i = 0; i < code.length; i++) {
    waitUntil(i === 0 ? start : Date.now() + delay);
    events.keystroke(code[i]);
  }
  if (enter) {
    waitUntil(Date.now() + delay);
    // Return.
    events.keyCode(36);
  }
}`;

// Keeps the code on this Mac, and out of clipboard managers that follow nspasteboard.org.
// Clears the code later, unless something else was copied since.
const copyCode = `${baseWithInput}
function run() {
  const [code, start, expires, clear] = input();
  while (Date.now() < start) $.NSThread.sleepForTimeInterval(Math.min(0.25, (start - Date.now()) / 1000));
  if (!active()) throw Error("FOCUS_CHANGED");
  if (Date.now() >= expires) throw Error("CODE_EXPIRED");
  const board = $.NSPasteboard.generalPasteboard;
  board.prepareForNewContentsWithOptions(1);
  for (const type of ["org.nspasteboard.ConcealedType", "org.nspasteboard.TransientType"]) board.setStringForType("", type);
  if (!board.setStringForType(code, "public.utf8-plain-text")) throw Error("Copy failed");
  const copied = board.changeCount;
  $.NSFileHandle.fileHandleWithStandardOutput.writeData($("COPIED").dataUsingEncoding($.NSUTF8StringEncoding));
  while (Date.now() < clear && board.changeCount === copied) $.NSThread.sleepForTimeInterval(0.25);
  if (board.changeCount === copied) board.clearContents;
}`;

const readClipboard = `ObjC.import("AppKit");
ObjC.unwrap($.NSPasteboard.generalPasteboard.stringForType("public.utf8-plain-text")) || ""`;

// Ends after an hour, because every answer uses up a little memory.
const lockHelper = `${base}
const input = $.NSFileHandle.fileHandleWithStandardInput, output = $.NSFileHandle.fileHandleWithStandardOutput;
for (let i = 0; i < 3600 && Number(input.availableData.length); i++)
  output.writeData($(open() ? "1\\n" : "0\\n").dataUsingEncoding($.NSUTF8StringEncoding));`;

export const mac: System = {
  vaultName: "Keychain",
  startScript: (script) => spawn("/usr/bin/osascript", ["-l", "JavaScript", "-e", script]),
  typeCode,
  copyCode,
  readClipboard,
  findActiveApp: `${base}\nactive()`,
  // Answers only once, because AppKit would repeat the first app it saw.
  activeAppHelper: `${base}\n$.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile; active();`,
  lockHelper
};

// Works with one setup key in Keychain. "-w" at the end makes the tool ask for the key instead of taking it as an
// argument, which other programs could read.
export function startKeychainTool(operation: CredentialOperation, account: string) {
  const item = ["-a", account, "-s", serviceName];
  const commands = {
    get: ["find-generic-password", ...item, "-w"],
    save: ["add-generic-password", "-U", ...item, "-w"],
    delete: ["delete-generic-password", ...item]
  };
  return spawn("/usr/bin/security", commands[operation]);
}
