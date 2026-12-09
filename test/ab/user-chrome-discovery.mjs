import assert from "node:assert/strict";
import { execFile, fork } from "node:child_process";
import { once } from "node:events";
import { access, mkdir, mkdtemp, realpath, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { inspectChromeProfile, regularChromeProfileDirectory } from "../../sdk/ts/dist/runtime/user-chrome.js";

// A real OS-process experiment: no personal Chrome is started or reconfigured.
if (process.argv[2] === "--child") {
  process.send("ready");
  setInterval(() => {}, 60_000);
} else {
  assert.ok(["darwin", "linux"].includes(process.platform));
  process.env.AB_RUNTIME_BINARY ??= fileURLToPath(new URL(`../../sdk/native/${process.platform}-${process.arch}/bin/ab-runtime`, import.meta.url));
  const exec = promisify(execFile);
  const root = await mkdtemp(join(tmpdir(), "ab-chrome-discovery-"));
  const custom = join(root, "custom profile --with-spaces");
  await mkdir(custom);
  let checked = 0;
  async function check(args, expected, cwd) {
    const child = fork(fileURLToPath(import.meta.url), ["--child", ...args], {
      execArgv: [], ...(cwd ? { cwd } : {}), silent: true,
      env: { ...process.env, AB_DISCOVERY_PRIVATE_TEST_VALUE: "not-part-of-argv" },
    });
    try {
      await Promise.race([
        once(child, "message"),
        once(child, "exit").then(([code]) => { throw new Error(`child exited before ready: ${code}`); }),
      ]);
      const { stdout } = await exec(process.env.AB_RUNTIME_BINARY, ["--process-argv", String(child.pid)], { timeout: 5_000 });
      assert.deepEqual(JSON.parse(stdout).slice(1), [fileURLToPath(import.meta.url), "--child", ...args], "OS argv must preserve spaces, quotes, empty arguments and switch boundaries without including environment values");
      const profile = await inspectChromeProfile(child.pid);
      assert.equal(profile.kind, expected);
      checked++;
    } finally {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
  }
  await check(["spaces and 'quotes'", "", "https://example.test/?q=--user-data-dir=irrelevant"], "default");
  await check([`--user-data-dir=${custom}`, "--no-startup-window"], "custom");
  await check(["--user-data-dir", custom], "custom");
  await check(["--user-data-dir", basename(custom)], "custom", root);
  const regular = regularChromeProfileDirectory();
  let hasRegularProfile = true;
  try { await access(regular); } catch (error) {
    if (error.code !== "ENOENT") throw error;
    hasRegularProfile = false;
  }
  if (hasRegularProfile) {
    await check([`--user-data-dir=${regular}`, "--no-startup-window"], "default");
    await check(["--user-data-dir", regular, "--remote-debugging-port=9222"], "default");
    const alias = join(root, "regular profile alias");
    await symlink(await realpath(regular), alias);
    await check([`--user-data-dir=${alias}`], "default");
    await check(["--user-data-dir", basename(regular)], "default", dirname(regular));
    await check([`--user-data-dir=${resolve(regular)}/`], "default");
  }
  console.log(JSON.stringify({ result: "passed", checked, explicitDefaultProfile: hasRegularProfile ? "passed" : "not present on this host", retainedTemporaryRoot: root }));
}
