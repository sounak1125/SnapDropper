const {chromium} = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const path = require("node:path");
const assert = require("node:assert/strict");
const ext = path.resolve(__dirname,"../extension");

(async () => {
  const ctx = await chromium.launchPersistentContext("", {
    headless:true, channel:"chromium", executablePath:process.env.TEST_CHROMIUM,
    viewport:{width:352,height:580}, deviceScaleFactor:1.5,
    args:["--disable-extensions-except="+ext,"--load-extension="+ext]
  });
  try {
    const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
    const popup = async () => {
      const page = await ctx.newPage();
      await page.goto(worker.url().replace("worker.js","popup.html"));
      return page;
    };
    let page = await popup();
    await page.locator("#version").click();
    await page.waitForFunction(() => !document.querySelector("#updateAction").disabled);
    await worker.evaluate(() => {
      chrome.runtime.sendNativeMessage = async (_,req) => req.type === "checkUpdate" ?
        {type:"release",version:"9.9.9",managed:true,notes:"• Improved video detection\n• More accurate clip timing"} : {};
      chrome.runtime.connectNative = () => {
        let emit;
        return {
          onMessage:{addListener:fn=>emit=fn}, onDisconnect:{addListener(){}},
          disconnect(){emit=null;},
          postMessage(m) {
            if (m.type !== "installUpdate" || !m.reportProgress) throw Error("Expected progress request");
            globalThis.report = (percent,stage) => emit({type:"updateProgress",percent,stage});
            globalThis.complete = () => emit({type:"installed",version:m.version});
          }
        };
      };
    });
    await page.locator("#updateAction").click();
    await page.getByText("Update now",{exact:true}).click();
    const progress = async (percent,stage="download") => {
      await worker.evaluate(([p,s])=>globalThis.report(p,s),[percent,stage]);
      await page.locator("#updatePercent").getByText(percent+"%",{exact:true}).waitFor();
      assert.equal(await page.locator("#updateProgress").evaluate(el=>el.value),percent);
      assert(await page.locator("#updateAction").isDisabled());
    };
    await page.getByText("Preparing download…").waitFor();
    await progress(22);
    await page.close();
    await worker.evaluate(()=>globalThis.report(64,"download"));
    page=await popup();
    await page.locator("#updatePercent").getByText("64%").waitFor();
    if (process.env.PREVIEW) await page.locator("#updateDialog").screenshot({path:".test/update-progress.png"});
    await progress(100,"verify");
    await page.getByText("Verifying signature…").waitFor();
    await progress(100,"install");
    await page.getByText("Installing update…").waitFor();
    await worker.evaluate(()=>globalThis.complete());
    await page.getByText("Reload extension").waitFor();
    assert(await page.locator("#updateProgress").isHidden());
    console.log("PASS: update percentage and progress bar survive closing the popup, verification and installation");
  } finally { await ctx.close(); }
})().catch(error=>{console.error(error);process.exitCode=1});
