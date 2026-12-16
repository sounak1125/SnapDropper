import { duration, quality, timestamp } from "./video.js";
import { detect, webUrl } from "./sources.js";
import { setupTrim, selectedRange } from "./trim.js";
import { previewClip, stopPreview } from "./preview.js";

const $ = id => document.getElementById(id);
const panel = window !== window.top;
document.body.classList.toggle("panel", panel);
if (panel) {
  $("pin").title = "Unpin and close the side panel";
  $("pin").setAttribute("aria-label", "Unpin SnapDropper");
  $("pin").setAttribute("aria-pressed", "true");
}
$("pin").onclick = async () => {
  const windowId = currentTab?.windowId ?? chrome.windows.WINDOW_ID_CURRENT;
  try {
    if (panel) {
      await chrome.sidePanel.close({windowId});
    } else {
      await chrome.sidePanel.open({windowId});
      window.close();
    }
  } catch {
    $("pinError").hidden = false;
    $("pinError").textContent = panel ? "Use Chrome’s × to close the panel." : "Couldn’t open the panel. Try again in a regular Chrome window.";
  }
};
let port;
function send(type, props = {}) {
  if (!port) {
    port = chrome.runtime.connect({ name: "popup" });
    port.onMessage.addListener(render);
    port.onDisconnect.addListener(() => {
      const error = chrome.runtime.lastError;
      port = undefined;
      if (error && !chrome.runtime.id) render({type:"error", message:"Reload SnapDropper to reconnect."});
    });
    // Reattach after Chrome suspends an idle worker, without a background heartbeat.
    if (type !== "status") port.postMessage({type:"status", ...detection?.source, id: activeId, resume:true});
  }
  port.postMessage({type, ...props});
}
let video, format, activeId, activeTab, activeTitle, currentTab, detection, revision = 0;
function setFormat(next) {
  if (format !== next) stopPreview();
  format = next;
  const mp4 = next === "mp4";
  $("video").setAttribute("aria-pressed", mp4);
  $("audio").setAttribute("aria-pressed", !mp4);
  $("selector").hidden = !mp4;
  $("best").hidden = mp4;
}
function preview(item) {
  $("preview").hidden = !item;
  if (!item) return;
  const source = detection?.source?.id === item.id ? detection.source : null;
  $("title").textContent = $("title").title = source?.amazonTitle || item.title;
  $("channel").textContent = [source?.host, item.channel].filter(Boolean).join(" · ");
  $("time").hidden = !item.duration;
  $("time").textContent = duration(item.duration || 0);
  const image = item.id.startsWith("web:")
    ? webUrl(item.thumbnail) || (source ? webUrl(detection.chosen?.poster || detection.player.poster) : null)
    : "https://i.ytimg.com/vi/" + item.id + "/hqdefault.jpg";
  if ($("thumb").getAttribute("src") === image) return;
  $("thumb").hidden = true;
  if (!image) return $("thumb").removeAttribute("src");
  $("thumb").onload = () => { $("thumb").hidden = false; };
  $("thumb").src = image;
}
function remember() {
  if ($("options").hidden || video?.id !== activeId) return;
  send("edit", {id: activeId, draft: {
    format, resolution: Number($("quality").value), trim: !$("editor").hidden,
    start: $("start").value, end: $("end").value
  }});
}
function applyDraft(draft) {
  stopPreview();
  const available = video.qualities.some(q => q.resolution === draft?.resolution);
  $("quality").value = String(available ? draft.resolution : video.qualities[0]?.resolution);
  setFormat(!video.qualities.length || (draft?.format === "mp3" && !$("audio").disabled) ? "mp3" : "mp4");
  setupTrim(video, draft);
}
function availability(otherJob) {
  $("otherJob").hidden = !otherJob;
  $("otherJob").textContent = otherJob ? "Another video is downloading. You can keep editing here." : "";
  if (!$("options").hidden) selectedRange();
}
function render(s) {
  if (s.type === "updating") {
    render({type:"empty"});
    $("headline").textContent = "SnapDropper update";
    $("detail").textContent = "Click the update button below to see progress or finish installation.";
    $("checkPage").hidden = true;
    if (!$("updateDialog").open) $("updateDialog").showModal();
    return;
  }
  if (s.type === "destination") {
    const label = s.folder?.label || "Downloads";
    $("locationName").textContent = s.picking ? "Choosing folder…" : label;
    $("folderPath").textContent = $("location").title = s.folder?.path || label;
    $("resetFolder").hidden = !s.folder?.custom && !s.error;
    $("folderError").textContent = s.error;
    $("folderError").hidden = !s.error;
    for (const id of ["location", "folderSettings", "chooseFolder", "resetFolder"]) $(id).disabled = s.picking;
    if (!$("options").hidden) selectedRange();
    return;
  }
  if (s.type === "availability") return availability(s.otherJob);
  if (s.type === "edit") {
    if (s.id === activeId && !$("options").hidden) applyDraft(s.draft);
    return;
  }
  stopPreview();
  const { type } = s;
  preview(type === "inspecting" && s.id
    ? { id: s.id, title: activeTitle, channel: "" }
    : s.video);
  $("refresh").hidden = type !== "ready";
  $("reset").hidden = type !== "ready";
  $("folderSettings").hidden = type === "ready";
  $("options").hidden = type !== "ready";
  $("transfer").hidden = type !== "progress";
  $("complete").hidden = type !== "done";
  $("message").hidden = !["empty", "error", "inspecting"].includes(type);
  if (type === "ready") {
    video = s.video;
    $("quality").replaceChildren(...video.qualities.map(q => new Option(quality(q), q.resolution)));
    $("video").disabled = !video.qualities.length;
    $("audio").disabled = video.hasAudio === false;
    $("audio").title = $("audio").disabled ? "This video has no audio track" : "";
    $("otherJob").hidden = !s.otherJob;
    applyDraft(s.draft);
    availability(s.otherJob);
  } else if (type === "progress") {
    $("stage").textContent = s.stage;
    const bar = $("transfer").querySelector("progress");
    if (s.percent == null) bar.removeAttribute("value");
    else bar.value = s.percent;
    $("percentage").textContent = s.percent == null ? "" : Math.floor(s.percent) + "%";
    $("clipRange").hidden = !s.trim;
    if (s.trim) $("clipRange").textContent = "Clip · " + timestamp(s.trim.startMs) + " – " + timestamp(s.trim.endMs);
    $("filetype").textContent = s.format === "mp3" ? "MP3 · Best audio" : "MP4 · " + s.resolution + "p";
    $("rate").textContent = !s.speed ? "" : s.speed >= 1048576
      ? (s.speed / 1048576).toFixed(1) + " MB/s" : Math.ceil(s.speed / 1024) + " KB/s";
    $("cancel").disabled = false;
  } else if (type === "done") {
    $("savedTo").textContent = "Saved to " + (s.folder?.label || "Downloads");
    $("savedTo").title = s.folder?.path || "Downloads";
    $("again").hidden = !activeId;
    $("filename").textContent = $("filename").title = s.name;
  } else {
    const loading = type === "inspecting";
    const error = type === "error";
    $("retry").hidden = !error;
    $("checkPage").hidden = type !== "empty" || !detection?.canCheck;
    $("symbol").setAttribute("href", error || loading ? "#reload" : "#play");
    $("message").classList.toggle("loading", loading);
    $("headline").textContent = loading ? "Checking video…" : error ? "Something went wrong" : "Open a video";
    $("detail").textContent = loading ? "Finding available formats and quality options." :
      error ? s.message : detection?.player.protected ? "This player uses protected media." :
        panel && !currentTab?.url ? "On other sites, click the SnapDropper toolbar icon to give access to that tab." :
        "Play a video or open a post on YouTube, X, Instagram or another supported site.";
  }
}
$("location").onclick = $("folderSettings").onclick = () => {
  stopPreview();
  $("folderDialog").showModal();
};
$("closeFolder").onclick = () => $("folderDialog").close();
for (const action of ["chooseFolder", "resetFolder"]) {
  $(action).onclick = () => {
    $("folderDialog").close();
    send(action);
  };
}
$("video").onclick = () => { setFormat("mp4"); remember(); };
$("audio").onclick = () => { setFormat("mp3"); remember(); };
$("reset").onclick = () => {
  applyDraft(null);
  send("edit", {id:activeId, draft:null});
};
$("playClip").onclick = () => {
  const range = selectedRange();
  if (range && activeId === video.id) previewClip(activeTab, video, range, detection);
};
$("trim").addEventListener("click", stopPreview);
$("trim").addEventListener("click", remember);
$("editor").addEventListener("rangeedit", remember);
for (const id of ["start", "end"]) {
  $(id).addEventListener("input", remember);
  $(id).addEventListener("change", remember);
}
$("editor").addEventListener("input", stopPreview);
$("timeline").addEventListener("pointerdown", stopPreview);
$("timeline").addEventListener("keydown", event => {
  if (event.key.startsWith("Arrow")) stopPreview();
});
$("quality").onchange = () => { stopPreview(); remember(); };
$("save").onclick = () => {
  const trim = selectedRange();
  if ($("save").disabled) return;
  stopPreview();
  $("save").disabled = true;
  send("download", { id: video.id, format, resolution: format === "mp4" ? Number($("quality").value) : 0, trim });
};
$("refresh").onclick = $("retry").onclick = $("checkPage").onclick = () => update(currentTab, true);
$("again").onclick = () => send("inspect");
$("cancel").onclick = () => { $("cancel").disabled = true; send("cancel"); };
$("open").onclick = () => send("openFolder");
$("amazonVideo").onchange = () => {
  // Hide the previous clip's Download button before awaiting the page scan.
  render({type:"inspecting"});
  update(currentTab, false, $("amazonVideo").value);
};
async function update(tab, refresh = false, selection) {
  const rev = ++revision;
  if (tab?.id !== activeTab || tab?.url !== currentTab?.url) stopPreview();
  currentTab = tab;
  activeTab = tab?.id;
  const result = await detect(tab, refresh, selection);
  if (rev !== revision) return;
  const id = result.source?.id || null;
  detection = result;
  const picker = $("amazonVideo");
  picker.hidden = !result.catalog || result.catalog.length < 2;
  if (!picker.hidden) {
    picker.replaceChildren(...result.catalog.map(c => new Option(
      c.label, new URL(c.url).pathname, false, c === result.chosen)));
  }
  if (!refresh && !selection && activeId === id) return;
  stopPreview();
  activeId = id;
  activeTitle = tab?.title?.replace(/\s*-\s*YouTube$/, "") || "";
  if (result.chosen) render({type:"inspecting", id});
  send("status", { ...result.source, id, refresh });
}
chrome.tabs.onUpdated.addListener((id, change, tab) => {
  if (id === activeTab && (change.url || (panel && change.status === "complete"))) update(tab);
});
if (panel) {
  chrome.tabs.onActivated.addListener(({windowId}) => {
    if (windowId === currentTab?.windowId) follow();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopPreview();
    else follow();
  });
  // Feeds can change players without changing URL. Keep the current selection
  // while playback is paused or the player briefly scrolls out of sight.
  setInterval(async () => {
    if (document.hidden || !currentTab || !detection) return;
    if (!currentTab.url) return follow();
    if (!webUrl(currentTab.url)) return;
    if (activeId && !activeId.startsWith("web:")) return;
    const rev = revision;
    const next = await detect(currentTab);
    if (rev !== revision || !next.player.playing || !next.source) return;
    if (next.source.id !== activeId) update(currentTab);
  }, 1800);
}
async function follow() {
  const [tab] = await chrome.tabs.query({ active:true, currentWindow:true });
  if (tab) await update(tab);
}
const version = chrome.runtime.getManifest().version;
function updateUI(info) {
  if (info?.current !== version) info = {};
  const available = !!info.available;
  const install = available && info.managed;
  $("version").classList.toggle("available",available);
  const progressing = Number.isInteger(info.percent);
  $("version").textContent = progressing ? "Update " + info.percent + "%" : info.installed ? "Reload now" : available ? "Update " + info.version : "v" + version;
  $("updateProgress").hidden = $("updatePercent").hidden = !progressing;
  if (progressing) {
    $("updateProgress").value = info.percent;
    $("updatePercent").textContent = info.percent + "%";
  }
  $("updateHeading").textContent = info.installed ? "Update installed" : available ? "SnapDropper " + info.version : "SnapDropper " + version;
  $("updateStatus").textContent = info.busy || (info.installed ? "Reload to finish. This clears saved trim edits." :
    install ? "A signed Windows update is ready. Finish any downloads before updating." :
    available ? "This is a source installation. Update your checkout or install the Windows ZIP from GitHub." :
    info.checked ? "Up to date. Last checked " + new Date(info.checked).toLocaleString() : "Checks GitHub at startup and every hour.");
  $("updateNotes").hidden = !available || !info.notes || info.installed;
  if ($("updateNotes").textContent !== (info.notes || "")) $("updateNotes").textContent = info.notes || "";
  $("updateError").hidden = !info.error;
  $("updateError").textContent = info.error || "";
  const action = $("updateAction");
  action.disabled = !!info.busy;
  action.textContent = progressing ? "Updating…" : info.installed ? "Reload extension" : install ? "Update now" : "Check for updates";
  action.onclick = () => send(info.installed ? "reloadUpdate" : install ? "installUpdate" : "checkUpdate", {version:info.version});
}
$("version").onclick = () => {stopPreview(); $("updateDialog").showModal();};
$("dismissUpdate").onclick = () => $("updateDialog").close();
updateUI();
chrome.storage.onChanged.addListener((changes,area) => {
  if (area === "local" && changes.updateInfo) updateUI(changes.updateInfo.newValue);
});
chrome.storage.local.get("updateInfo").then(data => updateUI(data.updateInfo));
render({ type: "inspecting" });
follow();
