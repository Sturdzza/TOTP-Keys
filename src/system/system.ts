import { linux } from "./linux";
import { mac } from "./mac";
import type { System } from "./types";
import { windows } from "./windows";

export const isMac = () => process.platform === "darwin";
export const isLinux = () => process.platform === "linux";
export const isWayland = () => isLinux() && !!process.env.WAYLAND_DISPLAY;

// The system this plugin runs on. It starts programs by their full path, so no other program can get a secret.
export function system(): System {
  if (isMac()) return mac;
  return isLinux() ? linux(isWayland()) : windows;
}
