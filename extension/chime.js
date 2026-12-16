// Two soft bell tones, synthesized locally at the current device volume.
async function chime() {
  const audio = new AudioContext();
  try {
    await audio.resume();
    const start = audio.currentTime + 0.015;
    for (const [frequency, offset] of [[659.25, 0], [987.77, 0.125]]) {
      const at = start + offset;
      const note = audio.createOscillator();
      const level = audio.createGain();
      note.frequency.value = frequency;
      level.gain.setValueAtTime(0, at);
      level.gain.linearRampToValueAtTime(0.14, at + 0.008);
      level.gain.exponentialRampToValueAtTime(0.0001, at + 0.43);
      note.connect(level).connect(audio.destination);
      note.start(at);
      note.stop(at + 0.45);
    }
    await new Promise(resolve => setTimeout(resolve, 680));
    return audio.currentTime >= start + 0.55;
  } finally {
    await audio.close();
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message.type !== "downloadChime") return;
  chime().then(respond, () => respond(false));
  return true;
});
