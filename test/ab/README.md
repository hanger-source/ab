# AB live integration suite

These files are standalone real-Chrome processes, not `bun test` unit files. Run the default suite with:

```bash
bun run test:ab
```

The runner gives every case a separate runtime socket and data/profile directory, packages no fake browser, stops after the first failed boundary, and reports the retained temporary root for diagnosis.

Those isolated cases run Chrome headless by default. The installed Agent Skill does not set `AB_HEADLESS` and still owns a visible persistent-profile Chrome. A case that tests native-window behavior declares `headless: false`; the dialog lifecycle case already does so.

The default suite covers daemon/profile reuse, Node package and installed Skill client, profile locking, same-process frames and OOPIFs, dynamic Resource sessions, CDP session/domain ownership, observation/action identity, Locator semantics, cancellation, cross-tab scheduling, multi-tab HAR capture, and every retained complex scenario under `scenarios/`.

`scenarios/` is additive regression memory for distinct real Agent interaction shapes. Each scenario has its own fixture, runtime case, origin, pressure dimensions, and implementation-independent invariants; see `scenarios/README.md`.

Two cases are intentionally explicit rather than hidden inside the default green run:

```bash
bun test/ab/live-suite.ts --case dialog
bun test/ab/live-suite.ts --case version-handover
```

`dialog` remains a known headed-Chrome modal lifecycle failure: the existing reproduction can stop at the native modal. The runner terminates it after 15 seconds and reports failure; it must not be described as passed or allowed to block unrelated cases indefinitely.

`version-handover` requires `AB_OLD_RUNTIME_BINARY` and `AB_OLD_BUILD_ID` so it can prove an actual old-to-current handover. A second copy of the current binary is not valid evidence.

Passing this suite is runtime evidence only. It does not replace MiniWoB++, WebArena-Verified Hard, VisualWebArena, or the final unfamiliar-Agent-only-Skill acceptance.

`bun run test:ab:skill-bootstrap` removes executable bits from the current platform's packaged runtime, imports the Skill client in a fresh Node process, and executes that same runtime to verify its build identity. It restores the original permissions afterward and never launches Chrome. This filesystem and process boundary check runs in `verify:ci`.

## Running personal Chrome

`bun run test:ab:chrome-discovery` exercises native OS argument inspection and profile directory classification using controlled child processes. It checks argument boundaries, custom directories, relative paths, and (when a regular profile exists on the host) explicit default paths and symlink identity. It never starts or reconfigures personal Chrome and runs in `verify:ci`. Temporary directories are retained for diagnosis.

This opt-in experiment uses the packaged Skill client and the current user's existing regular Google Chrome. It never launches Chrome and is separate from the isolated managed-browser suite:

```bash
bun run test:ab:user-chrome
```

Chrome may request remote-debugging permission. The experiment lists existing tabs without acquiring them, opens a controlled background page and records visibility changes from page startup. It checks one trusted AX click, text insertion, typing, Backspace and two trusted wheel events that each move a nested scroll container. The isolated `skill-client` case exercises the same page on Linux CI using the checked-in Skill before rebuilding. The personal Chrome experiment also closes its own tab, reconnects from a separate Node process and checks that all original tabs and Chrome process identities survive. Set `AB_SKILL_CLIENT` to the absolute installed `scripts/ab-client.mjs` path to verify an installation.
