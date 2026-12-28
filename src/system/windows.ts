import { spawn } from "node:child_process";
import { join } from "node:path";
import { type CredentialOperation, type System, serviceName } from "./types";

// Everything Windows runs, as scripts for its built-in PowerShell 5.1.

// Older developer tools set LIB. If it names a folder that is gone, PowerShell can't compile the types below.
delete process.env.LIB;

// Windows functions for the active app, the keyboard and the clipboard.
const base = `
$ErrorActionPreference = 'Stop'
Add-Type -Name Native -Namespace Totp -MemberDefinition '
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr window, out uint owner);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern uint MapVirtualKey(uint key, uint type);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, System.UIntPtr extra);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key);'
$session = [Diagnostics.Process]::GetCurrentProcess().SessionId
function ActiveWindow {
  foreach ($logon in [Diagnostics.Process]::GetProcessesByName('LogonUI')) { if ($logon.SessionId -eq $session) { return '0' } }
  $window = [Totp.Native]::GetForegroundWindow()
  $owner = [uint32]0
  $null = [Totp.Native]::GetWindowThreadProcessId($window, [ref]$owner)
  if ($owner -eq ${process.ppid}) { return 'own' }
  # Window numbers have 32 bits. Without the mask, a high one would arrive as a negative number.
  ($window.ToInt64() -band 4294967295).ToString()
}
function NowMs { [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
`;

// How long typing waits for the user to let go of Shift and similar keys.
const releaseLimitMs = 3000;
const typeCode = `${base}
# Shift, Ctrl, Alt and the two Windows keys would turn a digit into a shortcut.
function KeyHeld { foreach ($key in 16, 17, 18, 91, 92) { if ([Totp.Native]::GetAsyncKeyState($key) -lt 0) { return $true } } }
function WaitForTarget([long] $until) {
  $limit = [Math]::Max($until, (NowMs)) + ${releaseLimitMs}
  while ($true) {
    $active = ActiveWindow
    if ($active -eq '0' -or $active -ne $target) { throw 'FOCUS_CHANGED' }
    $now = NowMs
    if ($now -ge $expires) { throw 'CODE_EXPIRED' }
    if ($now -ge $until -and -not (KeyHeld)) { return }
    if ($now -ge $limit) { throw 'KEY_HELD' }
    Start-Sleep -Milliseconds ([Math]::Max(10, [Math]::Min(50, $until - $now)))
  }
}
# The first call of everything is slow, so it happens before the input arrives. It presses no key.
$target = ActiveWindow
$expires = [long]::MaxValue
try { WaitForTarget 0 } catch { }
$null = [Totp.Native]::MapVirtualKey(48, 0)
$target, $code, $delay, $start, $expires, $enter = [Console]::In.ReadToEnd().Split([char]10)
$next = [long]$start
# Keypad keys give the same digits on every keyboard layout. 13 is Enter.
$keys = @(foreach ($digit in $code.ToCharArray()) { 48 + [int]$digit })
if ($enter -eq 'true') { $keys += 13 }
foreach ($key in $keys) {
  WaitForTarget $next
  $scan = [Totp.Native]::MapVirtualKey($key, 0)
  [Totp.Native]::keybd_event($key, $scan, 0, [UIntPtr]::Zero)
  [Totp.Native]::keybd_event($key, $scan, 2, [UIntPtr]::Zero)
  $next = (NowMs) + [long]$delay
}
`;

// The three formats keep the code out of clipboard history, cloud sync and clipboard monitors.
// Clears the code later, unless something else was copied since.
const copyCode = `${base}
Add-Type -AssemblyName System.Windows.Forms
$null = ActiveWindow
$code, $start, $expires, $clear = [Console]::In.ReadToEnd().Split([char]10)
while ((NowMs) -lt [long]$start) { Start-Sleep -Milliseconds 20 }
if ((ActiveWindow) -eq '0') { throw 'FOCUS_CHANGED' }
if ((NowMs) -ge [long]$expires) { throw 'CODE_EXPIRED' }
$data = [System.Windows.Forms.DataObject]::new()
$data.SetText($code)
foreach ($format in 'ExcludeClipboardContentFromMonitorProcessing', 'CanIncludeInClipboardHistory', 'CanUploadToCloudClipboard') {
  $data.SetData($format, $false, [IO.MemoryStream]::new([byte[]](0, 0, 0, 0)))
}
[System.Windows.Forms.Clipboard]::SetDataObject($data, $true, 10, 100)
$copied = [Totp.Native]::GetClipboardSequenceNumber()
[Console]::Out.Write('COPIED')
while ((NowMs) -lt [long]$clear -and [Totp.Native]::GetClipboardSequenceNumber() -eq $copied) { Start-Sleep -Milliseconds 250 }
if ([Totp.Native]::GetClipboardSequenceNumber() -eq $copied) { [System.Windows.Forms.Clipboard]::Clear() }
`;

