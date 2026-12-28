# Help

[Typing on a Mac](#typing-on-a-mac) · [Linux](#linux) · [What a key is telling you](#what-a-key-is-telling-you) · [Good to know](#good-to-know) · [Remove an account or the plugin](#remove-an-account-or-the-plugin)

## Typing on a Mac

Tap a key once, then open System Settings → Privacy & Security:

1. Allow Stream Deck under **System & App Protection Override** (**Accessibility** before macOS 27.3). Every Stream Deck plugin gets this permission too. With **Choose Apps**, typing works only in the apps you pick.
2. Turn on System Events for Stream Deck under **Automation**.

## Linux

Install these programs, then add the plugin in OpenDeck with **Plugins → Install from file**:

| Desktop | Debian and Ubuntu |
| --- | --- |
| **X11** | `sudo apt install nodejs libsecret-tools xdotool xclip` |
| **Wayland** | `sudo apt install nodejs libsecret-tools wl-clipboard` |

- **On Wayland, a tap only copies the code.** Wayland doesn't let the plugin see which app is active, so typing would not be safe.
- **To name a key,** right-click it in OpenDeck and choose **Edit**.
- **After updating the plugin,** restart OpenDeck.
- **Codes never show on a key,** because OpenDeck saves pictures of the keys on your disk.

Tested on Ubuntu with a simulated Stream Deck, not with a real one yet.

## What a key is telling you

| Key | What to do |
| --- | --- |
| **Canceled** | Click where the code should go and tap again. You switched apps, Stream Deck itself was active, or the computer is locked. |
| **Let go** | Let go of Shift, Ctrl, Alt, Cmd or the Windows key and tap again. |
| **Set up** | Add the setup key in the key's settings. This computer doesn't have it. |
| **Access** | Allow [typing on a Mac](#typing-on-a-mac). |
| **Blocked** | Ask your administrator to allow PowerShell. |
| **Install** | Install the [programs for Linux](#linux). |
| **Not ready**, **Busy**, **Expired**, **Error** | Tap again. |

If a website rejects a code, check your computer's clock.

## Good to know

- **QR codes** can't be read, and Steam codes and Google Authenticator exports don't work.
- **Logos** are part of exported profiles, so never use a picture of a QR code.
- **Profiles** don't contain your setup keys. On a new computer, paste each one again. Only import profiles from people you trust.
- **The Code style** shows the code to anyone who can see your Stream Deck.
- **Copied codes** are cleared after 30 to 90 seconds, but some clipboard managers keep them.
- **Counter-based accounts (HOTP):** turn on **Counter-based codes** under **Advanced settings** before you paste a setup key. Links do it for you. If codes stop working, correct **Next counter**.
- **Multi Actions** ignore the lock and need a **Delay** of about ten seconds after the code.
- **On Windows,** apps running as administrator can ignore the typing. In Remote Desktop, turn Num Lock on.
- **On a Mac,** Arabic and Persian keyboard layouts can type wrong characters.

## Remove an account or the plugin

First choose **Remove… → Delete from this computer** in the settings of each key. Otherwise the setup keys stay in Keychain, Credential Manager or your keyring, under `com.sturdza.totp`.
