# AB

`@hanger-source/ab` is the Node.js ESM SDK for AB's persistent local Chrome runtime.

```js
import { connect } from "@hanger-source/ab/agent";

const browser = await connect();
const tabs = await browser.tabs.list();
const tab = tabs[0]
  ? await browser.tabs.acquire(tabs[0].id)
  : await browser.tabs.open("https://example.com/");
const state = await tab.ax.write("state");
await tab.playwright.getByRole("button", { name: "Continue", exact: true }).click();
```

Import `@hanger-source/ab` for the explicit Core SDK and `@hanger-source/ab/agent` for Agent presentation and short-ref ergonomics. Both use the same version-matched Rust runtime. To connect the current user's running regular Google Chrome on macOS without an address:

```js
const browser = await connect({ provider: { kind: "user" }, timeoutMs: 60_000 });
```

Enable remote debugging in Chrome 144+ at `chrome://inspect/#remote-debugging` and allow Chrome's connection prompt. AB excludes its managed and custom-profile instances; absent or ambiguous debugging listeners fail explicitly. The default managed provider owns AB's fixed Chrome profile; an explicit external provider connects a caller-supplied browser-level DevTools WebSocket endpoint:

```js
const browser = await connect({
  provider: { kind: "external", webSocketUrl },
});
```

External tab discovery does not attach every user tab. Acquire the exact target before page observation or mutation; disconnect detaches acquired sessions without closing user tabs or Chrome. The package does not require Playwright, an extension, a lifecycle CLI, or an API key.

`tabs.open()` creates an owned background tab. Acquire an existing tab with `tabs.acquire()` before mutating it. Clicking, typing and scrolling target that tab without activating it. Only call `tab.activate()` when the user requests it. Chrome can select a popup opened by the site. Use Agent `tab.expectPopup(() => action())` or Core `watchPopups()` to observe it.

The repository uses Bun for development and packaging. Published consumers use Node.js 20 or newer.
