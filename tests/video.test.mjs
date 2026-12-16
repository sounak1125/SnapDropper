import test from "node:test";
import assert from "node:assert/strict";
import { videoId, quality, duration, parseTime, timestamp, rangeError } from "../extension/video.js";

test("trim timestamps support long videos and fractional seconds", () => {
  for (const ms of [0, 100, 1234, 99999, 3600000, 123456789]) assert.equal(parseTime(timestamp(ms)), ms);
  assert.equal(parseTime("90:05.01"), 5405010);
  assert.equal(parseTime("1:03:10.500"), 3790500);
  for (const bad of ["", "-1", "NaN", "0:60", "1:60:00", "1.0001", "2::5"]) assert.equal(parseTime(bad), null);
  assert.equal(rangeError({startMs: 0, endMs: 1000}, 1000), "");
  for (const [startMs,endMs] of [[0,999], [0,1001], [1,0], [null,1000], [-1,1000]])
    assert.ok(rangeError({startMs,endMs}, 1000));
});

test("watch, Shorts and playlist context use a single current video", () => {
  for (const url of ["www.youtube.com/watch?list=PL&v=Ab-cde_4567", "youtube.com/shorts/Ab-cde_4567?t=3",
    "m.youtube.com/watch?v=Ab-cde_4567", "youtu.be/Ab-cde_4567?si=abc"]) {
    assert.equal(videoId("https://" + url), "Ab-cde_4567");
  }
});
test("unrelated pages, malformed IDs and playlist-only URLs", () => {
  for (const url of ["", undefined, "file:///video", "https://www.youtube.com/", "https://www.youtube.com/playlist?list=PL",
    "https://www.youtube.com.evil.example/watch?v=Ab-cde_4567", "https://youtube.com/watch?v=abcd%26xyz", "https://youtube.com/watch?v=Ab-cde_45678"]) {
    assert.equal(videoId(url), null);
  }
});
test("quality labels and time", () => {
  assert.equal(duration(3667.1), "1:01:07");
  assert.equal(duration(7), "0:07");
  assert.match(quality({resolution:2160, width:2160, height:3840, fps:59.94}), /4K.*Vertical.*60 fps/);
});
