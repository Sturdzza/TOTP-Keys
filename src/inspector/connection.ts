import type { PluginReply } from "../shared/page-messages";
import type { GlobalSettings } from "../shared/settings";

type Handlers = {
  // Called once, when the page can start.
  onReady(settings: GlobalSettings): void;
  onReply(reply: PluginReply): void;
  onClose(): void;
};
type ConnectArguments = [port: string, pageId: string, registerEvent: string, info: string, actionInfo: string];

let sendEvent = (_event: string, _payload?: unknown) => {};
export const send = (event: string, payload?: unknown) => sendEvent(event, payload);

// Connects the page once Stream Deck has loaded it.
export function waitForStreamDeck(onConnect: (isMultiAction: boolean) => void, handlers: Handlers) {
  const connect = (...[port, pageId, registerEvent, , actionInfo]: ConnectArguments) => {
    const { action, payload } = JSON.parse(actionInfo);
    onConnect(payload.isInMultiAction === true);
    openSocket(port, pageId, registerEvent, action, handlers);
  };
  // Stream Deck calls this function.
  Object.assign(window, { connectElgatoStreamDeckSocket: connect });
  // OpenDeck sends a message instead, because its window has another origin.
  window.addEventListener("message", ({ source, data }) => {
    if (source === window.parent && data?.event === "connect") connect(...(data.payload as ConnectArguments));
  });
}

function openSocket(port: string, pageId: string, registerEvent: string, action: string, handlers: Handlers) {
  // Not "localhost", which can also lead to a program of another user on this computer.
  const socket = new WebSocket(`ws://127.0.0.1:${port}`);
  let isReady = false;
  sendEvent = (event, payload) => socket.send(JSON.stringify({ event, context: pageId, payload, action }));
  socket.onopen = () => {
    socket.send(JSON.stringify({ event: registerEvent, uuid: pageId }));
    send("getGlobalSettings");
  };
  socket.onmessage = ({ data }) => {
    const { event, payload } = JSON.parse(data);
    if (event === "sendToPropertyInspector") handlers.onReply(payload);
    if (event !== "didReceiveGlobalSettings" || isReady) return;
    isReady = true;
    handlers.onReady(payload.settings);
  };
  socket.onclose = handlers.onClose;
}
