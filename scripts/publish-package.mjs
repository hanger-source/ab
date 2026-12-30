// The release workflow and manual publication use the exact same tarball.
// A rerun is safe only when the existing version has identical package bytes.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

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
const tarball = join(destination, packed.filename);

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
  run(["publish", tarball, "--access", "public", "--tag", tag, "--registry", registry], true);
}

// npm may acknowledge a publish before its tarball is public. A missing
// optional runtime can otherwise leave a successful SDK install unusable.
await verifyPublicDownload();

async function verifyPublicDownload() {
  const expected = readFileSync(tarball);
  const metadata = new URL(manifest.name.replace("/", "%2f"), registry);
  const deadline = Date.now() + 15 * 60_000;
  let pending;
  while (Date.now() < deadline) {
    const signal = AbortSignal.timeout(Math.max(1, Math.min(120_000, deadline - Date.now())));
    try {
      pending = await checkDownload(metadata, expected, signal);
      if (pending === undefined) {
        console.log(`Verified public download of ${spec} (tag ${tag}, ${expected.length} bytes)`);
        return;
      }
    } catch (error) {
      if (!signal.aborted && !(error instanceof TypeError && error.cause?.code)) throw error;
      pending = error.cause?.code ?? error.name;
    }
    console.log(`Waiting for ${spec}: ${pending}`);
    await delay(Math.max(0, Math.min(20_000, deadline - Date.now())));
  }
  throw new Error(`Timed out verifying ${spec}: ${pending}. Check npm before retrying the release.`);
}

async function checkDownload(metadata, expected, signal) {
  const options = { signal, cache: "no-store" };
  const info = await fetch(metadata, options);
  if (!info.ok) return pendingResponse(info);
  const pkg = await info.json();
  const dist = pkg.versions?.[manifest.version]?.dist;
  if (!dist) return "version not listed yet";
  if (dist.integrity !== packed.integrity) throw new Error(`${spec} registry integrity mismatch`);
  const current = pkg["dist-tags"]?.[tag];
  if (current !== manifest.version) return `registry ${tag} points to ${current ?? "no version"}`;

  const response = await fetch(dist.tarball, options);
  if (!response.ok) return pendingResponse(response);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.equals(expected)) throw new Error(`${spec} public tarball differs from npm pack`);
}

async function pendingResponse(response) {
  await response.body?.cancel();
  const reason = `HTTP ${response.status} for ${response.url}`;
  if (![404, 429].includes(response.status) && response.status < 500) throw new Error(reason);
  return reason;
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
