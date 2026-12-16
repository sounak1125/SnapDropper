const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const assert = require("node:assert/strict");
const path = require("node:path");
const ext = path.resolve(__dirname, "../extension");

(async () => {
  const ctx = await chromium.launchPersistentContext("", {
    headless: true, channel: "chromium", executablePath: process.env.TEST_CHROMIUM,
    args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext]
  });
  try {
    ctx.setDefaultTimeout(5000);
    const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
    const base = worker.url().replace("worker.js", "");
    await ctx.route(/^https?:/, route => route.request().resourceType() === "document"
      ? route.fulfill({ contentType: "text/html", body: "<title>Sample</title><button>Play</button>" })
      : route.abort());
    await worker.evaluate(() => {
      globalThis.lookups = [];
      chrome.runtime.connectNative = () => {
        let emit;
        return {
          onMessage: { addListener: fn => emit = fn }, onDisconnect: { addListener() {} },
          postMessage(request) {
            if (request.type === "download") {
              globalThis.sent = request;
              emit({type:"progress", stage:"Downloading audio", percent:16});
            }
            if (request.type !== "inspect") return;
            lookups.push(request.id);
            const ready = () => emit({type:"ready", video:{
              id: request.id, title: request.id, duration: 120, supportsTrim: true,
              qualities:[{resolution:720, width:1280, height:720, fps:30}]
            }});
            if (lookups.length === 1) globalThis.finish = ready;
            else ready();
          },
          disconnect() {}
        };
      };
    });
    const a = await ctx.newPage(), b = await ctx.newPage();
    const url = "https://www.youtube.com/watch?v=aaaaaaaaaaa";
    await a.goto(url);
    await b.goto("https://www.youtube.com/shorts/bbbbbbbbbbb");
    const tab = await worker.evaluate(async url => (await chrome.tabs.query({})).find(t => t.url === url), url);
    async function popup() {
      const page = await ctx.newPage();
      await page.addInitScript(tab => { chrome.tabs.query = async () => [tab]; }, tab);
      await page.goto(base + "popup.html");
      return page;
    }
    const first = await popup();
    for (let i = 0; !await worker.evaluate(() => !!globalThis.finish); i++) {
      assert(i < 50, "The initial format lookup did not start");
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    await first.close();
    await worker.evaluate(() => globalThis.finish());
    const second = await popup();
    await second.locator("#audio").click();
    await second.locator("#trim").click();
    await second.locator("#start").fill("12.5");
    await Promise.all([second.waitForEvent("close"), second.locator("#pin").click()]);
    await a.bringToFront();
    const sidePanels = () => worker.evaluate(() => chrome.runtime.getContexts({contextTypes:["SIDE_PANEL"]}));
    for (let i = 0; !(await sidePanels()).some(c => c.documentUrl === base + "panel.html"); i++) {
      assert(i < 50, "Chrome did not open the side panel");
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    console.log("PASS: closing during inspection and opening the Chrome side panel with Pin");

    // Chrome's side panel is outside the page target list. Exercise its actual
    // markup in an additional tab with real activation and navigation events.
    const panel = await ctx.newPage();
    await panel.goto(base + "panel.html");
    const editor = panel.frameLocator("iframe");
    await editor.locator("body.panel").waitFor();
    await a.bringToFront();
    async function check(id, audio, start) {
      await editor.locator("#title").getByText(id, {exact:true}).waitFor();
      await editor.locator("#options").waitFor();
      assert.equal(await editor.locator("#audio").getAttribute("aria-pressed"), String(audio));
      assert.equal(await editor.locator("#editor").isVisible(), Boolean(start));
      if (start) assert.equal(await editor.locator("#start").inputValue(), start);
    }
    await check("aaaaaaaaaaa", true, "00:12.5");
    const draft = await worker.evaluate(async () =>
      new Map((await chrome.storage.session.get("sessions")).sessions).get("aaaaaaaaaaa").draft);
    assert.deepEqual(draft, {format:"mp3", resolution:720, trim:true, start:"00:12.5", end:"02:00"});
    await a.locator("button").click();
    await b.bringToFront();
    await check("bbbbbbbbbbb", false);
    await a.bringToFront();
    await check("aaaaaaaaaaa", true, "00:12.5");
    await a.evaluate(() => history.pushState({}, "", "/watch?v=ccccccccccc"));
    await check("ccccccccccc", false);
    await a.goBack();
    await check("aaaaaaaaaaa", true, "00:12.5");
    assert.deepEqual(await worker.evaluate(() => lookups), ["aaaaaaaaaaa","bbbbbbbbbbb","ccccccccccc"]);
    console.log("PASS: independent drafts across tab switches and same-tab navigation");
    await editor.locator("#save").click();
    await editor.getByText("16%").waitFor();
    const sent = await worker.evaluate(() => globalThis.sent);
    assert.equal(sent.format, "mp3");
    assert.deepEqual(sent.trim, {startMs:12500, endMs:120000});
    assert.equal(await worker.evaluate(() => lookups.length), 4);
    console.log("PASS: expired helper rechecks formats before downloading the original selection");
    await editor.locator("#pin").click();
    for (let i = 0; (await sidePanels()).length; i++) {
      assert(i < 50, "Unpin did not close the panel");
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    console.log("PASS: Unpin closes the Chrome side panel");
  } finally { await ctx.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
