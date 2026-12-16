import { rangeError } from "./video.js";
import { webUrl } from "./sources.js";
import { setupUpdates } from "./updates.js";

const views = new Map(); // popup and panel connections -> current source
const hosts = new Map(); // video ID -> short-lived native connection
let sessions = new Map(), job, last;
let folder, folderError = "", picking = false;
const nativeHost = "local.snapdropper.host";
const updates = setupUpdates(nativeHost, () => {
  if (job || picking || [...hosts.values()].some(h => !h.ready)) return false;
  for (const id of hosts.keys()) release(id);
  return true;
});
function folderState() {
  return {type:"destination", folder, picking, error:folderError};
}
function notifyFolder() {
  for (const view of views.keys()) view.postMessage(folderState());
}
// The system picker takes focus, closing a toolbar popup. Keep ownership in
// the worker and use a separate native port so transfers remain independent.
function changeFolder(type) {
  if (picking) return;
  picking = true;
  folderError = "";
  notifyFolder();
  const port = chrome.runtime.connectNative(nativeHost);
  function finish(reply) {
    picking = false;
    if (reply?.type === "folder") folder = reply.folder;
    else folderError = reply?.message || "Update the SnapDropper helper to change folders.";
    void chrome.storage.session.set({folderError});
    notifyFolder();
  }
  port.onMessage.addListener(reply => {
    port.disconnect();
    finish(reply);
  });
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    finish();
  });
  port.postMessage({type});
}
let locationReady;
function loadFolder() {
  return locationReady ??= Promise.all([
    chrome.runtime.sendNativeMessage(nativeHost, {type:"getFolder"}).catch(() => null),
    chrome.storage.session.get("folderError")
  ]).then(([reply, saved]) => {
    if (reply?.type === "folder") folder = reply.folder;
    folderError = saved.folderError || "";
  });
}
const restored = chrome.storage.session.get(["sessions", "last"]).then(data => {
  sessions = new Map(data.sessions || []);
  last = data.last;
});
// The popup can be closed by the time a file is committed. Only the native
// completion event triggers sound, never a progress update or a restored view.
let chimes = Promise.resolve();
async function playChime() {
  const url = "chime.html";
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: [chrome.runtime.getURL(url)]
  });
  if (!contexts.length) {
    await chrome.offscreen.createDocument({
      url, reasons: ["AUDIO_PLAYBACK"], justification: "Play a short chime when a download finishes."
    });
  }
  try {
    await chrome.runtime.sendMessage({ type: "downloadChime" });
  } finally {
    await chrome.offscreen.closeDocument();
  }
}
function badge(text = "", detail = "") {
  void chrome.action.setBadgeText({ text });
  void chrome.action.setTitle({ title: detail ? "SnapDropper — " + detail : "SnapDropper" });
}
let pendingSave;
function persist() {
  clearTimeout(pendingSave);
  pendingSave = undefined;
  // Store editor state and display metadata only. Signed stream URLs stay in the helper.
  const entries = Array.from(sessions, ([id, {video, draft}]) =>
    [id, {video: {...video, thumbnail: undefined}, draft}]);
  void chrome.storage.session.set({ sessions: entries, last: last || null });
}

function remember(video) {
  const id = video.id;
  const draft = sessions.get(id)?.draft;
  sessions.delete(id);
  sessions.set(id, { video, draft });
  for (const key of sessions.keys()) {
    if (sessions.size <= 32) break;
    if (key !== job?.id && ![...views.values()].some(v => v?.id === key)) sessions.delete(key);
  }
  persist();
}

