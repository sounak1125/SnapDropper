import { parseTime, rangeError, timestamp } from "./video.js";

const el = id => document.getElementById(id);
const toggle = el("trim"), editor = el("editor"), timeline = el("timeline");
const fields = [el("start"), el("end")], handles = [el("startHandle"), el("endHandle")];
let limit = 0, positions = [0, 0], dragging = null, grabOffset = 0;

function paint(times) {
  positions = times;
  handles.forEach((handle, i) => {
    handle.value = times[i];
    handle.setAttribute("aria-valuetext", timestamp(times[i]));
  });
  el("selection").style.left = (times[0] * 100 / limit) + "%";
  el("selection").style.right = ((limit - times[1]) * 100 / limit) + "%";
}

export function selectedRange() {
  const enabled = !editor.hidden;
  const [startMs, endMs] = fields.map(field => parseTime(field.value));
  const range = { startMs, endMs };
  const error = enabled ? rangeError(range, limit) : "";
  el("save").disabled = Boolean(error) || !el("otherJob").hidden || el("location").disabled;
  el("playClip").disabled = !enabled || Boolean(error);
  el("saveLabel").textContent = enabled ? "Download Clip" : "Download";
  if (!enabled) return undefined;
  const status = el("trimStatus");
  status.classList.toggle("invalid", Boolean(error));
  status.textContent = error || "Clip duration";
  if (error) return undefined;
  const length = document.createElement("b");
  length.textContent = timestamp(endMs - startMs);
  status.append(length);
  paint([startMs, endMs]);
  return range;
}

export function setupTrim(video, draft) {
  limit = Math.round(video.duration * 1000);
  toggle.disabled = !video.supportsTrim || !Number.isSafeInteger(limit) || limit < 1000;
  toggle.title = !video.supportsTrim ? "Run Setup.cmd to update the Windows helper."
    : toggle.disabled ? "Video duration is unavailable or too short." : "";
  editor.hidden = true;
  toggle.setAttribute("aria-checked", "false");
  if (!toggle.disabled) {
    handles.forEach(handle => handle.max = limit);
    fields[0].value = "00:00";
    fields[1].value = el("length").textContent = timestamp(limit);
    paint([0, limit]);
    if (draft) {
      fields[0].value = draft.start;
      fields[1].value = draft.end;
      editor.hidden = !draft.trim;
      toggle.setAttribute("aria-checked", String(draft.trim));
    }
  }
  selectedRange();
}

toggle.onclick = () => {
  editor.hidden = !editor.hidden;
  toggle.setAttribute("aria-checked", String(!editor.hidden));
  selectedRange();
};
fields.forEach(field => {
  field.oninput = selectedRange;
  field.onchange = () => {
    const value = parseTime(field.value);
    if (value !== null) field.value = timestamp(value);
    selectedRange();
  };
});

function move(index, ms) {
  const times = positions.slice();
  times[index] = index === 0 ? Math.max(0, Math.min(ms, times[1] - 1000))
    : Math.min(limit, Math.max(ms, times[0] + 1000));
  fields.forEach((field, i) => field.value = timestamp(times[i]));
  selectedRange();
  editor.dispatchEvent(new Event("rangeedit"));
}

handles.forEach((handle, i) => {
  handle.oninput = () => move(i, Number(handle.value));
  handle.onkeydown = event => {
    if (!["ArrowLeft", "ArrowDown", "ArrowRight", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    const step = event.shiftKey ? 100 : 1000;
    move(i, positions[i] + (["ArrowLeft", "ArrowDown"].includes(event.key) ? -step : step));
  };
});

// The handles sit just outside the selection, so even a one-second clip has two drag targets.
function pointerTime(event) {
  const rail = timeline.querySelector(".rail").getBoundingClientRect();
  return Math.round((event.clientX - rail.left) * limit / rail.width);
}
timeline.onpointerdown = event => {
  if (event.button !== 0 || !event.isPrimary) return;
  event.preventDefault();
  const time = pointerTime(event);
  dragging = time <= (positions[0] + positions[1]) / 2 ? 0 : 1;
  const delta = time - positions[dragging];
  const handleWidth = 16 * limit / timeline.querySelector(".rail").getBoundingClientRect().width;
  const onHandle = dragging === 0 ? delta <= 0 && delta >= -handleWidth : delta >= 0 && delta <= handleWidth;
  grabOffset = onHandle ? delta : 0;
  timeline.setPointerCapture(event.pointerId);
  handles[dragging].focus();
  move(dragging, time - grabOffset);
};
timeline.onpointermove = event => {
  if (dragging !== null && timeline.hasPointerCapture(event.pointerId)) move(dragging, pointerTime(event) - grabOffset);
};
timeline.onlostpointercapture = () => { dragging = null; };
