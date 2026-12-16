export function newer(candidate, current) {
  if (!/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(candidate)) return false;
  const a = candidate.split(".").map(Number), b = current.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

export function setupUpdates(host, prepare) {
  const current = chrome.runtime.getManifest().version;
  const alarm = "snapdropper-releases";
  let info = {}, checking = false, installing = false;
  const save = () => chrome.storage.local.set({updateInfo:info});
  const loaded = chrome.storage.local.get("updateInfo").then(({updateInfo}) => {
    if (updateInfo?.current === current) {
      info = {...updateInfo, busy:"", percent:null};
      if (updateInfo.busy) return save();
    } else info = {current};
  });
  async function check() {
    await loaded;
    if (checking || installing || info.installed) return;
    checking = true;
    info = {...info, error:"", busy:"Checking GitHub…"};
    await save();
    try {
      const result = await chrome.runtime.sendNativeMessage(host, {type:"checkUpdate"});
      if (result?.type !== "release") throw new Error();
      info = {current, checked:Date.now(), version:result.version, notes:result.notes,
        available:newer(result.version,current), managed:result.managed};
    } catch {
      info = {...info, busy:"", error:"Couldn’t check for updates. Check your connection or visit GitHub Releases."};
    } finally { checking = false; await save(); }
  }
  async function install(version) {
    await loaded;
    if (installing || checking || info.installed || !info.available || !info.managed || version !== info.version) return;
    if (!prepare()) {
      info.error = "Wait for the video check, folder picker or download to finish, then try again.";
      return save();
    }
    installing = true;
    info = {...info, busy:"Preparing download…", percent:0, error:""};
    await save();
    // A dedicated native port keeps this worker alive when the popup closes.
    const port = chrome.runtime.connectNative(host);
    function finish(reply) {
      installing = false;
      const installed = reply?.type === "installed" && reply.version === version;
      info = {...info, busy:"", percent:null, installed, error:installed ? "" :
        reply?.message || "Update interrupted. Retry or use the Windows ZIP on GitHub."};
      void save();
    }
    port.onMessage.addListener(reply => {
      if (reply.type === "updateProgress") {
        if (!Number.isInteger(reply.percent) || reply.percent < info.percent || reply.percent > 100) return;
        const busy = {download:"Downloading update", verify:"Verifying signature…", install:"Installing update…"}[reply.stage];
        if (busy) {
          info = {...info, busy, percent:reply.percent};
          void save();
        }
        return;
      }
      port.disconnect();
      finish(reply);
    });
    port.onDisconnect.addListener(() => {void chrome.runtime.lastError; finish();});
    port.postMessage({type:"installUpdate", version, reportProgress:true});
  }
  async function schedule() {
    if (!await chrome.alarms.get(alarm)) await chrome.alarms.create(alarm,{periodInMinutes:60});
  }
  chrome.runtime.onStartup.addListener(() => {void schedule(); void check();});
  chrome.runtime.onInstalled.addListener(() => {void schedule(); void check();});
  chrome.alarms.onAlarm.addListener(event => {if (event.name === alarm) void check();});
  void schedule();
  return {
    check, install, loaded,
    get blocked() {return installing || !!info.installed;},
    async reload() {await loaded; if (info.installed && prepare()) chrome.runtime.reload();}
  };
}
