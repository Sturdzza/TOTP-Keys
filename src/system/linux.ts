import { spawn } from "node:child_process";
import { type CredentialOperation, type System, serviceName } from "./types";

// Everything Linux runs, as shell scripts. They need a few small programs that may not be installed.
const requires = (program: string) => `command -v ${program} > /dev/null || { echo NOT_INSTALLED >&2; exit 1; }`;

// A code only passes through shell builtins and pipes, never through process arguments.
// The date program of Ubuntu 26.04 gets %3N wrong, but not %N.
const base = `fail() { echo "$1" >&2; exit 1; }
now() { echo $(($(date +%s%N) / 1000000)); }
locked() { [ "$(loginctl show-session auto -p LockedHint --value 2>/dev/null)" = yes ]; }`;

const x11ActiveApp = `elif [ "$(xdotool getactivewindow getwindowname 2>/dev/null)" = OpenDeck ]; then echo own
  else xdotool getactivewindow 2>/dev/null || echo 0`;
// Wayland doesn't tell which app is active, so codes are only copied there.
const waylandActiveApp = "else echo 1";

const activeApp = (isWayland: boolean) => `${base}
${isWayland ? "" : requires("xdotool")}
active() {
  if locked; then echo 0
  ${isWayland ? waylandActiveApp : x11ActiveApp}
  fi
}`;

const typeCode = (isWayland: boolean) => `${activeApp(isWayland)}
for name in target code delay next expires enter; do read -r $name; done
[ "$enter" = true ] && enter=Return || enter=
for key in $(echo "$code" | fold -w1) $enter; do
  while
    [ "$(active)" = "$target" ] || fail FOCUS_CHANGED
    [ "$(now)" -lt "$expires" ] || fail CODE_EXPIRED
    [ "$(now)" -lt "$next" ]
  do sleep 0.02; done
  # Shift, Ctrl, Alt or Super would turn a digit into a shortcut.
  echo "key --clearmodifiers $key" | xdotool - || exit 1
  next=$(($(now) + delay))
done`;

const x11Copy = "xclip -quiet -selection clipboard";
const waylandCopy = "wl-copy --foreground $private";
const findPrivateOption = "private=$(wl-copy --help 2>&1 | grep -om1 -e --sensitive)";

// On Linux, the program that copied holds the clipboard. It ends when something else is copied, or when time is up.
const copyCode = (isWayland: boolean) => `${base}
${requires(isWayland ? "wl-copy" : "xclip")}
for name in code start expires clear; do read -r $name; done
[ "$clear" ] || exit 1
while [ "$(now)" -lt "$start" ]; do sleep 0.1; done
locked && fail FOCUS_CHANGED
life=$(((clear - $(now) + 999) / 1000))
[ "$(now)" -lt "$expires" ] && [ $life -gt 0 ] || fail CODE_EXPIRED
${isWayland ? findPrivateOption : ""}
printf %s "$code" | timeout $life ${isWayland ? waylandCopy : x11Copy} >/dev/null 2>&1 &
sleep 0.2
kill -0 $! || exit 1
printf COPIED`;

const readClipboard = (isWayland: boolean) =>
  isWayland
    ? `${requires("wl-paste")}\nwl-paste --no-newline || :`
    : `${requires("xclip")}\nxclip -selection clipboard -o || :`;

const activeAppHelper = (isWayland: boolean) => `${activeApp(isWayland)}
printf HELPER_READY >&2
while read -r line; do active; done`;

export const linux = (isWayland: boolean): System => ({
  vaultName: "your keyring",
  startScript: (script) => spawn("/bin/sh", ["-c", `PATH=/usr/bin:/bin\n${script}`]),
  typeCode: typeCode(isWayland),
  copyCode: copyCode(isWayland),
  readClipboard: readClipboard(isWayland),
  findActiveApp: `${activeApp(isWayland)}\nactive`,
  activeAppHelper: activeAppHelper(isWayland),
  // No key shows its code all the time on Linux, so nothing asks this helper.
  lockHelper: ""
});

// Works with one setup key in the keyring. secret-tool fails without a word, both for a missing key and for a
// locked keyring. Only a search tells them apart.
export const credentialScript = (operation: CredentialOperation) => `${requires("secret-tool")}
read -r account; read -r secret
found() { [ "$(secret-tool search service ${serviceName} account "$account" 2>&1)" ]; }
[ "$account" ] || exit 1
case ${operation} in
  get) secret-tool lookup service ${serviceName} account "$account" ;;
  save) printf %s "$secret" | secret-tool store --label="TOTP Keys" service ${serviceName} account "$account" ;;
  delete) secret-tool clear service ${serviceName} account "$account" ;;
esac || { found || echo CREDENTIAL_NOT_FOUND >&2; exit 1; }
echo`;
