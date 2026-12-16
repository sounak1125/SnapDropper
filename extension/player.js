// This function runs in Chrome's isolated world in the selected tab.
// Keep all state and listeners local to this one preview.
export function installPlayer(name, pageUrl, { startMs, endMs }, detected) {
  const expire = setTimeout(() => chrome.runtime.onConnect.removeListener(connect), 5000);
  chrome.runtime.onConnect.addListener(connect);

  function connect(port) {
    if (port.name !== name || port.sender?.url !== chrome.runtime.getURL("popup.html")) return;
    clearTimeout(expire);
    chrome.runtime.onConnect.removeListener(connect);
    const shorts = !detected && location.pathname.startsWith("/shorts/");
    const container = shorts ? document.querySelector("ytd-reel-video-renderer[is-active]") : null;
    const root = shorts ? (container || document) : (document.querySelector("#movie_player") || document);
    const candidates = [...root.querySelectorAll("video")];
    const area = v => {
      const r = v.getBoundingClientRect();
      return Math.max(0, Math.min(innerWidth, r.right) - Math.max(0, r.left)) *
        Math.max(0, Math.min(innerHeight, r.bottom) - Math.max(0, r.top));
    };
    const player = detected ? document.querySelectorAll("video")[detected.index] :
      candidates.filter(v => v.readyState >= 1 && Number.isFinite(v.duration))
      .sort((a, b) => area(b) - area(a))[0];
    const ad = () => player?.closest(".ad-showing, .ad-interrupting");
    if (!player || location.href !== pageUrl || !Number.isFinite(player.duration) ||
        (detected?.src && detected.src !== (player.currentSrc || player.src)) ||
        (!area(player) && (shorts || !player.matches("#movie_player video.html5-main-video")))) {
      port.postMessage({ error: "Start the video, then try Preview again." });
      return;
    }
    if (ad()) {
      port.postMessage({ error: "Wait for the ad to finish, then try again." });
      return;
    }
    const start = startMs / 1000, end = Math.min(endMs / 1000, player.duration);
    if (start >= end || endMs / 1000 > player.duration + 1.1) {
      port.postMessage({ error: "The player duration has changed. Refresh the video and try again." });
      return;
    }

    const original = { time: player.currentTime, paused: player.paused, source: player.currentSrc };
    let closed = false, ended = false, paused = false, started = false;
    let lastUpdate = 0, frame, timer, attempt = 0;
    const samePlayer = () => location.href === pageUrl && player.isConnected &&
      player.currentSrc === original.source && !ad() && (!container || container.hasAttribute("is-active"));

    function report() {
      lastUpdate = performance.now();
      port.postMessage({ paused, ended, muted: player.muted || player.volume === 0,
        ms: Math.round((ended ? end : player.currentTime) * 1000) });
    }
    function close() {
      if (closed) return;
      closed = true;
      cancelAnimationFrame(frame);
      clearInterval(timer);
      player.removeEventListener("timeupdate", check);
      player.removeEventListener("ended", finish);
      if (!started || !samePlayer()) return;
      player.pause();
      player.currentTime = original.time;
      if (!original.paused) player.play().catch(() => {});
    }
    function error(message) {
      if (closed) return;
      port.postMessage({ error: message });
      close();
    }
    function finish() {
      if (closed || ended || !samePlayer()) return;
      ended = true;
      paused = true;
      attempt++;
      player.pause();
      report();
    }
    function check() {
      if (closed) return;
      if (!samePlayer()) return error("The player changed. Reopen SnapDropper.");
      if (player.error) return error("The player couldn’t play this section.");
      if (!started || ended || paused || player.seeking) return;
      // Stop just before the natural end to prevent Shorts looping or autoplay.
      const boundary = end === player.duration ? end - .035 : end;
      if (player.currentTime >= boundary) return finish();
      if (performance.now() - lastUpdate >= 100) report();
    }
    function tick() {
      check();
      if (!closed && !paused) frame = requestAnimationFrame(tick);
    }

    port.onDisconnect.addListener(close);
    port.onMessage.addListener(command => {
      if (closed) return;
      if (!samePlayer()) return error("The player changed. Reopen SnapDropper.");
      const run = ++attempt;
      if (command === "toggle" && started && !paused) {
        paused = true;
        player.pause();
        cancelAnimationFrame(frame);
        report();
        return;
      }
      if (!started || ended) {
        started = true;
        player.pause();
        player.currentTime = start;
      }
      ended = paused = false;
      report();
      player.play().catch(() => {
        if (run === attempt) error("Press Play on the page once, then try Preview again.");
      });
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(tick);
    });
    player.addEventListener("timeupdate", check);
    player.addEventListener("ended", finish);
    timer = setInterval(check, 150);
  }
}
