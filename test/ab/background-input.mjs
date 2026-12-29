import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

// Exercise the same packaged Agent calls on isolated CI Chrome and opt-in personal Chrome.
export async function verifyBackgroundInput(browser) {
  const taskTab = await browser.tabs.open("data:text/html;charset=utf-8," + encodeURIComponent(`<!doctype html>
      <title>AB background input check</title>
      <button>Verify connection</button><output></output>
      <label>Message <input autocomplete="off"></label>
      <div role="region" aria-label="Results" style="width:240px;height:90px;overflow:auto">
        <div style="height:900px">Scroll here</div>
      </div>
      <script>
        const visibility = [document.visibilityState];
        document.onvisibilitychange = () => visibility.push(document.visibilityState);
        const events = [];
        for (const type of ["click", "input", "keydown", "wheel"]) {
          document.addEventListener(type, e => events.push({type, trusted: e.isTrusted}), true);
        }
        document.querySelector("button").onclick = () => {
          document.querySelector("output").textContent = "Connection verified";
        };
        window.readInput = () => ({
          visibility, events, value: document.querySelector("input").value,
          scrollTop: document.querySelector("[role=region]").scrollTop,
        });
      </script>`));
  try {
    assert.equal(taskTab.active, false, "opening the check tab must not select it");
    await browser.documentation("evaluate");
    // Chrome's debugging infobar can resize the viewport. Use the host clock
    // because a hidden tab can suspend its own animation frames.
    const deadline = performance.now() + 5_000;
    let size;
    let changedAt = performance.now();
    for (;;) {
      assert(performance.now() < deadline, "Chrome viewport did not settle");
      const current = await taskTab.dev.evaluate(() => [innerWidth, innerHeight, devicePixelRatio].join(":"));
      if (current !== size) { size = current; changedAt = performance.now(); }
      if (performance.now() - changedAt >= 200) break;
      await delay(50);
    }
    const baseline = await taskTab.ax.write("state");
    const button = baseline.refs().find(ref => ref.role === "button" && ref.name === "Verify connection");
    assert(button, baseline.text);
    const options = { timeoutMs: 5_000 };
    const click = await taskTab.ax.click(button.id, options);
    const field = taskTab.playwright.getByRole("textbox", { name: "Message", exact: true });
    await field.fill("后台", options);
    await field.type("ab", options);
    await field.press("Backspace", options);
    const results = taskTab.playwright.getByRole("region", { name: "Results", exact: true });
    const scroll = await results.wheel(0, 160, options);
    const firstScroll = await taskTab.dev.evaluate(() => window.readInput().scrollTop);
    assert(firstScroll > 0, "the first wheel must move the intended scroll container");
    await results.wheel(0, 120, options);
    const input = await taskTab.dev.evaluate(() => window.readInput());
    console.log(JSON.stringify({ input, firstScroll, clickMs: click.timing.durationMs, wheelMs: scroll.timing.durationMs }));
    assert.deepEqual(input.visibility, ["hidden"], "the check tab must stay hidden for the entire action sequence");
    assert(input.events.every(event => event.trusted), "input must come from the browser");
    assert.equal(input.events.filter(event => event.type === "click").length, 1);
    assert.equal(input.events.filter(event => event.type === "wheel").length, 2);
    assert(input.events.some(event => event.type === "input"));
    assert(input.events.some(event => event.type === "keydown"));
    assert.equal(input.value, "后台a");
    assert(input.scrollTop > firstScroll, "the second wheel must continue scrolling");
    const state = await taskTab.ax.write("state");
    assert.match(state.text, /Connection verified/);
    await taskTab.ax.dispose();
    return input;
  } finally {
    await taskTab.close();
  }
}
