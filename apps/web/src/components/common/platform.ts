/**
 * Centralized platform detection & shortcut label formatting.
 */

import { requireOnline } from "../../lib/offline";
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { listen as tauriListen } from "@tauri-apps/api/event";

export type PlatformKey = "darwin" | "win32" | "linux";

export function detectPlatform(): PlatformKey {
  if (typeof navigator === "undefined") return "darwin";
  const uaData = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
  const raw = (uaData?.platform || navigator.platform || navigator.userAgent || "").toLowerCase();
  if (raw.includes("mac") || raw.includes("darwin")) return "darwin";
  if (raw.includes("win")) return "win32";
  return "linux";
}

export function isMacPlatform(): boolean {
  return detectPlatform() === "darwin";
}

export function isTauriEnvironment(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export type TauriInvokeFn = <T = unknown>(
  cmd: string,
  args?: Record<string, unknown>,
) => Promise<T>;

export type TauriListenFn = <T = unknown>(
  event: string,
  cb: (evt: { payload: T }) => void,
) => Promise<() => void>;

const networkCommands = new Set([
  "api_proxy_request",
  "check_for_updates",
  "open_release_url",
  "oauth_pkce_login",
  "write_local_drive_files",
  "start_http_mcp_server",
  "ws_bridge_broadcast",
]);

export function getTauriInvoke(): TauriInvokeFn | null {
  if (!isTauriEnvironment()) return null;
  return async <T = unknown>(cmd: string, args?: Record<string, unknown>) => {
    if (networkCommands.has(cmd)) requireOnline();
    return tauriInvoke<T>(cmd, args);
  };
}

export function getTauriListen(): TauriListenFn | null {
  if (!isTauriEnvironment()) return null;
  return <T = unknown>(event: string, cb: (evt: { payload: T }) => void) =>
    tauriListen<T>(event, cb);
}

/**
 * Format a keyboard shortcut using platform-native modifier glyphs (`⌘`/`⌥`/`⇧` on macOS,
 * `Ctrl+`/`Alt+`/`Shift+` on Windows & Linux).
 */
export function formatShortcut(
  key: string,
  mods: { mod?: boolean; shift?: boolean; alt?: boolean; ctrl?: boolean } = {},
): string {
  const mac = isMacPlatform();
  const parts: string[] = [];
  if (mods.ctrl) parts.push(mac ? "⌃" : "Ctrl");
  if (mods.alt) parts.push(mac ? "⌥" : "Alt");
  if (mods.shift) parts.push(mac ? "⇧" : "Shift");
  if (mods.mod) parts.push(mac ? "⌘" : "Ctrl");
  parts.push(key);
  return mac ? parts.join("") : parts.join("+");
}
