import { constants } from "node:fs";
import { access, chmod, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const nodeProcess = globalThis.process
  ?? createRequire(import.meta.url)("node:process");
if (globalThis.process === undefined) {
  Object.defineProperty(globalThis, "process", {
    value: nodeProcess,
    configurable: true,
  });
}
const process = nodeProcess;

const platform = `${process.platform}-${process.arch}`;
if (!["darwin-arm64", "linux-x64"].includes(platform)) {
  throw new Error(`AB Skill runtime does not contain a native build for ${platform}`);
}
const uid = process.geteuid?.();
if (uid === undefined) {
  throw new Error("AB Skill runtime requires a Unix user identity");
}

const binaryUrl = new URL(`../runtime/native/${platform}/bin/ab-runtime`, import.meta.url);
const binaryPath = fileURLToPath(binaryUrl);
const binary = await stat(binaryPath).catch((cause) => {
  const problem = cause.code === "ENOENT" ? "is missing" : "could not be inspected";
  throw new Error(`AB Skill native runtime ${problem} at ${binaryPath}`, { cause });
});
if (!binary.isFile()) {
  throw new Error(`AB Skill native runtime is not a regular file at ${binaryPath}`);
}
// Skill downloaders can retain every byte while discarding Git's executable bit.
// Prepare this installation's owned binary before checking launch permission.
if (binary.uid === uid && (binary.mode & 0o100) === 0) {
  await chmod(binaryPath, (binary.mode & 0o777) | 0o100).catch((cause) => {
    throw new Error(`AB Skill could not prepare native runtime execution at ${binaryPath}`, { cause });
  });
  console.error(`[ab.bootstrap] prepared owner execute permission platform=${platform}`);
}
await access(binaryPath, constants.X_OK).catch((cause) => {
  throw new Error(
    `AB Skill native runtime is not executable at ${binaryPath}`,
    { cause },
  );
});

process.env.AB_RUNTIME_BINARY = binaryPath;
const dataDirectory = process.platform === "linux"
  ? join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "ab")
  : join(homedir(), "Library", "Application Support", "ab");
process.env.AB_RUNTIME_DIR = join(tmpdir(), `ab-${uid}`);
process.env.AB_DATA_DIR = dataDirectory;
process.env.AB_PROFILE_DIR = join(dataDirectory, "chrome-profile");
delete process.env.AB_CHROME_PATH;

const agentApi = await import("../runtime/sdk/dist/agent/index.js");

export const connect = agentApi.connect;
export const nodeReplPresenter = agentApi.nodeReplPresenter;
export const terminalPresenter = agentApi.terminalPresenter;
