const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const assert = require("node:assert/strict");
const path = require("node:path");
const ext = path.resolve(__dirname, "../extension");
const base = "chrome-extension://hcabdiipdgbmoghdcagmgdkbfpjmndkp/";
(async () => {
  const ctx = await chromium.launchPersistentContext("", {
    headless: true, channel: "chromium", executablePath: process.env.TEST_CHROMIUM,
    viewport: { width: 352, height: 600 }, deviceScaleFactor: Number(process.env.TEST_SCALE || 1),
    args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext]
  });
  try {
    const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
    assert.equal(worker.url(), base + "worker.js");
    async function popup(url) {
      const page = await ctx.newPage();
      page.on("pageerror", error => console.error(error));
      // Emulate just the active tab grant when opening the popup as a standalone test page.
      if (url) await page.addInitScript(url => {
        chrome.tabs.query = async () => [{ id: 1, url }];
      }, url);
      await page.goto(base + "popup.html");
      return page;
    }
    let page = await popup();
    await page.getByText("Open a video").waitFor({ timeout: 5000 });
    const signature = page.locator(".credit strong");
    await signature.evaluate(el => {
      el.style.backgroundImage = "none";
      for (const a of el.getAnimations({subtree:true})) a.pause();
    });
    for (const t of [0, 400, 1200, 2200, 4800]) {
      const color = await signature.evaluate((el,time) => {
        for (const a of el.getAnimations({subtree:true})) a.currentTime = time;
        return getComputedStyle(el).webkitTextFillColor;
      }, t);
      assert.match(color, /^rgb\(/, "The signature must have an opaque fill at " + t + "ms");
    }
    if (process.env.PREVIEW) await page.locator("body").screenshot({path:".test/empty-footer.png"});
    console.log("PASS: name stays opaque throughout the empty popup animation");
    console.log("PASS: non-video popup");
    await page.close();
    const sample = "https://www.youtube.com/watch?v=YE7VzlLtp-4";
    if (process.env.LIVE_SITES) {
      for (const [url, silent] of [
        ["https://x.com/BrooklynNets/status/1349794411333394432", false],
        ["https://www.instagram.com/reel/CDUMkliABpa/", false],
        ["https://www.instagram.com/reel/Chunk8-jurw/", true],
        ["https://www.w3schools.com/html/mov_bbb.mp4", false]
      ]) {
        page = await popup(url);
        await page.locator("#options:visible, #retry:visible, #checkPage:visible").first().waitFor({timeout:65000});
        assert(await page.locator("#options").isVisible(), await page.locator("body").innerText());
        assert.equal(await page.locator("#audio").isDisabled(), silent);
        assert(await page.locator("#quality option").count() > 0);
        console.log("PASS:",url,await page.locator("#quality").inputValue(),"audio",!silent);
        await page.close();
      }
      return;
    }
    if (process.env.LIVE_TEST) {
      page = await popup(sample);
      await page.locator("#options:visible, #retry:visible").first().waitFor({ timeout: 70000 });
      console.log(await page.locator("body").innerText());
      assert(await page.locator("#options").isVisible());
      assert.match(await page.locator("h1").innerText(), /Big Buck Bunny/i);
      if (process.env.PREVIEW) await page.locator("body").screenshot({ path: ".test/popup.png" });
      if (process.env.LIVE_DOWNLOAD) {
        await page.locator("#quality").selectOption("360");
        if (process.env.LIVE_CLIP) {
          await page.locator("#trim").click();
          await page.locator("#start").fill("01:20.250");
          await page.locator("#end").fill("01:24.250");
          assert.equal(await page.locator("#trimStatus b").innerText(), "00:04");
          if (process.env.PREVIEW) await page.locator("body").screenshot({path:".test/live-trim.png"});
        }
        await page.locator("#save").click();
        await page.locator("#transfer").waitFor();
        await page.close();
        page = await popup(sample);
        await page.locator("#complete:visible, #retry:visible").first().waitFor({ timeout: 150000 });
        console.log(await page.locator("body").innerText());
        assert(await page.locator("#complete").isVisible());
        if (process.env.LIVE_CLIP) assert.match(await page.locator("#filename").innerText(), /\[01-20\.250 to 01-24\.250\]/);
        return;
      }
      await page.close();
    }
    // A deterministic native port lets us close and recreate popup windows mid-transfer.
    await worker.evaluate(() => {
      globalThis.chimeResults = [];
      globalThis.lookups = [];
      globalThis.folder = {path:"C:\\Users\\Test\\Downloads",label:"Downloads",custom:false};
      chrome.runtime.sendNativeMessage = async (_, request) => {
        if (request.type === "openFolder") {
          globalThis.opened = request.savedFolder;
          return {type:"opened"};
        }
        return {type:"folder",folder:globalThis.folder};
      };
      const message = chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage = async data => {
        const result = await message(data);
        if (data.type === "downloadChime") globalThis.chimeResults.push(result);
        return result;
      };
      chrome.runtime.connectNative = () => {
        let emit;
        return {
          onMessage: { addListener: fn => emit = fn },
          onDisconnect: { addListener() {} },
          postMessage(request) {
            if (request.type === "chooseFolder") {
              globalThis.pick = next => {
                if (next) globalThis.folder = next;
                emit({type:"folder",folder:globalThis.folder});
              };
            }
            if (request.type === "resetFolder") {
              globalThis.folder = {path:"C:\\Users\\Test\\Downloads",label:"Downloads",custom:false};
              emit({type:"folder",folder:globalThis.folder});
            }
            if (request.type === "inspect") globalThis.lookups.push(request.id);
            if (request.type === "inspect") emit({ type: "ready", video: {
              id: request.id, title: "Sample movie", channel: "Test", duration: 123, supportsTrim: true,
              qualities: [{ resolution: 2160, width: 3840, height: 2160, fps: 60 }, { resolution: 720, width: 1280, height: 720, fps: 30 }]
            } });
            if (request.type === "download") {
              globalThis.download = request;
              globalThis.progress = event => emit({ type: "progress", ...event });
              emit({ type: "progress", stage: "Downloading audio", percent: 54, speed: 1048576 });
              const folder = globalThis.folder;
              globalThis.finish = () => emit({ type: "done", name: "Sample movie." + request.format, folder });
            }
            if (request.type === "cancel") emit({ type: "cancelled" });
          },
          disconnect() {}
        };
      };
    });
    page = await popup("https://www.youtube.com/shorts/YE7VzlLtp-4");
    await page.locator("#options").waitFor();
    assert.equal(await page.locator("footer strong").textContent(), "Sounak");
    const credit = await page.locator(".credit").boundingBox();
    const version = await page.locator("#version").boundingBox();
    assert(version.y >= credit.y + credit.height && Math.abs(version.x + version.width/2 - 176) < 1);
    assert.equal(await page.locator(".credit").evaluate(el => el.getAnimations({subtree:true}).length),2);
    await page.emulateMedia({reducedMotion:"reduce"});
    assert.equal(await page.locator(".credit").evaluate(el => el.getAnimations({subtree:true}).length),0);
    await page.emulateMedia({reducedMotion:"no-preference"});
    await page.locator("#version").click();
    await page.locator("#updateDialog").waitFor();
    await page.locator("#dismissUpdate").click();
    console.log("PASS: signature animation, reduced motion and centered update button below credit");
    await page.locator("#title").evaluate(h => h.textContent = "A full two-line video title to check the footer stays visible");
    assert(await page.locator("body").evaluate(body => body.scrollHeight <= 600));
    if (process.env.PREVIEW) await page.locator("body").screenshot({path:".test/credit.png"});
    assert.equal(await page.locator("#quality").inputValue(), "2160");
    assert.equal(await page.locator("#quality option").count(), 2);
    assert(await page.locator("#editor").isHidden());
    await page.locator("#trim").click();
    const rail = await page.locator(".rail").boundingBox();
    const point = fraction => [rail.x + rail.width * fraction, rail.y + 3];
    for (const [a,b] of [[0,.25],[1,.75]]) {
      await page.mouse.move(...point(a));
      await page.mouse.down();
      await page.mouse.move(...point(b), { steps: 5 });
      await page.mouse.up();
    }
    assert.equal(await page.locator("#start").inputValue(), "00:30.75");
    assert.equal(await page.locator("#end").inputValue(), "01:32.25");
    await page.locator("#start").fill("02:01");
    assert(await page.locator("#save").isDisabled());
    await page.locator("#start").fill("00:12.250");
    await page.locator("#end").fill("00:12.999");
    assert(await page.locator("#save").isDisabled());
    await page.locator("#end").fill("02:04");
    assert(await page.locator("#save").isDisabled());
    await page.locator("#end").fill("01:42.5");
    await page.locator("#end").blur();
    assert.equal(await page.locator("#trimStatus b").innerText(), "01:30.25");
    assert(await page.locator("body").evaluate(body => body.scrollHeight <= 600 && body.scrollWidth <= 352));
    if (process.env.PREVIEW) await page.locator("body").screenshot({path:".test/trim.png"});
    await page.locator("#audio").click();
    assert(await page.locator("#best").isVisible());
    await page.locator("#video").click();
    await page.locator("#quality").selectOption("720");
    await page.locator("#audio").click();
    await page.close();
    const second = "https://www.youtube.com/watch?v=Ab-cde_4567";
    page = await popup(second);
    await page.locator("#options").waitFor();
    assert(await page.locator("#editor").isHidden());
    assert.equal(await page.locator("#quality").inputValue(), "2160");
    await page.locator("#trim").click();
    await page.locator("#start").fill("00:07");
    await page.close();
    page = await popup(sample);
    await page.locator("#options").waitFor();
    assert.equal(await page.locator("#start").inputValue(), "00:12.25");
    assert.equal(await page.locator("#end").inputValue(), "01:42.5");
    assert.equal(await page.locator("#quality").inputValue(), "720");
    assert(await page.locator("#best").isVisible());
    assert.deepEqual(await worker.evaluate(() => globalThis.lookups), ["YE7VzlLtp-4","Ab-cde_4567"]);
    assert.equal(await page.locator("#save").innerText(), "Download Clip");
    await page.locator("#save").click();
    await page.getByText("54%").waitFor();
    assert.deepEqual(await worker.evaluate(() => globalThis.download.trim), { startMs: 12250, endMs: 102500 });
    assert.equal(await worker.evaluate(() => globalThis.download.format), "mp3");
    await page.close();
    const badge = () => worker.evaluate(() => chrome.action.getBadgeText({}));
    assert.equal(await badge(), "54%");
    const editing = await popup(second);
    await editing.locator("#otherJob").waitFor();
    assert(await editing.locator("#save").isDisabled());
    assert.equal(await editing.locator("#start").inputValue(), "00:07");
    const empty = await popup();
    await empty.getByText("54%").waitFor();
    await worker.evaluate(() => globalThis.progress({ stage: "Downloading audio", percent: 76.8, speed: 1048576 }));
    await empty.getByText("76%").waitFor();
    assert.equal(await badge(), "76%");
    page = await popup(sample);
    await page.getByText("76%").waitFor();
    assert.match(await page.locator("#clipRange").innerText(), /00:12.25 – 01:42.5/);
    assert.equal(await page.locator("#rate").innerText(), "1.0 MB/s");
    await page.locator("#cancel").click();
    await empty.getByText("Open a video").waitFor();
    await empty.close();
    await editing.locator("#otherJob").waitFor({state:"hidden"});
    assert(await editing.locator("#save").isEnabled());
    await editing.close();
    console.log("PASS: switching tabs during download, editing a second clip and uninterrupted progress");
    await page.locator("#options").waitFor();
    assert.equal(await badge(), "");
    assert.equal(await page.locator("#start").inputValue(), "00:12.25");
    assert(await page.locator("#best").isVisible());
    await page.locator("#reset").click();
    assert(await page.locator("#editor").isHidden());
    assert.equal(await page.locator("#quality").inputValue(), "2160");
    const other = await popup(second);
    await other.locator("#editor").waitFor();
    assert.equal(await other.locator("#start").inputValue(), "00:07");
    await other.close();
    console.log("PASS: instant per-video restore, cancellation and isolated reset");
    await page.locator("#save").click();
    await page.getByText("54%").waitFor();
    assert.equal(await worker.evaluate(() => globalThis.download.trim), undefined);
    await page.close();
    await worker.evaluate(() => globalThis.progress({ stage: "Finishing MP4" }));
    assert.equal(await badge(), "…");
    assert.deepEqual(await worker.evaluate(() => globalThis.chimeResults), []);
    assert.match(await worker.evaluate(() => chrome.action.getTitle({})), /Finishing MP4/);
    await worker.evaluate(() => globalThis.finish());
    assert.equal(await badge(), "✓");
    async function checkChimes(expected) {
      for (let i = 0; i < 50; i++) {
        const count = await worker.evaluate(() => globalThis.chimeResults.length);
        if (count >= expected) break;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.deepEqual(await worker.evaluate(() => globalThis.chimeResults), Array(expected).fill(true));
    }
    await checkChimes(1);
    page = await popup(sample);
    await page.getByText("Saved to Downloads").waitFor();
    assert.equal(await badge(), "");
    assert.equal(await page.locator("#filename").innerText(), "Sample movie.mp4");
    assert(await page.locator("#open").isVisible());
    await page.locator("#again").click();
    await page.locator("#audio").click();
    await page.locator("#save").click();
    await page.getByText("54%").waitFor();
    await worker.evaluate(() => globalThis.finish());
    await page.getByText("Sample movie.mp3").waitFor();
    await checkChimes(2);
    await page.locator("#again").click();
    await page.locator("#location").click();
    if (process.env.PREVIEW) await page.screenshot({path:".test/folder.png"});
    await page.locator("#chooseFolder").click();
    await page.getByText("Choosing folder…").waitFor();
    await page.close();
    const folder = {path:"D:\\Media & clips ✓",label:"Media & clips ✓",custom:true};
    await worker.evaluate(value => globalThis.pick(value), folder);
    page = await popup(sample);
    await page.getByText(folder.label,{exact:true}).waitFor();
    assert.equal(await page.locator("#location").getAttribute("title"),folder.path);
    await page.locator("#location").click();
    assert.equal(await page.locator("#folderPath").innerText(),folder.path);
    await page.locator("#chooseFolder").click();
    await page.getByText("Choosing folder…").waitFor();
    await worker.evaluate(() => globalThis.pick(null));
    await page.getByText(folder.label,{exact:true}).waitFor();
    await page.locator("#save").click();
    await page.getByText("54%").waitFor();
    await page.locator("#folderSettings").click();
    await page.locator("#resetFolder").click();
    await page.waitForFunction(() => document.querySelector("#locationName").textContent === "Downloads");
    await worker.evaluate(() => globalThis.finish());
    await page.getByText("Saved to " + folder.label).waitFor();
    await page.locator("#open").click();
    for (let retry = 0; retry < 30 && !await worker.evaluate(() => globalThis.opened); retry++)
      await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(await worker.evaluate(() => globalThis.opened),folder.path);
    await checkChimes(3);
    console.log("PASS: picker survives popup close, cancellation, reset and original completion folder");
    console.log("PASS: footer fits, successful MP4 and MP3 chime once with popup closed and open");
    console.log("PASS: Shorts, trim handles, typed ranges, format switching, progress across popup close, cancel and completion");
  } finally { await ctx.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
