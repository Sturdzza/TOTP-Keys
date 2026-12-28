// Drives the built settings page in a browser, against stand-ins for Stream Deck, the plugin and the password store.
// macOS brings a browser engine. Elsewhere Bun needs Chrome, and without it this check is skipped.
import { strict as assert } from "node:assert";
import { resolve } from "node:path";
import manifest from "../com.sturdza.totp.sdPlugin/manifest.json";
import { answerPage } from "../src/services/account-requests";
import type { PluginReply } from "../src/shared/page-messages";
import type { Settings } from "../src/shared/settings";

const folder = resolve(`${manifest.UUID}.sdPlugin/ui`);
const secret = "JBSWY3DPEHPK3PXP";
const records = new Map<string, string>();
const store = {
  getSecret: async (id: string) => records.get(id),
  saveSecret: async (id: string, record: string) => void records.set(id, record),
  deleteSecret: async (id: string) => void records.delete(id)
};
let settings: Settings = {};
// Never the real clipboard.
let clipboard = "";
let tellPage = (_reply: PluginReply) => {};

const app = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request, server) {
    if (server.upgrade(request)) return;
    return new Response(Bun.file(folder + new URL(request.url).pathname));
  },
  websocket: {
    async message(socket, text) {
      const { event, payload } = JSON.parse(String(text));
      const send = (event: string, payload: unknown) => socket.send(JSON.stringify({ event, payload }));
      tellPage = (reply) => send("sendToPropertyInspector", reply);
      if (event === "getGlobalSettings") send("didReceiveGlobalSettings", { settings: {} });
      if (event === "setSettings") settings = payload;
      if (event !== "sendToPlugin") return;
      const saveSettings = async (next: Settings) => {
        settings = next;
      };
      const reply =
        payload.kind === "paste" ? { text: clipboard } : await answerPage(store, settings, payload, saveSettings);
      tellPage({ ...reply, id: payload.id });
    }
  }
});
const pageUrl = `http://127.0.0.1:${app.port}/inspector.html`;
const connectArguments = [
  String(app.port),
  "page",
  "registerPropertyInspector",
  JSON.stringify({ application: { platform: "mac" } }),
  JSON.stringify({ action: manifest.Actions[0].UUID, payload: { settings } })
];

const view = await openBrowser();
const run = (code: string) =>
  view.evaluate<string>(`(() => { const $ = (id) => document.getElementById(id); ${code} })()`);
const read = (value: string) => run(`return ${value}`);
const message = () => read("$('message').textContent");
const click = (id: string) => run(`$("${id}").click()`);
const untilMessage = (text: string) => until(`$("message").textContent.includes("${text}")`);

// Pastes or drops something. Returns whether the page kept the browser from handling it.
const transfer = (type: "paste" | "drop", fill: string, target = "document.body") =>
  run(`const data = new DataTransfer();
    ${fill};
    const options = { bubbles: true, cancelable: true };
    const event = "${type}" === "paste"
      ? new ClipboardEvent("paste", { ...options, clipboardData: data })
      : new DragEvent("drop", { ...options, dataTransfer: data });
    return !${target}.dispatchEvent(event)`);
const pasteText = (text: string, target?: string) =>
  transfer("paste", `data.setData("text/plain", ${JSON.stringify(text)})`, target);
const pastePicture = () => transfer("paste", 'data.items.add(new File(["x"], "a.png", { type: "image/png" }))');

const choose = (id: string, value: string) =>
  run(`const field = $("${id}"); field.value = "${value}"; field.dispatchEvent(new Event("input"))`);

setPlatform("darwin");
await checkAddingAccount();
await checkEdits();
await checkLock();
await checkDrops();
await checkRemoval();
await checkPasteButton();
await checkCounter();
await checkLinux();
await checkAddress();
view.close();
app.stop(true);
console.log("The built settings page added, changed and removed accounts, and refused pictures and unsafe text.");

async function openBrowser() {
  try {
    const backend = process.platform === "darwin" ? "webkit" : { type: "chrome" as const, url: false as const };
    const view = new Bun.WebView({ width: 356, height: 700, backend });
    await view.navigate(pageUrl);
    return view;
  } catch (error) {
    if (!/install Chrome/.test(String(error))) throw error;
    console.log("Skipped the settings page check, because Bun found no browser.");
    process.exit();
  }
}

function setPlatform(platform: NodeJS.Platform) {
  Object.defineProperty(process, "platform", { value: platform });
}

async function until(condition: string) {
  for (let i = 0; i < 100; i++) {
    if (await read(condition)) return;
    await Bun.sleep(30);
  }
  throw new Error(`Timed out: ${condition}. The page says: ${await message()}`);
}

// The page sends an edit at once. If it never arrives, the assertion after this says what is wrong.
async function untilSaved(isDone: () => unknown) {
  for (let i = 0; i < 100 && !isDone(); i++) await Bun.sleep(30);
}

async function checkAddingAccount() {
  await run(`connectElgatoStreamDeckSocket(...${JSON.stringify(connectArguments)})`);
  await until("!$('editor').disabled");

  for (const text of ["not a setup key at all", `${secret} GEZDGNBVGY3TQOJQ`]) {
    await run("$('message').textContent = ''");
    await pasteText(text, "$('counter')");
    await untilMessage("not a setup key");
  }
  await pastePicture();
  await untilMessage("Paste it as text");
  await pasteText("otpauth-migration://offline?data=CjEK", "$('counter')");
  await untilMessage("exports aren't supported");
  assert.equal(records.size, 0);

  const link = `otpauth://totp/Caf%C3%A9?secret=${secret}`;
  // A bad delay is named, instead of leaving the user without an answer.
  await run("$('delay').value = '2000'");
  await pasteText(link);
  await untilMessage("Check digits, period and delay");
  await run("$('delay').value = '10'");
  await pasteText(link);
  await untilMessage("Account added");
  assert.equal(settings.label, "Café");
  assert.equal(records.get(settings.accountId ?? ""), secret);

  // The same key pasted twice must not land in another field.
  assert.equal(await pasteText(secret, "$('font-name')"), true);
  await untilMessage("already has an account");
}