// Writes through Console, because PowerShell can log what a script returns.
const readClipboard = `[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::Write([string](Get-Clipboard -Raw))`;

// 25 asks for WTSINFOEX: level 1, the connection state (0 is active) and the lock state (1 is unlocked).
// Without Remote Desktop Services, Windows refuses, and the active window decides.
const lockHelper = `${base}
Add-Type -Name Session -Namespace Totp -MemberDefinition '
[System.Runtime.InteropServices.DllImport("wtsapi32.dll")] public static extern bool WTSQuerySessionInformationW(System.IntPtr server, int session, int info, out System.IntPtr buffer, out int bytes);
[System.Runtime.InteropServices.DllImport("wtsapi32.dll")] public static extern void WTSFreeMemory(System.IntPtr buffer);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);'
while ($null -ne [Console]::In.ReadLine()) {
  $buffer = [IntPtr]::Zero
  $bytes = 0
  if ([Totp.Session]::WTSQuerySessionInformationW([IntPtr]::Zero, -1, 25, [ref]$buffer, [ref]$bytes)) {
    $level, $state, $lock = foreach ($at in 0, 12, 16) { [Runtime.InteropServices.Marshal]::ReadInt32($buffer, $at) }
    [Totp.Session]::WTSFreeMemory($buffer)
    $open = $level -eq 1 -and $state -eq 0 -and $lock -eq 1
  } else { $open = (ActiveWindow) -ne '0' }
  # 0x1000 is SM_REMOTESESSION. Nobody may be at the desk during a Remote Desktop session.
  [Console]::WriteLine([int]($open -and [Totp.Session]::GetSystemMetrics(0x1000) -eq 0))
}
`;

// The first lookup is slow, so it happens before the helper says that it is ready.
const activeAppHelper = `${base}
$null = ActiveWindow
[Console]::Error.Write('HELPER_READY')
while ($null -ne [Console]::In.ReadLine()) { [Console]::WriteLine((ActiveWindow)) }
`;

export const windows: System = {
  vaultName: "Windows Credential Manager",
  startScript: (script) =>
    spawn(
      join(process.env.SystemRoot ?? "C:\\Windows", "System32/WindowsPowerShell/v1.0/powershell.exe"),
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
      { windowsHide: true }
    ),
  typeCode,
  copyCode,
  readClipboard,
  findActiveApp: `${base}\nActiveWindow`,
  activeAppHelper,
  lockHelper
};

const credentialCalls = {
  get: `$done = [CredMan]::CredRead($target, 1, 0, [ref]$found)`,
  // Persist 2 keeps it on this computer after signing out, and never copies it to another one.
  save: `$credential = New-Object CredMan+CREDENTIAL
$credential.Type = 1
$credential.TargetName = $target
$credential.UserName = "${serviceName}"
$credential.CredentialBlob = [Runtime.InteropServices.Marshal]::StringToCoTaskMemUni($secret)
$credential.CredentialBlobSize = 2 * $secret.Length
$credential.Persist = 2
$done = [CredMan]::CredWrite([ref]$credential, 0)`,
  delete: `$done = [CredMan]::CredDelete($target, 1, 0)`
};
const printSecret = `
$credential = [Runtime.InteropServices.Marshal]::PtrToStructure($found, [type][CredMan+CREDENTIAL])
[Console]::Write([Runtime.InteropServices.Marshal]::PtrToStringUni($credential.CredentialBlob, $credential.CredentialBlobSize / 2))`;

// Works with one setup key in Credential Manager.
export const credentialScript = (operation: CredentialOperation) => `
$ErrorActionPreference = "Stop"
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class CredMan {
  [DllImport("Advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool CredRead(string target, int type, int flags, out IntPtr credential);
  [DllImport("Advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool CredWrite(ref CREDENTIAL credential, int flags);
  [DllImport("Advapi32.dll", EntryPoint = "CredDeleteW", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool CredDelete(string target, int type, int flags);
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct CREDENTIAL {
    public int Flags, Type;
    public string TargetName, Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public int CredentialBlobSize;
    public IntPtr CredentialBlob;
    public int Persist, AttributeCount;
    public IntPtr Attributes;
    public string TargetAlias, UserName;
  }
}
"@
# The first call of everything is slow, so it happens before the input arrives. It finds nothing.
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$found = [IntPtr]::Zero
$null = [CredMan]::CredRead("${serviceName}", 1, 0, [ref]$found)
$null = [Runtime.InteropServices.Marshal]::SizeOf([type][CredMan+CREDENTIAL])
$target, $secret = [Console]::In.ReadToEnd().Split([char]10)
${credentialCalls[operation]}
$code = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
# 1168 means that there is no such credential.
if (-not $done -and $code -eq 1168) { throw "CREDENTIAL_NOT_FOUND" }
if (-not $done) { throw "Credential Manager failed: $code" }${operation === "get" ? printSecret : ""}
[Console]::WriteLine()
`;
