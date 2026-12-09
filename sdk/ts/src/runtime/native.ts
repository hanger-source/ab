import { spawn } from "node:child_process";
import { access, readFile } from "node:fs/promises";
import { closeSync, constants, mkdirSync, openSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { dataDirectory, runtimeDirectory, startupPath } from "./paths.js";
import type { ABErrorData } from "../errors/index.js";
import type { ResolvedBrowserProvider as BrowserProvider } from "./provider.js";

const require = createRequire(import.meta.url);

export type RuntimeStartupState = {
  startupId: string;
  state: "starting" | "ready" | "failed";
  startedAtUnixMs: number;
  updatedAtUnixMs: number;
  daemonId?: string;
  error?: ABErrorData;
};

export async function resolveRuntimeBinary(): Promise<string> {
  const configured = process.env.AB_RUNTIME_BINARY;
  if (configured) {
    await assertExecutable(configured);
    return configured;
  }

  const platform = `${process.platform}-${process.arch}`;
  if (!["darwin-arm64", "linux-x64"].includes(platform)) {
    throw new Error(
      `ab does not provide a runtime for ${process.platform}-${process.arch}`,
    );
  }

  const packageName = `@hanger-source/ab-runtime-${platform}`;
  let packageJson: string;
  try {
    packageJson = require.resolve(`${packageName}/package.json`);
  } catch (cause) {
    throw new Error(
      `AB native runtime package ${packageName} is not installed`,
      { cause },
    );
  }
  const binary = join(dirname(packageJson), "bin", "ab-runtime");
  await assertExecutable(binary);
  return binary;
}

export function launchRuntime(binaryPath: string, provider: BrowserProvider): void {
  const logsDirectory = join(dataDirectory(), "logs");
  mkdirSync(logsDirectory, { recursive: true, mode: 0o700 });
  const output = openSync(join(logsDirectory, "runtime.stderr.log"), "a", 0o600);
  try {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      AB_RUNTIME_DIR: runtimeDirectory(provider),
    };
    if (provider.kind === "external") {
      env.AB_CHROME_WS_URL = provider.webSocketUrl;
    } else {
      delete env.AB_CHROME_WS_URL;
    }
    const child = spawn(binaryPath, [], {
      detached: true,
      stdio: ["ignore", output, output],
      env,
    });
    child.unref();
  } finally {
    closeSync(output);
  }
}

export async function readRuntimeStartupState(
  provider: BrowserProvider,
): Promise<RuntimeStartupState | null> {
  try {
    const value = JSON.parse(await readFile(startupPath(provider), "utf8")) as RuntimeStartupState;
    if (typeof value.startupId !== "string" || typeof value.state !== "string") {
      throw new Error("AB runtime startup state is malformed");
    }
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function assertExecutable(path: string): Promise<void> {
  await access(path, constants.X_OK);
}
