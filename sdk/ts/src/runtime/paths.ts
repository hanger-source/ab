import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { ResolvedBrowserProvider as BrowserProvider } from "./provider.js";
import { providerEndpointKey } from "./provider.js";

export function runtimeDirectory(provider: BrowserProvider): string {
  const base = process.env.AB_RUNTIME_DIR ?? defaultRuntimeDirectory();
  return provider.kind === "managed"
    ? base
    : `${base}-external-${providerEndpointKey(provider)}`;
}

function defaultRuntimeDirectory(): string {
  const uid = process.getuid?.();
  if (uid === undefined) {
    throw new Error("ab currently requires a Unix runtime");
  }
  return join(tmpdir(), `ab-${uid}`);
}

export function socketPath(provider: BrowserProvider): string {
  return join(runtimeDirectory(provider), "browser.sock");
}

export function startupPath(provider: BrowserProvider): string {
  return join(runtimeDirectory(provider), "startup.json");
}

export function dataDirectory(): string {
  return process.env.AB_DATA_DIR
    ?? (process.platform === "linux"
      ? join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "ab")
      : join(homedir(), "Library", "Application Support", "ab"));
}
