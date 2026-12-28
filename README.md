<div align="center">

![TOTP Keys. Two-factor codes on your Stream Deck, one tap away.](docs/banner.webp)

![Open source under AGPL 3.0, for macOS, Windows and Linux](docs/badges.svg)

[Install](#install) · [Usage](#usage) · [Security](#security) · [FAQ](#faq) · [Help](docs/help.md)

</div>

TOTP Keys is a Stream Deck plugin that types or copies the codes of your two-factor accounts. It works offline and keeps your setup keys in your system's password store.

## Features

| | |
| --- | --- |
| **Tap** | Types the code, also with Enter, or copies it. |
| **Hold** | Shows the code, types it with Enter, or copies it. |
| **Lock** | Tap twice to lock a key against wrong taps. |
| **Safe timing** | Waits for the next code if this one is about to expire. Stops typing if you switch apps. |
| **Your look** | Four styles, and your own logos, colors and fonts. |

## Install

Download `totp-keys.streamDeckPlugin` from this repository's releases and open it.

| System | You need |
| --- | --- |
| macOS 13 or later | Stream Deck 7.1 or later |
| Windows 10 or later | Stream Deck 7.1 or later |
| Linux | [OpenDeck](https://github.com/nekename/OpenDeck) 2.14 and [a few small programs](docs/help.md#linux) |

## Usage

1. Drag **TOTP Keys → Type Code** onto your Stream Deck.
2. On the website, copy the **setup key**. It's next to the QR code, often under "Can't scan it?".
3. Choose **Paste** in the key's settings.
4. Click where the code should go, then tap the key.

On a Mac, typing needs [two permissions](docs/help.md#typing-on-a-mac). Without them, set **Tap** to **Copies the code** and paste with Cmd+V.

## Security

Your setup keys stay encrypted in macOS Keychain, Windows Credential Manager or your Linux keyring. The plugin never goes online.

It can't stop malware, or someone at your unlocked computer. Use a hardware key for your most important accounts.

## FAQ

**Does it replace my authenticator app?** No. Keep the app, because this plugin is not a backup. If you set up two-factor again to see the setup key, add it to the app too: the old entry stops working.

**Can it read QR codes?** No. Use the setup key next to the QR code.

**What does the word on a key mean?** See [the list of messages](docs/help.md#what-a-key-is-telling-you).

## License

© 2026 Sturdza. [GNU AGPL 3.0](LICENSE). Not affiliated with Elgato, Apple, Microsoft, Google or OpenDeck. To build or change the plugin, see [CONTRIBUTING.md](CONTRIBUTING.md).
