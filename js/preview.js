"use strict";

/* A part of the chosen song, heard in all menus. It begins shortly after a song is chosen, so that passing by many
   songs is quiet, and goes on through the difficulties of the song and the other screens until another song is chosen or
   one is played. */

const PREVIEW = 20, PREVIEW_WAIT = 400, PREVIEW_FADE = .08; // seconds, milliseconds, seconds
let listening = null; // {of, node, volume}: while it is loaded there is no node
let listened = null; // {of, at, buffer, gain}: the last one, to hear it again at once
let listenSoon = 0;
const PREVIEWS = "bms-play-previews";
const previewTimes = kept(PREVIEWS, {}); // song ID: where the preview begins, chosen by the player, in seconds

/* The mixed ones are kept, because mixing takes a while. Opus makes them small. */

let previewsOpened = null;
const previewStore = () => previewsOpened ||= new Promise((resolve, reject) => {
  const request = indexedDB.open("bms-previews", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("previews", { keyPath: "id" });
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
async function inPreviews(mode, act) {
  try {
    const request = act((await previewStore()).transaction("previews", mode).objectStore("previews"));
    return await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } catch (error) {
    console.warn(error); // it is mixed again next time
    return null;
  }
}
const keepPreview = (id, at, buffer) => packSound(buffer)
  .then((packed) => packed && inPreviews("readwrite", (store) => store.put({ id, at, ...packed })))
  .catch((error) => console.warn(error));
const forgetPreview = (id) => inPreviews("readwrite", (store) => store.delete(id));

const OPUS = { codec: "opus", sampleRate: 48000, numberOfChannels: 2, bitrate: 96000 };
async function packSound(buffer) {
  if (!window.AudioEncoder || !(await AudioEncoder.isConfigSupported(OPUS)).supported) return null;
  if (buffer.sampleRate !== OPUS.sampleRate) {
    const other = new OfflineAudioContext(2, Math.ceil(buffer.duration * OPUS.sampleRate), OPUS.sampleRate), node = other.createBufferSource();
    node.buffer = buffer;
    node.connect(other.destination);
    node.start();
    buffer = await other.startRendering();
  }
  const chunks = [], step = OPUS.sampleRate; // a second at a time
  let failed = null;
  const encoder = new AudioEncoder({
    output: (chunk) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      chunks.push({ type: chunk.type, timestamp: chunk.timestamp, data });
    },
    error: (error) => { failed = error; },
  });
  encoder.configure(OPUS);
  for (let at = 0; at < buffer.length && !failed; at += step) {
    const count = Math.min(step, buffer.length - at), data = new Float32Array(count * 2);
    for (const i of [0, 1]) data.set(buffer.getChannelData(i).subarray(at, at + count), i * count);
    const part = new AudioData({ format: "f32-planar", sampleRate: OPUS.sampleRate, numberOfFrames: count, numberOfChannels: 2, timestamp: at / OPUS.sampleRate * 1e6, data });
    encoder.encode(part);
    part.close();
  }
  if (!failed) await encoder.flush();
  if (encoder.state !== "closed") encoder.close();
  if (failed) throw failed;
  return { chunks, length: buffer.length };
}

async function unpackSound(context, { chunks, length }) {
  if (!window.AudioDecoder) return null;
  const buffer = context.createBuffer(2, length, OPUS.sampleRate), sides = [0, 1].map((i) => buffer.getChannelData(i));
  let at = 0, failed = null;
  const decoder = new AudioDecoder({
    output: (part) => {
      const count = Math.min(part.numberOfFrames, length - at);
      if (count > 0) {
        for (const i of [0, 1]) part.copyTo(sides[i].subarray(at, at + count), { planeIndex: i, frameCount: count, format: "f32-planar" });
      }
      at += part.numberOfFrames;
      part.close();
    },
    error: (error) => { failed = error; },
  });
  decoder.configure({ codec: OPUS.codec, sampleRate: OPUS.sampleRate, numberOfChannels: 2 });
  for (const chunk of chunks) decoder.decode(new EncodedAudioChunk(chunk));
  if (!failed) await decoder.flush();
  if (decoder.state !== "closed") decoder.close();
  if (failed) throw failed;
  return buffer;
}

// {buffer, gain}, or null when nothing can be heard or it was stopped. `at`: where it begins; undefined: automatic.
async function previewOf(of, each, over, at) {
  if (of.preview && at === undefined) {
    try {
      const file = filesOf(await packOf(of.id)).get(of.preview), buffer = await audio.decodeAudioData(await file.arrayBuffer());
      const sides = [0, 1].map((i) => buffer.getChannelData(Math.min(i, buffer.numberOfChannels - 1)));
      const peak = sides[0].reduce((most, value, k) => Math.max(most, Math.abs(value), Math.abs(sides[1][k])), 0);
      return { buffer, gain: Math.min(evenGain(sides, null, buffer.sampleRate), 1 / Math.max(peak, .01)) };
    } catch (error) {
      console.warn(error); // it is mixed instead
    }
  }
  const saved = await inPreviews("readonly", (store) => store.get(of.id));
  if (over()) return null;
  if (saved && saved.at === at) {
    const buffer = await unpackSound(audio, saved).catch((error) => console.warn(error));
    if (buffer) return { buffer, gain: 1 };
  }
  const buffer = await loadPreview(audio, of, each, PREVIEW, (part) => over() || showLoaded(part), over, at);
  if (!buffer) return null;
  if (screen !== "preview") keepPreview(of.id, at, buffer); // there it is only tried
  return { buffer, gain: 1 };
}

/* Playing it */

function stopListening() {
  clearTimeout(listenSoon);
  if (!listening) return;
  const { node, volume } = listening;
  listening = null;
  if (!node) return;
  volume.gain.cancelScheduledValues(audio.currentTime);
  volume.gain.setTargetAtTime(0, audio.currentTime, PREVIEW_FADE);
  node.stop(audio.currentTime + PREVIEW_FADE * 7);
}

// Not while a song is played, paused or heard in another way.
const mayListen = () => !run && !resting && !["", "loading", "paused", "calibrate", "chill", "preview"].includes(screen);

function autoListen() {
  clearTimeout(listenSoon);
  if (screen === "preview") return tryPart();
  if (!set.preview || !row || listening?.of === row.of) return;
  listenSoon = setTimeout(() => {
    if (mayListen() && !starting && !document.hidden && !importing) listen();
  }, PREVIEW_WAIT);
}

async function listen(at = previewTimes[row?.of.id]) {
  if (listening || !row?.each.audio) return;
  const { of, each } = row, mine = listening = { of }, over = () => listening !== mine;
  try {
    await audio.resume();
    if (over()) return;
    if (listened?.of !== of || listened.at !== at) {
      const found = await previewOf(of, each, over, at);
      if (over()) return;
      if (!found) throw new Error("none of the sounds can be read");
      listened = { of, at, ...found };
    }
    soundOut(); // makes the volumes
    playPart(mine);
    showLoaded(1);
  } catch (error) {
    console.warn(error); // the song can still be played
    if (over()) return;
    stopListening();
    if (screen === "preview") $("preview-part").textContent = "Nothing can be heard here.";
  }
}

// Once with a soft beginning and end, and then again.
function playPart(mine) {
  const { buffer, gain } = listened, node = audio.createBufferSource(), volume = audio.createGain();
  const now = audio.currentTime + .02, end = now + buffer.duration, soft = Math.min(2, buffer.duration / 4);
  node.buffer = buffer;
  volume.gain.setValueAtTime(0, now);
  volume.gain.linearRampToValueAtTime(gain, now + Math.min(.6, soft));
  volume.gain.setValueAtTime(gain, end - soft);
  volume.gain.linearRampToValueAtTime(0, end);
  node.connect(volume).connect(mixer.preview);
  node.onended = () => {
    volume.disconnect();
    if (listening === mine) playPart(mine);
  };
  node.start(now);
  Object.assign(mine, { node, volume });
}

function switchPreview() {
  keep("preview", !set.preview);
  if (set.preview) listen(); else stopListening();
  showListen();
}

function showListen() {
  const button = $("listen");
  button.hidden = !row?.each.audio;
  button.replaceChildren(icon(set.preview ? "listen" : "silent"));
  button.setAttribute("aria-label", "Preview");
  button.setAttribute("aria-pressed", String(set.preview));
}

/* Choosing the part: a window of fixed length over the wave of the chart. Its beginning goes to the nearest measure. */

let choice = null; // {of, at, end, length, wave, grip}: seconds; grip: from the beginning of the window to the finger

async function openPreview() {
  const { of, each } = row, mine = chart;
  const all = soundsOf(await chartFile(of, each), each.keys).map(([seconds]) => seconds).sort((a, b) => a - b);
  if (screen !== "info" || row?.of !== of || chart !== mine) return;
  const end = chart.bars[chart.bars.length - 1].end, length = Math.min(PREVIEW, end);
  choice = { of, at: 0, end, length, wave: null, grip: null };
  $("preview-name").textContent = titleOf(of);
  show("preview");
  movePreview(previewTimes[of.id] ?? (all.length ? busyPart(all, PREVIEW) : 0));
  tryPart();
}

function movePreview(time) {
  const { end, length } = choice, last = Math.max(0, end - length);
  const near = chart.bars.filter((bar) => bar.time <= last).reduce((best, bar) => (Math.abs(bar.time - time) < Math.abs(best - time) ? bar.time : best), 0);
  choice.at = Math.round(near * 1000) / 1000;
  showWindow();
}

function tryPart() {
  stopListening();
  if (choice) listen(choice.at);
}

// How much of a tried part is mixed; 1: it is heard.
function showLoaded(part) {
  if (screen !== "preview" || !choice) return;
  const { at, length } = choice;
  $("preview-part").textContent = `${clock(at)} to ${clock(at + length)}${part < 1 ? ` · Loading ${Math.floor(100 * part)}%` : ""}`;
}

function showWindow() {
  const node = $("preview-wave"), wide = node.clientWidth, tall = node.clientHeight, { at, end, length } = choice;
  $("preview-part").textContent = `${clock(at)} to ${clock(at + length)}`;
  node.setAttribute("aria-valuemax", String(Math.round(end - length)));
  node.setAttribute("aria-valuenow", String(Math.round(at)));
  node.setAttribute("aria-valuetext", clock(at));
  if (!wide) return;
  const bars = Math.floor(wide / 5), a = at / end * wide, b = (at + length) / end * wide;
  choice.wave ||= { heights: waveOf(chart, end, bars), g: painter(node, wide, tall, Math.min(devicePixelRatio || 1, 2)) };
  const { g, heights } = choice.wave;
  g.clearRect(0, 0, wide, tall);
  box(g, a, 0, b - a, tall, INK.key);
  heights.forEach((height, i) => {
    const x = (i + .5) * wide / bars, high = Math.max(2, height * (tall - 24));
    box(g, x - 1.5, (tall - high) / 2, 3, high, "#fff", x >= a && x <= b ? 1 : .3);
  });
}

// `at`: where it begins from now on, null for automatic, undefined to leave it as it was.
function closePreview(at) {
  const { of } = choice;
  choice = null;
  if (at === null) delete previewTimes[of.id];
  else if (at !== undefined) previewTimes[of.id] = at;
  if (at !== undefined) keepAs(PREVIEWS, previewTimes);
  if (typeof at === "number" && listened?.of === of && listened.at === at) keepPreview(of.id, at, listened.buffer);
  if (listened?.of !== of || listened.at !== previewTimes[of.id]) stopListening();
  openInfo(); // it goes on there, or the usual one begins
}

{
  const node = $("preview-wave");
  const timeAt = (event) => {
    const { left, width } = node.getBoundingClientRect();
    return (event.clientX - left) / width * choice.end;
  };
  node.addEventListener("pointerdown", (event) => {
    if (!choice) return;
    node.setPointerCapture(event.pointerId);
    const time = timeAt(event), { at, length } = choice, inside = time >= at && time <= at + length;
    choice.grip = inside ? time - at : length / 2; // elsewhere the window comes to the finger
    stopListening();
    if (!inside) movePreview(time - choice.grip);
  });
  node.addEventListener("pointermove", (event) => {
    if (choice && choice.grip !== null) movePreview(timeAt(event) - choice.grip);
  });
  for (const name of ["pointerup", "pointercancel"]) {
    node.addEventListener(name, () => {
      if (!choice || choice.grip === null) return;
      choice.grip = null;
      tryPart();
    });
  }
  node.addEventListener("keydown", (event) => {
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
    if (!step || !choice) return;
    event.preventDefault();
    const next = chart.bars.filter((bar) => (bar.time - choice.at) * step > .01);
    if (next.length) movePreview(next[step > 0 ? 0 : next.length - 1].time);
    tryPart();
  });
  new ResizeObserver(() => {
    if (!choice) return;
    choice.wave = null;
    showWindow();
  }).observe(node);
}
$("info-preview").addEventListener("click", openPreview);
$("preview-cancel").addEventListener("click", () => closePreview());
$("preview-usual").addEventListener("click", () => closePreview(null));
$("preview-use").addEventListener("click", () => closePreview(choice.at));
