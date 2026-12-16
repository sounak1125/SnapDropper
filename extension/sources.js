import { videoId, parseTime } from "./video.js";

export function webUrl(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.port || url.username || url.password ||
        !url.hostname.includes(".") || /(?:\.local|\.internal|\.localhost|\.lan|\.home|\.\d+|\.)$/.test(url.hostname))
      return null;
    url.hash = "";
    return url.href.length <= 8192 ? url.href : null;
  } catch { return null; }
}

function platform(host) {
  if (/^(?:(?:www|mobile|m)\.)?(?:twitter\.com|x\.com)$/.test(host)) return "X";
  if (/^(?:(?:www|m)\.)?instagram\.com$/.test(host)) return "Instagram";
  if (/(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/.test(host)) return "YouTube";
  return "";
}

export function postUrl(raw) {
  const href = webUrl(raw);
  if (!href) return null;
  const url = new URL(href);
  switch (platform(url.hostname)) {
    case "X": {
      const match = url.pathname.match(/^\/([\w]{1,30}|i\/web)\/status\/(\d{1,25})(?:\/video\/(\d{1,2}))?\/?$/);
      return match ? "https://x.com/" + match[1] + "/status/" + match[2] +
        (match[3] ? "/video/" + match[3] : "") : null;
    }
    case "Instagram": {
      const match = url.pathname.match(/^\/(?:[\w.]+\/)?(p|reels?|tv)\/([\w-]{4,64})\/?$/);
      return match ? "https://www.instagram.com/" + (match[1] === "reels" ? "reel" : match[1]) + "/" + match[2] + "/" : null;
    }
    default: return null;
  }
}

// Run on demand or while following the active page in a visible side panel.
// Return information about one player without reading credentials or cookies.
export function detectPlayer(amazon = false) {
  function area(element) {
    const r = element.getBoundingClientRect();
    return Math.max(0, Math.min(r.right, innerWidth) - Math.max(0, r.left)) *
      Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(0, r.top));
  }
  const videos = [...document.querySelectorAll("video")];
  const ordered = videos.map((v, index) => ({ v, index, size: area(v), playing: !v.paused && !v.ended }))
    .filter(x => x.size > 0 && !x.v.closest(".ad-showing, .ad-interrupting, [data-video-ad-attributes-props]"))
    .sort((a, b) => b.playing - a.playing || b.size - a.size);
  const current = ordered[0];
  if (current?.v.mediaKeys) return {protected:true};
  // Amazon's web player often has only a blob: URL. Product and review
  // widgets publish the original video separately from the short preview.
  const catalog = [];
  if (amazon) {
    for (const node of document.querySelectorAll('[data-video-items], [data-hook="reviewVideo"][data-widget-model]')) {
      try {
        const review = node.hasAttribute("data-widget-model");
        const entries = review ? [JSON.parse(node.dataset.widgetModel).initialVideo] : JSON.parse(node.dataset.videoItems);
        if (!Array.isArray(entries)) continue;
        for (const entry of entries) {
          const url = review ? entry?.shareUrl : entry?.videoURL;
          if (typeof url !== "string" || url.length > 8192 || catalog.some(c => c.url === url)) continue;
          if (!/^https:\/\/m\.media-amazon\.com\/images\/S\/[^?#]+\.(?:m3u8|mp4)(?:\?|$)/i.test(url)) continue;
          const poster = review ? entry.thumbnailImgUrl : entry.videoImageUrlUnchanged || entry.videoImageUrl;
          const title = review ? node.closest('[data-hook="review"]')?.querySelector('[data-hook="review-title"]')?.textContent : entry.title;
          catalog.push({
            url, review, title: typeof title === "string" ? title.replace(/\s+/g, " ").trim().slice(0, 150) : "",
            poster: typeof poster === "string" && /^https:\/\/m\.media-amazon\.com\/images\/I\//.test(poster) ? poster : "",
            time: typeof entry.formattedDuration === "string" ? entry.formattedDuration.slice(0,12) : "",
            selected: review && node.contains(current?.v || null)
          });
          if (catalog.length >= 48) break;
        }
      } catch { /* A malformed widget must not hide the remaining videos. */ }
      if (catalog.length >= 48) break;
    }
  }
  if (!current) {
    if (catalog.length) return {catalog};
    const frame = [...document.querySelectorAll("iframe[src]")].filter(f => area(f) > 0 &&
      /^https:\/\/(?:(?:www\.)?youtube(?:-nocookie)?\.com\/embed\/|player\.vimeo\.com\/video\/)/.test(f.src))
      .sort((a, b) => area(b) - area(a))[0];
    return frame ? { embed: frame.src } : {};
  }
  const { v, index } = current;
  const card = v.closest("article, [data-testid='tweet'], [role='dialog']");
  const link = v.closest("a[href]")?.matches('a[href*="/status/"],a[href*="/reel/"],a[href*="/p/"]')
    ? v.closest("a[href]") : (card?.querySelector("time")?.closest("a[href]") ||
      card?.querySelector('a[href*="/status/"],a[href*="/reel/"],a[href*="/p/"]'));
  const media = card ? [...card.querySelectorAll("video")] : [];
  return {
    index, catalog, playing: current.playing, src: v.currentSrc || v.src || v.querySelector("source")?.src || "",
    duration: Number.isFinite(v.duration) ? v.duration : 0, post: link?.href, poster: v.poster,
    item: media.length > 1 ? media.indexOf(v) + 1 : 1, protected: !!v.mediaKeys
  };
}

export async function sourceFor(raw, player = {}, force = false) {
  const youtube = videoId(raw);
  if (youtube) return { id: youtube };
  const page = webUrl(raw);
  if (!page) return null;
  const { hostname, pathname, searchParams } = new URL(page);
  const site = platform(hostname);
  if (site === "YouTube" || player.protected) return null;
  let url, item = 1;
  if (site) {
    const linked = postUrl(player.post);
    const selected = linked && platform(new URL(linked).hostname) === site ? linked : null;
    const direct = postUrl(page);
    url = selected || direct;
    if (!url) return null;
    if (direct?.includes("/video/") && (!selected || direct.split("/video/")[0] === selected)) url = direct;
    if (site === "Instagram" && url === direct && /^[1-9]\d?$/.test(searchParams.get("img_index") || ""))
      item = Number(searchParams.get("img_index"));
    else if (!url.includes("/video/")) item = player.item || 1;
  } else if (player.embed) {
    const embeddedId = videoId(player.embed.replace("youtube-nocookie.com/", "youtube.com/"));
    if (embeddedId) return { id: embeddedId, embedded: true };
    url = webUrl(player.embed);
  } else {
    const known = /(^|\.)(vimeo\.com|tiktok\.com|dailymotion\.com|reddit\.com|facebook\.com|twitch\.tv|bsky\.app|streamable\.com)$/.test(hostname);
    if (!known && player.index == null && !force && !/\.(mp4|m4v|webm|mov|m3u8)$/i.test(pathname)) return null;
    url = (!known && webUrl(player.src)) || page;
  }
  if (!url) return null;
  // Keep temporary media URLs out of the session's completion record.
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(item + "\n" + url));
  const id = "web:" + Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
  return { id, url, item, duration: player.duration || 0, host: site || hostname.replace(/^www\./, "") };
}

function amazonListing(page) {
  if (!page) return false;
  const {hostname, pathname} = new URL(page);
  return /^(?:www\.|m\.)?amazon\.(?:in|com|ca|de|fr|it|es|nl|pl|se|ae|sa|sg|eg|be|ie|co\.uk|co\.jp|co\.za|com\.(?:au|br|mx|tr|be))$/.test(hostname)
    && /\/(?:dp|gp\/product|gp\/customer-reviews|product-reviews|vdp)\/[\w-]+/i.test(pathname);
}

export function amazonMatch(player) {
  const clips = player.catalog;
  const posterId = url => url?.match(/\/images\/I\/([^./?]+)/)?.[1];
  const poster = posterId(player.poster);
  const direct = clips.find(c => c.selected || c.url === player.src);
  if (direct) return direct;
  const matches = clips.filter(c => poster && posterId(c.poster) === poster);
  if (matches.length === 1) return matches[0];
  if (!player.duration) return null;
  const byLength = clips.filter(c => Math.abs(parseTime(c.time) / 1000 - player.duration) < 1.6 && c.time);
  return byLength.length === 1 ? byLength[0] : null;
}

export async function detect(tab, force = false, selection) {
  let player = {};
  const page = webUrl(tab?.url);
  const amazon = amazonListing(page);
  if (page && platform(new URL(page).hostname) !== "YouTube") {
    try {
      const [info] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: detectPlayer, args:[amazon] });
      player = info.result || {};
    } catch { /* Standalone post URLs still work without an accessible player. */ }
  }
  if (amazon && !player.protected && player.catalog?.length) {
    const catalog = player.catalog;
    const match = amazonMatch(player);
    const key = "amazonTab:" + tab.id;
    const path = clip => clip ? new URL(clip.url).pathname : "";
    const saved = (await chrome.storage.session.get(key))[key];
    const preferred = selection || (saved && (!match || saved.playing === path(match)) ? saved.video : "");
    const chosen = catalog.find(c => path(c) === preferred) || match || catalog[0];
    if (selection || (match && saved?.playing !== path(match))) {
      await chrome.storage.session.set({[key]: {video:path(chosen), playing:path(match)}});
    }
    let reviews = 0, demos = 0;
    for (const clip of catalog) {
      const label = clip.review ? "Review " + (++reviews) : "Demo " + (++demos);
      clip.label = [label, clip.time, clip.title].filter(Boolean).join(" · ");
      clip.title ||= "Amazon " + label;
    }
    const source = await sourceFor(page, {index:0, src:chosen.url, duration:parseTime(chosen.time) / 1000});
    if (source && source.url === chosen.url) {
      source.amazonTitle = chosen.title;
      source.host = "Amazon";
      return {source, player, chosen, matched:chosen === match, catalog};
    }
  }
  const source = await sourceFor(tab?.url, player, force);
  const canCheck = page && !platform(new URL(page).hostname) && !player.protected;
  return { source, player, canCheck };
}
