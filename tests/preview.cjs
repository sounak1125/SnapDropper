const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// A real media clock with ten seconds of silent PCM. No YouTube/network requests.
function silence() {
  const data = Buffer.alloc(44 + 80000, 128);
  data.write("RIFF", 0);
  data.writeUInt32LE(data.length - 8, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(8000, 24);
  data.writeUInt32LE(8000, 28);
  data.writeUInt16LE(1, 32);
  data.writeUInt16LE(8, 34);
  data.write("data", 36);
  data.writeUInt32LE(80000, 40);
  return "data:audio/wav;base64," + data.toString("base64");
}

async function test() {
  // The popup is opened in a test page rather than via a toolbar click. Give
  // only the disposable test copy access to the intercepted fixture origin.
  const ext = fs.mkdtempSync(path.join(os.tmpdir(), "snapdropper-test-"));
  let ctx;
  try {
    fs.cpSync(path.resolve(__dirname, "../extension"), ext, { recursive: true });
    const manifestPath = path.join(ext, "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    assert.deepEqual(manifest.host_permissions, ["https://*.youtube.com/*", "https://youtu.be/*",
      "https://*.x.com/*", "https://*.twitter.com/*", "https://*.instagram.com/*"]);
    manifest.host_permissions.push("https://example.org/*");
    fs.writeFileSync(manifestPath, JSON.stringify(manifest));
    ctx = await chromium.launchPersistentContext("", {
      headless: true, channel: "chromium", executablePath: process.env.TEST_CHROMIUM,
      viewport: { width: 352, height: 600 },
      args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext]
    });
    ctx.setDefaultTimeout(5000);
    const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
    const base = worker.url().replace("worker.js", "popup.html");
    const source = await ctx.newPage();
    if (!process.env.LIVE_TEST) await ctx.route(/^https?:/, route => route.request().resourceType() === "document"
      ? route.fulfill({ contentType: "text/html", body: '<div id="movie_player"><video muted class="html5-main-video" src="' + silence() + '"></video></div>' })
      : route.abort());
    const url = process.env.FEED_TEST ? "https://x.com/home" : "https://www.youtube.com/watch?v=YE7VzlLtp-4";
    await source.goto(url, {waitUntil:"domcontentloaded", timeout:30000});
    if (process.env.LIVE_TEST) {
      await source.locator("#movie_player video.html5-main-video").waitFor({state:"attached", timeout:20000});
      await source.locator("#movie_player video.html5-main-video").evaluate(v => { v.muted = true; });
      await source.waitForFunction(() => {
        const v = document.querySelector("#movie_player video.html5-main-video");
        return v?.duration > 500 && v.readyState >= 2 && !v.closest(".ad-showing");
      }, null, { timeout: 20000 });
      await source.locator("#movie_player video.html5-main-video").evaluate(v => v.pause());
    }
    await source.waitForFunction(() => document.querySelector("video").readyState >= 2);
    if (process.env.FEED_TEST) {
      await source.evaluate(() => {
        const real = document.querySelector("video");
        const article = document.createElement("article");
        article.innerHTML = '<a href="/sample/status/123"><time>now</time></a>';
        article.append(real.parentElement);
        const hidden = document.createElement("article");
        hidden.innerHTML = '<a href="/other/status/456"><time>earlier</time></a><video style="display:none"></video>';
        document.body.prepend(article, hidden);
      });
    }
    await source.evaluate(() => { document.querySelector("video").currentTime = 7; });
    const tabId = await worker.evaluate(async url => (await chrome.tabs.query({})).find(t => t.url === url).id, url);
    if (process.env.LIVE_TEST) {
      const page = await open();
      await page.locator("#playClip").click();
      await page.waitForFunction(() => document.querySelector("#playText").textContent === "Replay" ||
        !document.querySelector("#playError").hidden, null, {timeout:20000});
      assert(await page.locator("#playError").isHidden(), await page.locator("#playError").textContent());
      const at = await source.locator("#movie_player video.html5-main-video").evaluate(v => v.currentTime);
      assert(Math.abs(at-3.25) < .2, "Unexpected stop at " + at);
      console.log("PASS: live YouTube clip stopped at " + at);
      await page.close();
      return;
    }
    await worker.evaluate(() => {
      chrome.runtime.connectNative = () => {
        let emit;
        return {
          onMessage: { addListener: fn => emit = fn },
          onDisconnect: { addListener() {} },
          postMessage(request) {
            if (request.type === "inspect") globalThis.inspected = request;
            if (request.type === "inspect") emit({ type: "ready", video: {
              id: request.id, title: "Preview test", channel: "Test", duration: 10, supportsTrim: true,
              qualities: [{resolution: 720, width: 1280, height: 720, fps: 30}]
            }});
            if (request.type === "download") globalThis.download = request;
          },
          disconnect() {}
        };
      };
    });
    async function open() {
      const popup = await ctx.newPage();
      await popup.addInitScript(({url, tabId}) => {
        chrome.tabs.query = async () => [{ id: tabId, url }];
      }, {url, tabId});
      await popup.goto(base);
      await popup.locator("#trim").waitFor({timeout:30000});
      if (await popup.locator("#editor").isHidden()) await popup.locator("#trim").click();
      await popup.locator("#start").fill("1.25");
      await popup.locator("#end").fill("2");
      assert(await popup.locator("#playClip").isDisabled());
      await popup.locator("#end").fill("3.25");
      return popup;
    }
    const state = () => source.locator("#movie_player video").evaluate(v => [v.paused, v.currentTime]);
    const restored = () => source.waitForFunction(() => {
      const v = document.querySelector("video");
      return v.paused && Math.abs(v.currentTime - 7) < .01;
    });
    let page = await open();
    if (process.env.FEED_TEST)
      assert.equal(await worker.evaluate(() => globalThis.inspected.url), "https://x.com/sample/status/123");
    const click = () => page.locator("#playClip").click();
    const label = async text => {
      await page.waitForFunction(text => document.querySelector("#playText").textContent === text ||
        !document.querySelector("#playError").hidden, text);
      assert(await page.locator("#playError").isHidden(), await page.locator("#playError").textContent());
    };
    await click();
    await label("Pause");
    await source.waitForFunction(() => document.querySelector("video").currentTime > 1.4);
    await click();
    await label("Resume");
    const [paused, at] = await state();
    assert(paused && at >= 1.25 && at < 3.25);
    if (process.env.PREVIEW) await page.locator("body").screenshot({ path: ".test/preview.png" });
    await click();
    await label("Replay");
    const [stopped, end] = await state();
    assert(stopped && Math.abs(end - 3.25) < .15, "stopped at " + end);
    await click();
    await label("Pause");
    await page.locator("#start").fill("0.500");
    await restored();
    await page.locator("#audio").click();
    await click();
    await label("Pause");
    assert((await state())[1] < 1.25);
    assert.equal(await worker.evaluate(() => globalThis.download), undefined);
    await page.close();
    await restored();
    console.log("PASS: MP4 and MP3 preview, pause/resume, stop, replay, range edit and popup close restoration");

    await source.evaluate(() => document.querySelector("video").play());
    page = await open();
    await click();
    await label("Pause");
    await page.locator("#trim").click();
    await source.waitForFunction(() => {
      const player = document.querySelector("video");
      return !player.paused && player.currentTime >= 7;
    });
    await page.close();
    await source.evaluate(() => {
      const player = document.querySelector("video");
      player.pause();
      player.currentTime = 7;
    });
    console.log("PASS: turning off Trim restores prior playing state");

    page = await open();
    await source.evaluate(() => document.querySelector("#movie_player").classList.add("ad-showing"));
    await click();
    await page.locator("#playError").waitFor();
    assert.match(await page.locator("#playError").innerText(), /ad to finish/);
    await restored();
    await source.evaluate(() => document.querySelector("#movie_player").classList.remove("ad-showing"));
    await click();
    await label("Pause");
    await page.locator("#save").click();
    await restored();
    assert.deepEqual(await worker.evaluate(() => globalThis.download.trim), {startMs:1250, endMs:3250});
    console.log("PASS: ad guard and download handoff with exact selection");
  } finally {
    await ctx?.close();
    fs.rmSync(ext, { recursive: true, force: true });
  }
}
test().catch(err => { console.error(err); process.exitCode = 1; });
