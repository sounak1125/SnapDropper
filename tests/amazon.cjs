const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const live = process.env.LIVE_AMAZON === "1";
const url = "https://www.amazon.in/Cookwell-Air-Fryer-Through-Window/dp/B0DGXFZXFG";

(async () => {
  const ext = fs.mkdtempSync(path.join(os.tmpdir(), "snapdropper-amazon-"));
  let ctx;
  try {
    fs.cpSync(path.resolve(__dirname, "../extension"), ext, { recursive:true });
    const manifestPath = path.join(ext, "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    // Simulate Chrome's activeTab grant only in the test copy.
    manifest.host_permissions.push("https://www.amazon.in/*");
    fs.writeFileSync(manifestPath, JSON.stringify(manifest));
    ctx = await chromium.launchPersistentContext("", {
      headless:true, channel:"chromium", executablePath:process.env.TEST_CHROMIUM,
      viewport:{width:352,height:600},
      args:["--disable-extensions-except=" + ext, "--load-extension=" + ext]
    });
    ctx.setDefaultTimeout(live ? 65000 : 5000);
    const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
    const source = await ctx.newPage();
    const cdn = "https://m.media-amazon.com/images/";
    const clips = ["First demo", "Second demo"].map((title,i) => ({
      title, videoURL:cdn+"S/"+i+"/default.hls.m3u8", videoImageUrlUnchanged:cdn+"I/p"+i+".jpg",
      formattedDuration:i ? "1:04" : "0:58"
    }));
    const review = { initialVideo:{shareUrl:cdn+"S/review/default.hls.m3u8"} };
    const fixture = '<div data-video-items="invalid"></div><div data-video-items=\'' +
      JSON.stringify([...clips, clips[1], {videoURL:"https://example.org/other.mp4"}]) +
      '\'></div><div data-hook="reviewVideo" data-widget-model=\'' + JSON.stringify(review) +
      '\'></div><video poster="' + cdn + 'I/p1._SY500_.jpg"></video>';
    await ctx.route(/^https?:/, route => {
      if (route.request().resourceType() !== "document") return route.abort();
      return live ? route.continue() : route.fulfill({contentType:"text/html",body:fixture});
    });
    await source.goto(url, {waitUntil:"domcontentloaded"});
    const tab = await worker.evaluate(async url => (await chrome.tabs.query({})).find(t=>t.url===url),url);
    if (!live) await worker.evaluate(() => {
      globalThis.requests = [];
      chrome.runtime.connectNative = () => {
        let emit;
        return {
          onMessage:{addListener:fn=>emit=fn}, onDisconnect:{addListener(){}}, disconnect(){},
          postMessage(req) {
            if (req.type !== "inspect") return;
            requests.push(req.url);
            emit({type:"ready",video:{id:req.id,title:req.amazonTitle,duration:65,supportsTrim:true,
              qualities:[{resolution:720,width:1280,height:720,fps:30}]}});
          }
        };
      };
    });
    async function open() {
      const page = await ctx.newPage();
      await page.addInitScript(tab=>{chrome.tabs.query=async()=>[tab]},tab);
      await page.goto(worker.url().replace("worker.js","popup.html"));
      return page;
    }
    let page = await open();
    async function checkReady() {
      await page.locator("#options:visible, #retry:visible, #checkPage:visible").first().waitFor();
      assert(await page.locator("#options").isVisible(),await page.locator("body").innerText());
      assert(await page.locator("#amazonVideo").isVisible());
      console.log("PASS:",await page.locator("#title").textContent(),await page.locator("#quality option").allTextContents());
    }
    await checkReady();
    const picker = () => page.locator("#amazonVideo");
    const entries = await picker().locator("option").allTextContents();
    if (live) {
      console.log("Available videos:", entries);
      assert(entries.length >= 2);
      for (let i = 1; i < entries.length; i++) {
        await picker().selectOption({index:i});
        await checkReady();
      }
      return;
    }
    assert.equal(entries.length,3);
    assert.equal(await picker().inputValue(),"/images/S/1/default.hls.m3u8");
    await picker().selectOption({index:2});
    await checkReady();
    await page.locator("#trim").click();
    await page.locator("#start").fill("00:07");
    assert(await page.locator("body").evaluate(b=>b.scrollHeight<=600 && b.scrollWidth<=352));
    await page.close();
    page = await open();
    await checkReady();
    assert.equal(await picker().inputValue(),"/images/S/review/default.hls.m3u8");
    assert.equal(await page.locator("#start").inputValue(),"00:07");
    await picker().selectOption({index:0});
    await checkReady();
    assert(await page.locator("#editor").isHidden());
    assert.deepEqual(await worker.evaluate(()=>requests),[clips[1].videoURL,review.initialVideo.shareUrl,clips[0].videoURL]);
    console.log("PASS: active poster, deduplication, review selection, reopen and separate edits");
  } finally {
    await ctx?.close();
    fs.rmSync(ext,{recursive:true,force:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1});
