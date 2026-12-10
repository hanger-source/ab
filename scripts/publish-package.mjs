// The release workflow and manual initial publication use the exact same tarball.
// A rerun is safe only when the existing version has identical package bytes.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const [packageDirectory, tag] = process.argv.slice(2);
if (!packageDirectory || !tag) throw new Error("usage: node scripts/publish-package.mjs <package-directory> <dist-tag>");
const directory = resolve(packageDirectory);
const manifest = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
const spec = `${manifest.name}@${manifest.version}`;
const registry = "https://registry.npmjs.org/";
const destination = mkdtempSync(join(tmpdir(), "ab-npm-release-"));
const result = run(["pack", directory, "--pack-destination", destination, "--json"]);
const [packed] = JSON.parse(result.stdout);
if (packed.name !== manifest.name || packed.version !== manifest.version) throw new Error("packed package identity does not match manifest");

const published = spawnSync("npm", ["view", spec, "dist.shasum", "--json", "--registry", registry, "--prefer-online"], {
  encoding: "utf8",
});
if (published.error) throw published.error;
if (published.status === 0) {
  const hash = JSON.parse(published.stdout);
  if (hash !== packed.shasum) throw new Error(`${spec} already exists with different content: registry=${hash} local=${packed.shasum}`);
  console.log(`${spec} already published with matching SHA-1 ${hash}`);
} else {
  if (!/E404|404\s+Not Found|No match found/.test(published.stdout + published.stderr)) {
    throw new Error(`npm view failed: ${published.stderr}`);
  }
  console.log(`Publishing ${spec} (tag ${tag}, SHA-1 ${packed.shasum})`);
  run(["publish", join(destination, packed.filename), "--access", "public", "--tag", tag, "--registry", registry], true);
}

function run(args, interactive = false) {
  const result = spawnSync("npm", args, {
    encoding: "utf8",
    stdio: interactive ? "inherit" : "pipe",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`npm ${args[0]} failed with exit ${result.status}: ${result.stderr ?? ""}`);
  return result;
}
