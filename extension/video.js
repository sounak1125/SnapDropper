export function videoId(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
    let id;
    if (url.hostname === "youtu.be") {
      id = url.pathname.split("/")[1];
    } else if (["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"].includes(url.hostname)) {
      id = url.pathname === "/watch" ? url.searchParams.get("v")
        : url.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)\/?$/)?.[1];
    }
    return /^[a-zA-Z0-9_-]{11}$/.test(id ?? "") ? id : null;
  } catch { return null; }
}

export function duration(seconds) {
  const n = Math.max(0, Math.floor(seconds));
  return [Math.floor(n / 3600) || null, Math.floor(n / 60) % 60, n % 60]
    .filter(v => v !== null)
    .map((v, i) => String(v).padStart(i ? 2 : 1, "0")).join(":");
}

export function timestamp(ms) {
  const whole = duration(ms / 1000).padStart(5, "0");
  return whole + (ms % 1000 ? "." + String(ms % 1000).padStart(3, "0").replace(/0+$/, "") : "");
}

export function parseTime(input) {
  const value = input.trim();
  if (!/^\d+(?::\d{1,2}){0,2}(?:\.\d{1,3})?$/.test(value)) return null;
  const [clock, fraction = ""] = value.split(".");
  const parts = clock.split(":").map(Number);
  if (parts.slice(1).some(n => n >= 60)) return null;
  const ms = parts.reduce((n, part) => n * 60 + part, 0) * 1000 + Number(fraction.padEnd(3, "0"));
  return Number.isSafeInteger(ms) ? ms : null;
}

export function rangeError(range, max) {
  if (!Number.isSafeInteger(range?.startMs) || !Number.isSafeInteger(range?.endMs))
    return "Enter a time like 01:20 or 01:20.500.";
  if (!Number.isSafeInteger(max) || range.startMs < 0 || range.endMs > max || range.startMs > max)
    return "Keep both times within the video.";
  if (range.startMs >= range.endMs) return "End must be after start.";
  return range.endMs - range.startMs < 1000 ? "Choose at least one second." : "";
}

export function quality({ resolution, width, height, fps }) {
  const name = {4320:"8K",2160:"4K",1440:"2K",1080:"Full HD",720:"HD"}[resolution];
  return [resolution + "p", name, width < height && "Vertical", fps > 30 && Math.round(fps) + " fps"]
    .filter(Boolean).join("  ·  ");
}
