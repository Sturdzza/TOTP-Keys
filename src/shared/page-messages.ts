import type { Options, Settings } from "./settings";

// What the settings page asks the plugin.
export type PageRequest =
  | { kind: "enroll"; options: Options; secret: string; counter?: number }
  // "from" is the counter the page knew, in case a tap changed it since.
  | { kind: "counter"; counter: number; from: number }
  | { kind: "inspect" | "paste" | "preview" | "detach" | "delete" };

// What the plugin tells the settings page. Without an id, it isn't an answer but news about the key.
export type PluginReply = {
  id?: string;
  // The page is on screen now.
  shown?: boolean;
  settings?: Settings;
  // The operating system, which decides what the page offers.
  system?: string;
  error?: string;
  note?: string;
  code?: string;
  expires?: number;
  counter?: number;
  // This computer doesn't have the account's setup key.
  missing?: boolean;
  // A setup key or link from the clipboard.
  text?: string;
};