function broadcast(id, message, except) {
  for (const [view, source] of views) {
    if (view !== except && source?.id === id) view.postMessage(message);
  }
}
// Keep progress and Cancel accessible even if the original tab has been closed.
function transferUpdate(id, message) {
  broadcast(id, message);
  for (const [view, source] of views) {
    if (!source) view.postMessage(message.type === "ready" ? {type:"empty"} : message);
  }
}
function ready(id) {
  return {type: "ready", ...sessions.get(id), otherJob: Boolean(job && job.id !== id)};
}
function updateOtherViews() {
  for (const [view, source] of views) {
    view.postMessage({type: "availability", otherJob: Boolean(job && source?.id !== job.id)});
  }
}
function release(id) {
  const host = hosts.get(id);
  if (!host) return;
  hosts.delete(id);
  clearTimeout(host.timer);
  host.port.disconnect();
}
function expire(id) {
  const host = hosts.get(id);
  if (!host?.ready || job?.id === id) return;
  clearTimeout(host.timer);
  host.timer = setTimeout(() => release(id), 120000);
  // Bound idle processes even if someone quickly visits many videos.
  const idle = [...hosts.keys()].filter(key => hosts.get(key).ready && key !== job?.id);
  while (idle.length > 2) release(idle.shift());
}
function fail(id, message) {
  release(id);
  const transferring = job?.id === id;
  if (transferring) {
    job = undefined;
    badge("!", message);
    updateOtherViews();
  }
  const notify = transferring ? transferUpdate : broadcast;
  notify(id, {type: "error", message, video: sessions.get(id)?.video});
}
function downloadError(video, request) {
  const {format, resolution, trim} = request;
  if (format === "mp3" && (video.hasAudio === false || resolution !== 0)) return "This video has no audio track.";
  if (format !== "mp3" && (format !== "mp4" || !video.qualities.some(q => q.resolution === resolution)))
    return "That quality is no longer available. Refresh and select another.";
  if (trim !== undefined) {
    if (!video.supportsTrim) return "Run Setup.cmd to update the helper before trimming.";
    return rangeError(trim, Math.round(video.duration * 1000));
  }
}
function startTransfer() {
  const { id, request } = job;
  const host = hosts.get(id);
  const error = downloadError(sessions.get(id).video, request);
  if (error) return fail(id, error);
  clearTimeout(host.timer);
  job.sent = true;
  host.port.postMessage(request);
}
function inspect(source) {
  const { id, url, item, duration, amazonTitle } = source;
  release(id);
  // Fast navigation through a feed can outpace format discovery.
  for (const [key, host] of hosts) {
    if (hosts.size < 4) break;
    if (!host.ready && key !== job?.id && ![...views.values()].some(s => s?.id === key)) release(key);
  }
  const port = chrome.runtime.connectNative(nativeHost);
  const host = { port, ready: false };
  hosts.set(id, host);
  port.onDisconnect.addListener(() => {
    const error = chrome.runtime.lastError;
    if (hosts.get(id) === host) fail(id, error?.message?.includes("not found")
      ? "Run Setup.cmd to install the Windows helper, then retry."
      : "The Windows helper stopped. Run Setup.cmd again if this continues.");
  });
  port.onMessage.addListener(event => {
    if (hosts.get(id) !== host) return;
    if (event.type === "error") return fail(id, event.message);
    if (event.type === "ready") {
      if (event.video.id !== id) return fail(id, "The page changed. Reopen SnapDropper.");
      host.ready = true;
      remember(event.video);
      if (job?.id === id) return startTransfer();
      expire(id);
      broadcast(id, ready(id));
      return;
    }
    if (job?.id !== id || !job.sent) return;
    const {video, format, resolution, trim} = job.state;
    switch (event.type) {
      case "progress": {
        const value = Number.isFinite(event.percent) ? Math.floor(event.percent) + "%" : "";
        badge(value || "…", [event.stage, value].filter(Boolean).join(" · "));
        job.state = { ...event, video, format, resolution, trim };
        transferUpdate(id, job.state);
        break;
      }
      case "done":
        job = undefined;
        chimes = chimes.then(playChime).catch(error => console.warn("Chime unavailable", error));
        last = { ...event, video: {...video, thumbnail: undefined}, format, resolution };
        persist();
        if ([...views.values()].some(s => s?.id === id)) badge();
        else badge("✓", "Saved to " + (event.folder?.label || "Downloads"));
        transferUpdate(id, {...last, video});
        release(id);
        updateOtherViews();
        break;
      case "cancelled":
        job = undefined;
        badge();
        expire(id);
        transferUpdate(id, ready(id));
        updateOtherViews();
        break;
    }
  });
  port.postMessage({type: "inspect", id, url, item, duration, amazonTitle});
}
function show(client, source, refresh = false) {
  const id = source?.id;
  if (!id) return client.postMessage(job?.state || {type:"empty"});
  if (job?.id === id) return client.postMessage(job.state);
  if (!job) badge();
  if (last?.video.id === id) {
    if (!refresh) return client.postMessage(last);
    last = undefined;
    persist();
  }
  if (!refresh && sessions.has(id)) {
    const session = sessions.get(id);
    sessions.delete(id);
    sessions.set(id, session);
    expire(id);
    return client.postMessage(ready(id));
  }
  client.postMessage({type:"inspecting", id});
  if (!hosts.has(id) || (refresh && hosts.get(id).ready)) inspect(source);
}

