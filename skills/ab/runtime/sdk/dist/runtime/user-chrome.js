import { execFile } from "node:child_process";
import { get } from "node:http";
import { readlink, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import { ABError } from "../errors/index.js";
import { resolveRuntimeBinary } from "./native.js";
const exec = promisify(execFile);
const stage = "sdk.chrome.discover";
const linuxChromeExecutable = "/opt/google/chrome/chrome";
export function regularChromeProfileDirectory() {
    return process.platform === "linux"
        ? join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "google-chrome")
        : join(homedir(), "Library", "Application Support", "Google", "Chrome");
}
const enableDebugging = "Open chrome://inspect/#remote-debugging in your existing Chrome and enable remote debugging, then connect again. AB will not start another Chrome.";
async function run(file, args, options, deadline, allowEmpty = false) {
    options.signal?.throwIfAborted();
    try {
        const { stdout } = await exec(file, args, {
            timeout: Math.max(1, deadline - Date.now()),
            maxBuffer: 4 * 1024 * 1024,
            ...(options.signal ? { signal: options.signal } : {}),
        });
        return stdout;
    }
    catch (error) {
        options.signal?.throwIfAborted();
        const result = error;
        // lsof reports no matching descriptors with exit status 1 and empty output.
        if (allowEmpty && result.code === 1 && !result.stdout && !result.stderr)
            return "";
        throw new ABError({ kind: "user_chrome_discovery_failed", stage,
            message: `Cannot inspect running Chrome with ${file}. Check that this host permits local process inspection. Do not restart Chrome to bypass discovery.`,
            details: { tool: file, code: result.code, stderr: result.stderr?.trim().slice(0, 1_024) } });
    }
}
/** @internal Inspect OS argv and directory identity, never profile file contents. */
export async function inspectChromeProfile(pid, options = {}) {
    const deadline = Date.now() + (options.timeoutMs ?? 5_000);
    return inspectChromeProfileArgv(pid, await readProcessArgv(pid, options, deadline), options, deadline);
}
async function readProcessArgv(pid, options, deadline) {
    const binary = await resolveRuntimeBinary();
    return JSON.parse(await run(binary, ["--process-argv", String(pid)], options, deadline));
}
/** @internal Linux Chrome may replace its real argv with a single process title. */
export function isLinuxChromeSubprocess(argv, parentIsChrome) {
    if (argv.slice(1).some((arg) => arg === "--type" || arg.startsWith("--type=")))
        return true;
    const titlePrefix = `${linuxChromeExecutable} `;
    // The overwritten argv storage can also include trailing NUL padding.
    if (argv[0]?.startsWith(titlePrefix)) {
        const title = argv[0].slice(titlePrefix.length);
        // A Chrome parent corroborates a rewritten child title. An orphan can still
        // be identified when its title begins with Chrome's subprocess switch.
        if (parentIsChrome || /^--type(?:=|\s|$)/.test(title))
            return true;
        // We cannot reconstruct the original arguments or establish profile identity.
        throw failure("user_chrome_discovery_failed", "Chrome has a rewritten process title without reliable argument boundaries; its profile identity cannot be established.");
    }
    return false;
}
async function inspectChromeProfileArgv(pid, argv, options, deadline) {
    let userDataDir = null;
    for (let index = 1; index < argv.length; index++) {
        const arg = argv[index];
        if (arg === "--")
            break;
        if (arg !== "--user-data-dir" && !arg.startsWith("--user-data-dir="))
            continue;
        if (userDataDir !== null)
            throw failure("user_chrome_discovery_failed", `Chrome pid ${pid} has repeated --user-data-dir switches; its profile identity is ambiguous. Do not restart Chrome to bypass discovery.`);
        const value = arg === "--user-data-dir" ? argv[++index] : arg.slice("--user-data-dir=".length);
        if (!value || value.startsWith("--"))
            throw failure("user_chrome_discovery_failed", `Chrome pid ${pid} has no usable --user-data-dir value.`);
        userDataDir = value;
    }
    if (userDataDir === null)
        return { kind: "default", userDataDir: null };
    if (!isAbsolute(userDataDir)) {
        const cwd = process.platform === "linux"
            ? await realpath(`/proc/${pid}/cwd`).catch(() => null)
            : (await run("/usr/sbin/lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], options, deadline))
                .split("\n").find((line) => line.startsWith("n/"))?.slice(1);
        if (!cwd)
            throw failure("user_chrome_discovery_failed", `Cannot resolve Chrome pid ${pid}'s relative user-data directory.`);
        userDataDir = resolve(cwd, userDataDir);
    }
    try {
        const [actual, regular] = await Promise.all([
            realpath(userDataDir),
            realpath(regularChromeProfileDirectory()).catch((error) => {
                // A never-created regular profile cannot be the existing custom directory.
                if (error.code === "ENOENT")
                    return null;
                throw error;
            }),
        ]);
        return { kind: actual === regular ? "default" : "custom", userDataDir: actual };
    }
    catch (error) {
        options.signal?.throwIfAborted();
        throw new ABError({ kind: "user_chrome_discovery_failed", stage,
            message: `Cannot establish the user-data directory identity for Chrome pid ${pid}. Do not restart Chrome or request protected profile access to bypass discovery.`,
            details: { pid, userDataDir, code: error.code } });
    }
}
/** Resolves the current user's regular Google Chrome, excluding AB/custom profiles. */
export async function discoverUserChrome(options = {}) {
    if (!["darwin", "linux"].includes(process.platform)) {
        throw failure("user_chrome_unsupported", "Automatic user Chrome connection currently supports macOS and Linux.");
    }
    const deadline = Date.now() + (options.timeoutMs ?? 5_000);
    const processes = await run("/bin/ps", ["-axo", "pid=,ppid=,uid=,comm="], options, deadline);
    const chromeProcesses = new Map();
    const candidates = [];
    const excluded = [];
    for (const line of processes.split("\n")) {
        const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/.exec(line);
        if (!match || Number(match[3]) !== process.getuid?.())
            continue;
        const pid = Number(match[1]);
        if (process.platform === "linux") {
            if (match[4] !== "chrome")
                continue;
            // Match only the stable Google Chrome executable; do not infer identity from argv text.
            const executable = await readlink(`/proc/${pid}/exe`).catch(() => null);
            if (executable !== linuxChromeExecutable)
                continue;
        }
        else if (!match[4]?.endsWith("/Google Chrome.app/Contents/MacOS/Google Chrome"))
            continue;
        chromeProcesses.set(pid, Number(match[2]));
    }
    for (const [pid, ppid] of chromeProcesses) {
        options.signal?.throwIfAborted();
        const argv = await readProcessArgv(pid, options, deadline);
        if (process.platform === "linux" && isLinuxChromeSubprocess(argv, chromeProcesses.has(ppid)))
            continue;
        const profile = await inspectChromeProfileArgv(pid, argv, options, deadline);
        if (profile.kind === "default")
            candidates.push(pid);
        else
            excluded.push({ pid, userDataDir: profile.userDataDir });
    }
    if (candidates.length === 0) {
        if (excluded.length > 0) {
            throw new ABError({ kind: "user_chrome_profile_excluded", stage,
                message: "Google Chrome is running, but only AB-managed or custom user-data directories were found. AB did not select them. Open your regular Chrome if you want to connect to it. Do not restart or reconfigure running Chrome to bypass discovery.",
                details: { excluded } });
        }
        throw failure("user_chrome_not_running", "No Google Chrome main process is running for the current user. Open your regular Chrome yourself, then connect again. AB will not launch it.");
    }
    if (candidates.length !== 1) {
        throw failure("user_chrome_ambiguous", "More than one regular Google Chrome process is running. Keep the intended Chrome instance open and close the other instance before connecting.");
    }
    const pid = candidates[0];
    const addresses = process.platform === "linux"
        ? [...new Set((await run("ss", ["-H", "-ltnp"], options, deadline)).split("\n")
                .filter((line) => new RegExp(`\\bpid=${pid},`).test(line))
                .map((line) => line.trim().split(/\s+/)[3] ?? "")
                .filter((address) => /^(?:127\.0\.0\.1|\[::1\]):\d+$/.test(address)))]
        : [...new Set((await run("/usr/sbin/lsof", ["-nP", "-a", "-p", String(pid), "-iTCP", "-sTCP:LISTEN", "-Fn"], options, deadline, true)).split("\n")
                .filter((line) => /^n(?:127\.0\.0\.1|\[::1\]):\d+$/.test(line))
                .map((line) => line.slice(1)))];
    if (addresses.length === 0)
        throw failure("user_chrome_debugging_disabled", enableDebugging);
    // One port may have both IPv4 and IPv6 sockets; they identify one server.
    const ports = new Set(addresses.map((address) => address.slice(address.lastIndexOf(":") + 1)));
    if (ports.size !== 1) {
        throw failure("user_chrome_ambiguous", "Chrome has multiple local listening ports, so AB cannot identify one debugging server safely. Check chrome://inspect/#remote-debugging in the intended Chrome.");
    }
    const address = addresses.find((value) => value.startsWith("127.0.0.1:")) ?? addresses[0];
    const webSocketUrl = await discoverEndpoint(address, Math.max(1, deadline - Date.now()), options.signal);
    // Process identity and its listening socket are checked before any connection request.
    console.error(`[ab.chrome] source=user pid=${pid} mode=${new URL(webSocketUrl).pathname === "/devtools/browser" ? "approval" : "remote-debugging"}`);
    return { kind: "external", webSocketUrl };
}
function discoverEndpoint(address, timeoutMs, signal) {
    return new Promise((resolve, reject) => {
        const request = get(`http://${address}/json/version`, {
            agent: false,
            ...(signal ? { signal } : {}),
        }, (response) => {
            // Chrome's approval-only server deliberately hides all /json endpoints.
            // Its browser endpoint has no GUID; the WebSocket upgrade asks for consent.
            if (response.statusCode === 404) {
                response.resume();
                resolve(`ws://${address}/devtools/browser`);
                return;
            }
            if (response.statusCode !== 200) {
                response.resume();
                reject(failure("user_chrome_discovery_failed", `Chrome debugging discovery returned HTTP ${response.statusCode}. ${enableDebugging}`));
                return;
            }
            let body = "";
            response.setEncoding("utf8");
            response.on("data", (chunk) => {
                body += chunk;
                if (body.length > 64 * 1024)
                    request.destroy(new Error("Chrome version response is too large"));
            });
            response.on("error", reject);
            response.on("end", () => {
                try {
                    const value = JSON.parse(body);
                    if (typeof value.webSocketDebuggerUrl !== "string")
                        throw new Error("missing browser endpoint");
                    const endpoint = new URL(value.webSocketDebuggerUrl);
                    const local = new URL(`ws://${address}`);
                    if (endpoint.protocol !== "ws:" || endpoint.port !== local.port
                        || ![local.hostname, "localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname)
                        || !endpoint.pathname.startsWith("/devtools/browser/"))
                        throw new Error("invalid browser endpoint");
                    // Keep the address whose listener was actually attributed to Chrome.
                    resolve(`ws://${address}${endpoint.pathname}`);
                }
                catch {
                    reject(failure("user_chrome_discovery_failed", `Chrome did not expose a valid browser debugging endpoint. ${enableDebugging}`));
                }
            });
        });
        const timer = setTimeout(() => request.destroy(new Error("Chrome discovery timed out")), timeoutMs);
        request.on("close", () => clearTimeout(timer));
        request.on("error", (error) => reject(signal?.aborted ? signal.reason
            : failure("user_chrome_discovery_failed", `Cannot reach Chrome's local debugging server: ${error.message}. ${enableDebugging}`)));
    });
}
function failure(kind, message) {
    return new ABError({ kind, stage, message });
}
/** Keeps known consent failures actionable without hiding unrelated runtime errors. */
export function userChromeConnectionError(error) {
    if (!(error instanceof ABError))
        return error;
    if (error.stage === "session.connect" && /403 Forbidden/.test(error.message)) {
        return new ABError({ kind: "user_chrome_permission_denied", stage: "sdk.chrome.connect",
            message: "Chrome rejected the debugging connection. Allow the connection in Chrome when you choose to connect again.", details: error });
    }
    if (error.kind === "daemon_start_timeout" || (error.kind === "timeout" && error.stage === "handshake.wait")) {
        return new ABError({ kind: "user_chrome_connection_timeout", stage: "sdk.chrome.connect",
            message: "Chrome connection did not complete before the deadline. Check Chrome for an 'Allow remote debugging?' prompt and allow this connection; do not repeatedly reconnect while a prompt is pending.", details: error });
    }
    return error;
}
//# sourceMappingURL=user-chrome.js.map