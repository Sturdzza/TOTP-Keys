// Runs the built plugin against a stand-in for Stream Deck. It types nothing and reads no password store.
// Pass a runtime, such as node, to test the one that Stream Deck uses. The default is Bun.
import { strict as assert } from "node:assert";
import { resolve } from "node:path";
import manifest from "../com.sturdza.totp.sdPlugin/manifest.json";

type Message = { event: string; id?: string; uuid?: string; payload?: { image?: string; target?: number } };

const folder = resolve(`${manifest.UUID}.sdPlugin`);
const pluginId = crypto.randomUUID();
const device = { id: "test-device", type: 0, name: "Test", size: { rows: 3, columns: 5 } };
const theme = { background: "#123456", foreground: "#ffffff", accent: "#abcdef", warning: "#fedcba" };
const accountId = crypto.randomUUID();

const messages: Message[] = [];
const waiting = new Set<(message: Message) => void>();
let sendJson = (_message: object) => {};
const app = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request, server) {
    if (!server.upgrade(request)) return new Response(null, { status: 404 });
  },
  websocket: {
    open(socket) {
      sendJson = (message) => socket.send(JSON.stringify(message));
    },
    message(_, text) {
      const message: Message = JSON.parse(String(text));
      if (message.event === "getGlobalSettings") {
        sendJson({ event: "didReceiveGlobalSettings", id: message.id, payload: { settings: { theme } } });
        return;
      }
      messages.push(message);
      for (const check of waiting) check(message);
    }
  }
});

// Waits for the next message that fits.
function nextMessage(event: string, fits = (_message: Message) => true) {
  return new Promise<Message>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timeout);
      waiting.delete(check);
    };
    const check = (message: Message) => {
      if (message.event !== event || !fits(message)) return;
      stop();
      resolve(message);
    };
    const timeout = setTimeout(() => {
      stop();
      reject(new Error(`The plugin never sent the expected ${event}`));
    }, 6000);
    waiting.add(check);
  });
}

// Sends an event of the one key that this Stream Deck has.
function sendEvent(event: string, payload: object = {}) {
  sendJson({
    event,
    action: manifest.Actions[0].UUID,
    context: "test-key",
    device: device.id,
    payload: {
      settings: {},
      coordinates: { row: 0, column: 0 },
      controller: "Keypad",
      isInMultiAction: false,
      ...payload
    }
  });
}

const picture = ({ payload }: Message) => decodeURIComponent(payload?.image ?? "");
const countPictures = () => messages.filter(({ event }) => event === "setImage").length;

const info = {
  application: { version: "7.1.0", platform: "mac", language: "en" },
  devices: [device],
  plugin: { uuid: manifest.UUID, version: manifest.Version }
};
const startOptions = {
  port: String(app.port),
  pluginUUID: pluginId,
  registerEvent: "registerPlugin",
  info: JSON.stringify(info)
};
const plugin = Bun.spawn(
  [
    process.argv[2] ?? process.execPath,
    resolve(folder, manifest.CodePath),
    ...Object.entries(startOptions).flatMap(([name, value]) => [`-${name}`, value])
  ],
  { cwd: folder, stderr: "inherit" }
);

try {
  await nextMessage("registerPlugin");
  assert.deepEqual([messages.length, messages[0].uuid], [1, pluginId]);

  // A key without an account can't type.
  sendEvent("willAppear");
  await nextMessage("setImage");
  sendEvent("keyDown");
  sendEvent("keyUp");
  await nextMessage("showAlert");

  sendEvent("didReceiveSettings", { settings: { accountId, label: "Example", face: "bar" } });
  const themed = await nextMessage("setImage", (message) => picture(message).includes(theme.background));
  assert.equal(themed.payload?.target, 0);
  assert(picture(themed).includes(">Example<"));

  // When a Stream Deck is plugged in again, the app need not announce its keys again.
  sendJson({ event: "deviceDidDisconnect", device: device.id });
  sendJson({ event: "deviceDidConnect", device: device.id, deviceInfo: device });
  sendEvent("titleParametersDidChange", { state: 0, title: "My\nname", titleParameters: {} });
  await nextMessage("setImage", (message) => picture(message).includes(">My name<"));

  // A key that is gone stops its countdown. One picture may already be on its way.
  sendEvent("willDisappear");
  await Bun.sleep(200);
  const pictures = countPictures();
  await Bun.sleep(1150);
  assert.equal(countPictures(), pictures);

  // A step of a Multi Action has no picture. Only OpenDeck shows one.
  const isInMultiAction = true;
  for (const event of ["willAppear", "keyDown", "keyUp"]) sendEvent(event, { isInMultiAction });
  await nextMessage("showAlert");
  sendEvent("didReceiveSettings", { settings: { accountId, face: "bar" }, isInMultiAction });
  await Bun.sleep(1200);
  if (process.platform !== "linux") assert.equal(countPictures(), pictures);

  assert.equal(plugin.exitCode, null);
  console.log("The built plugin started, drew its key, followed its settings and title, and ran a Multi Action step.");
} finally {
  plugin.kill();
  await plugin.exited;
  app.stop(true);
}