async function handle(client, msg) {
  await restored;
  await updates.loaded;
  if (!views.has(client)) return;
  const source = views.get(client);
  const id = source?.id;
  if (msg.type === "checkUpdate") return updates.check();
  if (msg.type === "installUpdate") return updates.install(msg.version);
  if (msg.type === "reloadUpdate") return updates.reload();
  if (updates.blocked) {
    client.postMessage({type:"error",message:"Open the version button below to finish updating SnapDropper."});
    return;
  }
  switch (msg.type) {
    case "chooseFolder":
    case "resetFolder":
      await loadFolder();
      changeFolder(msg.type);
      break;
    case "status": {
      const valid = /^[a-zA-Z0-9_-]{11}$/.test(msg.id ?? "") ||
        (/^web:[a-f0-9]{64}$/.test(msg.id) && webUrl(msg.url));
      const next = valid ? msg : null;
      views.set(client, next);
      if (msg.resume && next && sessions.has(next.id) && job?.id !== next.id && last?.video.id !== next.id) {
        client.postMessage({type:"availability", otherJob:Boolean(job)});
        break;
      }
      show(client, next, msg.refresh);
      break;
    }
    case "inspect":
      if (last?.video.id === id && id) { last = undefined; persist(); }
      show(client, source);
      break;
    case "edit":
      if (id && id === msg.id && sessions.has(id)) {
        sessions.get(id).draft = msg.draft;
        // Share edits immediately, coalescing storage writes during a drag.
        pendingSave ??= setTimeout(persist, 80);
        broadcast(id, msg, client);
      }
      break;
    case "download": {
      if (!id || id !== msg.id || !sessions.has(id) || job || picking) return show(client, source);
      const {format, resolution, trim} = msg;
      const video = sessions.get(id).video;
      const error = downloadError(video, msg);
      if (error) return client.postMessage({type:"error",message:error,video});
      const stage = hosts.get(id)?.ready ? "Starting download" : "Preparing download";
      job = {id, request:{type:"download", id, format, resolution, trim},
        state:{type:"progress", stage, video, format, resolution, trim}};
      transferUpdate(id, job.state);
      updateOtherViews();
      void chrome.action.setBadgeBackgroundColor({color:"#e53e50"});
      badge("0%", stage);
      if (hosts.get(id)?.ready) startTransfer();
      else if (!hosts.has(id)) inspect(source);
      break;
    }
    case "cancel":
      if (!job || (id && job.id !== id)) return;
      if (job.sent) hosts.get(job.id)?.port.postMessage({type:"cancel"});
      else {
        const key = job.id;
        release(key);
        job = undefined;
        badge();
        transferUpdate(key, ready(key));
        updateOtherViews();
      }
      break;
    case "openFolder": {
      if (last && (!id || last.video.id === id)) {
        const reply = await chrome.runtime.sendNativeMessage(nativeHost, {type:"openFolder",savedFolder:last.folder?.path}).catch(() => null);
        if (reply?.type !== "opened" && views.get(client)?.id === id)
          client.postMessage({type:"error", message:"Couldn’t open the saved folder. Check that the drive is connected.", video:sessions.get(id)?.video});
      }
      break;
    }
  }
}
chrome.runtime.onConnect.addListener(client => {
  if (client.name !== "popup" || client.sender?.url !== chrome.runtime.getURL("popup.html")) return;
  views.set(client, null);
  void loadFolder().then(() => {
    if (views.has(client)) client.postMessage(folderState());
  });
  client.onMessage.addListener(msg => void handle(client, msg));
  client.onDisconnect.addListener(() => {
    views.delete(client);
    if (pendingSave) persist();
  });
});
