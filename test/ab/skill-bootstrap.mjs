import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const skillRoot = fileURLToPath(new URL("../../skills/ab/", import.meta.url));
const binary = join(skillRoot, "runtime/native", `${process.platform}-${process.arch}`, "bin/ab-runtime");
const manifest = JSON.parse(await readFile(join(skillRoot, "runtime/manifest.json"), "utf8"));
const originalMode = (await stat(binary)).mode & 0o777;

try {
  // Remote Skill installers can preserve bytes while losing Git's executable bit.
  await chmod(binary, originalMode & ~0o111);
  const { stdout } = await exec(process.execPath, ["--input-type=module", "-e", `
    import { execFileSync } from "node:child_process";
    const client = await import(process.argv[1]);
    if (typeof client.connect !== "function") throw new Error("Skill client did not load");
    console.log(execFileSync(process.env.AB_RUNTIME_BINARY, ["--build-id"], { encoding: "utf8", timeout: 10_000 }).trim());
  `, pathToFileURL(join(skillRoot, "scripts/ab-client.mjs")).href], { timeout: 15_000 });
  assert.equal(stdout.trim(), manifest.buildId);
  console.log(`AB Skill bootstrap executed the packaged runtime after executable bits were removed: ${stdout.trim()}`);
} finally {
  await chmod(binary, originalMode);
}
