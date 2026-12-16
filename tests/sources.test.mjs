import test from "node:test";
import assert from "node:assert/strict";
import { webUrl, postUrl, sourceFor } from "../extension/sources.js";

test("post and reel URLs drop tracking, preserve item selection", async () => {
  assert.equal(postUrl("https://twitter.com/user/status/123456?s=3"), "https://x.com/user/status/123456");
  assert.equal(postUrl("https://x.com/i/web/status/1234/video/2"), "https://x.com/i/web/status/1234/video/2");
  assert.equal(postUrl("https://instagram.com/reels/CodeABC/?igsh=id"), "https://www.instagram.com/reel/CodeABC/");
  const first = await sourceFor("https://www.instagram.com/p/CodeABC/");
  const next = await sourceFor("https://www.instagram.com/p/CodeABC/?img_index=2");
  assert.equal(next.item, 2);
  assert.notEqual(first.id, next.id);
  assert.equal(first.id, (await sourceFor("https://instagram.com/p/CodeABC/?utm_source=X")).id);
});

test("feed lookup uses the post containing the playing video", async () => {
  const post = "https://x.com/video/status/123";
  assert.equal((await sourceFor("https://x.com/home",{post,src:"blob:opaque"})).url, post);
  assert.equal(await sourceFor("https://x.com/home"),null);
  assert.equal(await sourceFor("https://www.instagram.com/",{post}),null);
  assert.equal((await sourceFor("https://www.instagram.com/", {post:"https://www.instagram.com/reel/CodeABC/"})).url,
    "https://www.instagram.com/reel/CodeABC/");
});

test("other sites use an HTTPS source, a supported embed or the containing page", async () => {
  const page = "https://example.org/news";
  const src = "https://cdn.example.org/sample.mp4?sig=abc";
  assert.equal((await sourceFor(page, {index:0,src})).url,src);
  assert.equal((await sourceFor(page, {index:0,src:"blob:opaque"})).url,page);
  assert.equal((await sourceFor(page, {embed:"https://www.youtube-nocookie.com/embed/YE7VzlLtp-4"})).id,"YE7VzlLtp-4");
  assert.equal(await sourceFor(page),null);
  assert.equal((await sourceFor(page,{},true)).url,page);
  assert.equal(await sourceFor(page,{index:0,protected:true},true),null);
  assert.equal((await sourceFor("https://www.youtube.com/shorts/YE7VzlLtp-4")).id,"YE7VzlLtp-4");
});
test("reject unsafe and unrelated links", () => {
  for (const raw of ["chrome://settings","http://example.org/","https://u:p@example.org","https://localhost/",
    "https://127.0.0.1/","https://[::1]/","https://foo.local/", "file:///c:/video.mp4"]) assert.equal(webUrl(raw),null);
  assert.equal(postUrl("https://instagram.com.example.org/p/CodeABC/"),null);
});
