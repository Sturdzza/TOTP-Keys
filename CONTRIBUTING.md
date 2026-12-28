# Working on TOTP Keys

You need [Bun](https://bun.com) 1.5.0. Stream Deck runs the finished plugin in its own Node 24.

```sh
bun install --frozen-lockfile
bun run check   # style, types, tests, plugin file, a simulated Stream Deck and the settings page
```

The tests run the real typing and copying scripts with stand-ins for the screen, the keyboard and the clipboard. Off Windows, some need [PowerShell 7](https://github.com/PowerShell/PowerShell) on your `PATH`, and are skipped without it. `bun scripts/check-store.ts` tries the real password store with a temporary entry.

To try a change in Stream Deck, link the plugin once with `bun --bun streamdeck link com.sturdza.totp.sdPlugin`. Then run `bun run build` and `bun --bun streamdeck restart com.sturdza.totp` after each change.

## Where things are

| Folder | What it does |
| --- | --- |
| [`src/actions`](src/actions) | What a key does. [`totp-key.ts`](src/actions/totp-key.ts) decides what a tap or a hold means, and [`totp-action.ts`](src/actions/totp-action.ts) connects the keys to Stream Deck. |
| [`src/services`](src/services) | The jobs behind it: making codes, storing accounts, finding the active app, typing and copying. |
| [`src/system`](src/system) | Everything that differs between [macOS](src/system/mac.ts), [Windows](src/system/windows.ts) and [Linux](src/system/linux.ts), mostly small scripts. |
| [`src/inspector`](src/inspector) | The settings page of a key. It starts in [`main.ts`](src/inspector/main.ts). |
| [`src/shared`](src/shared) | What the plugin and the settings page both use: settings, setup links and [the picture of a key](src/shared/key-art.ts). |

## What happens when you tap a key

1. `TotpAction` gets the event from Stream Deck and calls `down()` and `up()` of the key's `TotpKey`.
2. `TypingGate` lets only one key at a time type or copy.
3. A helper that is already running says which app is active. Starting one at the tap would take too long.
4. `TotpKey` reads the setup key from the password store and makes the code, or waits for the next one if this one is about to expire.
5. A script types the code. Before every digit it checks that the same app is still active.
6. The key shows how it went, such as **Typed** or **Canceled**.

## Rules to keep

- Send secrets and codes through stdin only. Never put them in process arguments, logs, settings or PowerShell cmdlet input.
- Never enable SDK trace logging. It records messages that contain secrets.
- Show a code only while the computer is unlocked, and only on the key, never in the Stream Deck app.
- Never change the plugin ID, action ID or credential names. Existing keys depend on them.
- Save the next counter of a counter-based account before using a code, and only inside `exclusive`, or a code could be used twice.
- Keep a key when its Stream Deck disconnects. The app may not announce it again.
- Never type on Wayland. It doesn't tell which app is active, so a code could land anywhere.
- Never show a code on a key in OpenDeck. It keeps every picture on disk and in its window.
- Unknown display settings fall back to defaults. Invalid code settings stop the key.
- Take logos only from **Choose image**. A pasted QR code would stay readable in exported profiles.
- Stream Deck 7.1 is the minimum. The browser in older versions reads `otpauth://` links differently.

## Release

1. Set the same version in `package.json`, `manifest.json` and `docs/badges.svg`.
2. On a real Stream Deck with a throwaway account, try what the tests can't show: tap, hold and two taps, a tap with Shift held down, switching apps during **Wait**, a **Code** key while the computer locks and sleeps, a Multi Action, and unplugging the Stream Deck. On a Mac also a French keyboard, on Windows Remote Desktop and a tap after an idle hour, and on Linux OpenDeck on X11 and Wayland.
3. Run `bun run check`, and `bun scripts/check-plugin.ts node` to try the plugin in Node, as Stream Deck runs it.
4. Push a tag such as `v2.1.0`, make a release for it and attach `totp-keys.streamDeckPlugin`.
