import { cp, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const skillRuntime = resolve(root, "skills/ab/runtime");
const sdkSource = resolve(root, "sdk/ts");
const sdkDestination = resolve(skillRuntime, "sdk");
const platform = `${process.platform}-${process.arch}`;
if (!["darwin-arm64", "linux-x64"].includes(platform)) throw new Error(`Unsupported runtime platform: ${platform}`);
const nativeSource = resolve(root, "sdk/native", platform);
const nativeDestination = resolve(skillRuntime, "native", platform);

await requirePath(resolve(sdkSource, "dist/agent/index.js"), "SDK build");
await requirePath(resolve(sdkSource, "docs/core.md"), "Agent documentation build");
await requirePath(resolve(nativeSource, "bin/ab-runtime"), "native runtime package");

await mkdir(sdkDestination, { recursive: true });
await mkdir(nativeDestination, { recursive: true });
await cp(resolve(sdkSource, "dist"), resolve(sdkDestination, "dist"), {
  recursive: true,
  force: true,
});
await cp(resolve(sdkSource, "docs"), resolve(sdkDestination, "docs"), {
  recursive: true,
  force: true,
});
for (const name of ["package.json", "README.md", "LICENSE"]) {
  await cp(resolve(sdkSource, name), resolve(sdkDestination, name), { force: true });
}
for (const name of ["package.json", "README.md", "LICENSE", "THIRD_PARTY_NOTICES.md"]) {
  await cp(resolve(nativeSource, name), resolve(nativeDestination, name), {
    recursive: true,
    force: true,
  });
}
await mkdir(resolve(nativeDestination, "bin"), { recursive: true });
const stagedBinary = resolve(nativeDestination, "bin", `.ab-runtime-${process.pid}`);
await cp(resolve(nativeSource, "bin/ab-runtime"), stagedBinary);
await rename(stagedBinary, resolve(nativeDestination, "bin/ab-runtime"));

const sdkPackage = JSON.parse(await readFile(resolve(sdkSource, "package.json"), "utf8"));
const nativePackage = JSON.parse(await readFile(resolve(nativeSource, "package.json"), "utf8"));
const generatedProtocol = await import(
  new URL("../sdk/ts/dist/protocol/generated/protocol-v3.js", import.meta.url)
);
const nativeBinary = resolve(nativeSource, "bin/ab-runtime");
const nativeBytes = await readFile(nativeBinary);
const embeddedBuildIds = [...new Set(
  nativeBytes
    .toString("latin1")
    .match(/ab-runtime@[0-9]+\.[0-9]+\.[0-9]+(?:-(?:alpha|beta|rc)\.[0-9]+)?\+[0-9a-f]{16}/g) ?? [],
)];
if (embeddedBuildIds.length !== 1 || embeddedBuildIds[0] !== generatedProtocol.BUILD_ID) {
  throw new Error(
    `AB package identity mismatch: native=${JSON.stringify(embeddedBuildIds)} sdk=${JSON.stringify(generatedProtocol.BUILD_ID)}`,
  );
}
if (nativePackage.version !== generatedProtocol.SDK_VERSION || sdkPackage.version !== generatedProtocol.SDK_VERSION) {
  throw new Error(
    `AB package version mismatch: native=${nativePackage.version} sdk=${sdkPackage.version} protocol=${generatedProtocol.SDK_VERSION}`,
  );
}
const natives = {};
for (const target of ["darwin-arm64", "linux-x64"]) {
  const targetDirectory = resolve(skillRuntime, "native", target);
  const builtDirectory = resolve(root, "sdk/native", target);
  const builtBinary = await readFile(resolve(builtDirectory, "bin/ab-runtime")).catch((cause) => {
    if (cause.code !== "ENOENT") throw cause;
    return null;
  });
  if (target !== platform && builtBinary?.includes(Buffer.from(generatedProtocol.BUILD_ID))) {
    await mkdir(resolve(targetDirectory, "bin"), { recursive: true });
    for (const name of ["package.json", "README.md", "LICENSE", "THIRD_PARTY_NOTICES.md"]) {
      await cp(resolve(builtDirectory, name), resolve(targetDirectory, name), { force: true });
    }
    const staged = resolve(targetDirectory, "bin", `.ab-runtime-${process.pid}`);
    await cp(resolve(builtDirectory, "bin/ab-runtime"), staged);
    await rename(staged, resolve(targetDirectory, "bin/ab-runtime"));
  }
  const metadata = JSON.parse(await readFile(resolve(targetDirectory, "package.json"), "utf8").catch(() => "null"));
  if (!metadata) throw new Error(`AB Skill is missing the ${target} runtime; build or download both platform binaries`);
  const binary = await readFile(resolve(targetDirectory, "bin/ab-runtime"));
  if (metadata.version !== generatedProtocol.SDK_VERSION || !binary.includes(Buffer.from(generatedProtocol.BUILD_ID))) {
    throw new Error(`AB Skill contains a stale ${target} runtime; rebuild it for ${generatedProtocol.SDK_VERSION}`);
  }
  natives[target] = { name: metadata.name, version: metadata.version, platform: target };
}
await writeFile(resolve(skillRuntime, "manifest.json"), `${JSON.stringify({
  format: 2,
  protocolVersion: generatedProtocol.PROTOCOL_VERSION,
  buildId: generatedProtocol.BUILD_ID,
  sdk: { name: sdkPackage.name, version: sdkPackage.version },
  natives,
}, null, 2)}\n`);

console.log(`packaged self-contained AB Skill runtime at ${skillRuntime}`);

async function requirePath(path, label) {
  await stat(path).catch((cause) => {
    throw new Error(`${label} is missing at ${path}`, { cause });
  });
}