async function checkEdits() {
  const { accountId } = settings;
  await choose("tap", "enter");
  await choose("hold", "enter");
  await untilSaved(() => settings.holdEnter);
  const { label, enter, holdEnter } = settings;
  assert.deepEqual([label, enter, holdEnter, settings.accountId], ["Café", true, true, accountId]);

  // Stream Deck's own Title field names the key, two taps lock it, and later changes here keep both.
  await click("lock");
  await untilSaved(() => settings.lock);
  settings = { ...settings, title: "Mail", locked: true };
  tellPage({ settings });
  await until("$('heading').textContent === 'Mail'");
  assert.match(await read("$('hint').textContent"), /^Locked/);
  // Only the large picture shows the lock, not the choices of a style.
  const lockedPictures = "Array.from(document.images, (image) => image.src.includes('Locked')).join()";
  assert.equal(await read(lockedPictures), "true,false,false,false,false");
  await choose("tap", "type");
  await untilSaved(() => !settings.enter);
  const kept = { label: "Café", title: "Mail", enter: false, lock: true, locked: true };
  assert.partialDeepStrictEqual(settings, kept);
}

async function checkLock() {
  // Turning the option off frees a locked key, and the page stops saying that it is locked.
  tellPage({ note: "Key locked." });
  await untilMessage("Key locked.");
  await click("lock");
  await untilSaved(() => !settings.lock);
  assert.deepEqual([settings.lock, settings.locked], [false, false]);
  assert.equal(await message(), "");
  await click("lock");
  await untilSaved(() => settings.lock);
  assert.deepEqual([settings.lock, settings.locked], [true, false]);
}

async function checkDrops() {
  // A logo is part of exported profiles, so a pasted QR code must never become one.
  await pastePicture();
  await untilMessage("For a logo, use Choose image");
  assert.equal(settings.logo, undefined);
  // A browser opens a dropped link, unless the page refuses it.
  assert.equal(await transfer("drop", 'data.setData("text/uri-list", "https://example.com/")'), true);
}

async function checkRemoval() {
  await click("remove-account");
  await click("cancel-removal");
  assert.equal(await read("document.activeElement.id"), "remove-account");
  // The second click of a double-click on Remove can land on Delete.
  await run("$('delete-account').dispatchEvent(new MouseEvent('click', { detail: 2, bubbles: true }))");
  assert.notEqual(await message(), "Working…");
  await click("delete-account");
  await untilMessage("Deleted");
  // Stream Deck keeps its title, so the key must remember it.
  assert.deepEqual([settings, records.size], [{ title: "Mail" }, 0]);
}

async function checkPasteButton() {
  // A link that repeats its key as the name must not carry it into the settings.
  const longSecret = secret.repeat(7);
  clipboard = `otpauth://totp/${longSecret.toLowerCase()}?secret=${longSecret}`;
  // Older text in the field doesn't join the pasted key.
  await run("$('setup-key').value = 'JBSW'");
  await click("paste");
  await untilMessage("Account added");
  assert.deepEqual([[...records.values()], settings.label], [[longSecret], ""]);
  await click("delete-account");
  await untilMessage("Deleted");
}

// A tap can use up a counter while the page is open. A number that is being typed must survive that.
async function checkCounter() {
  await click("hotp");
  await run(`$("setup-key").value = "${secret}"`);
  await click("add");
  await untilMessage("Account added");
  await run("$('advanced').open = true; $('counter').focus()");
  tellPage({ counter: 1 });
  await until("$('counter').value === '1'");
  // With the cursor still in the field, the code of that tap would be typed there.
  assert.equal(await read("document.activeElement.id"), "");
  await run("$('counter').value = '5'");
  tellPage({ counter: 2 });
  tellPage({ note: "Code typed." });
  await untilMessage("Code typed.");
  assert.equal(await read("$('counter').value"), "5");
  // The page no longer knows the current number, so going back to the old one must not be ignored.
  await run("const field = $('counter'); field.value = '1'; field.dispatchEvent(new Event('blur'))");
  await untilMessage("used in the meantime");
  assert(!(await read("document.documentElement.outerHTML + $('setup-key').value")).includes(secret));
}

async function checkLinux() {
  setPlatform("linux");
  process.env.WAYLAND_DISPLAY = "wayland-0";
  await view.navigate(pageUrl);
  // OpenDeck connects the page with a message.
  await run(`postMessage(${JSON.stringify({ event: "connect", payload: connectArguments })}, "*")`);
  await until("!$('editor').disabled");
  // On Wayland a key can only copy, and no key of OpenDeck offers to show its code.
  assert.equal(await read("[$('tap-row').hidden, $('hold-row').hidden, document.images.length].join()"), "true,true,4");
  assert.equal(await read("$('hint').textContent"), "Tap to copy a one-time code.");
}

async function checkAddress() {
  // "localhost" can also mean ::1, where another user of this computer could wait for setup keys on the same port.
  for (const file of ["inspector.html", "inspector.js"])
    assert(!(await Bun.file(`${folder}/${file}`).text()).includes("localhost"));
}
