import { timestamp, videoId } from "./video.js";
import { installPlayer } from "./player.js";

const el = id => document.getElementById(id);
let session;

function label(text, icon = "listen") {
  el("playText").textContent = text;
  el("playIcon").setAttribute("href", "#" + icon);
}

export function stopPreview() {
  const old = session;
  session = undefined;
  old?.port?.disconnect();
  el("playhead").hidden = true;
  el("playError").hidden = true;
  el("playNote").textContent = "Plays in this tab";
  label("Preview");
}

function fail(current, message) {
  if (current !== session) return;
  stopPreview();
  el("playError").textContent = message;
  el("playError").hidden = false;
}

export async function previewClip(tabId, video, range, detection) {
  if (session) {
    if (session.port) session.port.postMessage("toggle");
    else stopPreview();
    return;
  }
  const current = {};
  session = current;
  label("Cancel");
  el("playNote").textContent = "Connecting…";
  el("playError").hidden = true;
  try {
    const tab = await chrome.tabs.get(tabId);
    if (current !== session) return;
    const web = video.id.startsWith("web:");
    if (detection?.chosen && !detection.matched)
      return fail(current, "Play this same video on Amazon, then reopen SnapDropper to preview your clip.");
    if ((web && detection?.player.index == null) || detection?.source?.embedded)
      return fail(current, "Open the video in its own tab for preview.");
    if (!web && videoId(tab.url) !== video.id) return fail(current, "Reopen SnapDropper on the video you want to preview.");
    const name = "preview-" + crypto.randomUUID();
    // Inject only after an explicit click. A popup-owned port ends playback even if
    // Chrome destroys the popup without running a pagehide handler.
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId }, func: installPlayer, args: [name, tab.url, range, web ? detection.player : null]
    });
    if (current !== session) return;
    const port = chrome.tabs.connect(tabId, { name, documentId: injection.documentId });
    current.port = port;
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      fail(current, "Preview disconnected. Reopen SnapDropper to try again.");
    });
    port.onMessage.addListener(event => {
      if (current !== session) return;
      if (event.error) return fail(current, event.error);
      if (event.ended) label("Replay", "reload");
      else if (event.paused) label("Resume");
      else label("Pause", "pause");
      const ms = Math.max(range.startMs, Math.min(event.ms, range.endMs));
      el("playhead").hidden = false;
      el("playhead").style.left = ms / (video.duration * 10) + "%";
      const position = timestamp(Math.floor(ms / 100) * 100);
      el("playNote").textContent = (event.muted || tab.mutedInfo?.muted ? "Muted · " : "Preview · ") + position;
    });
    port.postMessage("play");
  } catch {
    fail(current, "Can’t reach the player. Refresh the page and try again.");
  }
}
