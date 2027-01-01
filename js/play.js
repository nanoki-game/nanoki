"use strict";

// The game. The app is always sideways; only a browser window that is taller than wide shows the upright form.
// Each key plays the sound of its note; the rest of the song is mixed into one piece of music.
const EARLY = "#5cb8ff", LATE = "#ff9f43";
// The gauge, in percent. For Easy and Normal, `fill` is a share of what the chart's #TOTAL gives each note, and 80 at
// the end is a clear. The others start full and end the song at 0. The numbers are those of LR2, which has no
// EX-Hard: it loses twice as much as Hard here. `lose` is for Bad, Miss and a tap where no note is near, which costs
// half as much as in LR2.
const GAUGES = {
  easy: { name: "Easy", start: 20, fill: 1.2, lose: [3.2, 4.8, .8], color: "#4cc46e" },
  normal: { name: "Normal", start: 20, fill: 1, lose: [4, 6, 1], color: "#f2f2f2" },
  hard: { name: "Hard", start: 100, hit: .1, lose: [6, 10, 1], color: "#ff5964", last: true, ease: .6 }, // `ease`: from 30 down
  exhard: { name: "EX-Hard", start: 100, hit: .1, lose: [12, 20, 2], color: "#ae7bff", last: true, ease: 1 },
};
const CLEARS = ["", ...Object.keys(GAUGES)]; // from least to most, as kept in the records
const ENOUGH = 80;
const KEYBOARD = { 7: ["ShiftLeft", "KeyS", "KeyD", "KeyF", "Space", "KeyJ", "KeyK", "KeyL"],
  5: ["ShiftLeft", "KeyD", "KeyF", "Space", "KeyJ", "KeyK"] };

/* Settings, kept in this browser */

const STORE = "bms-play-test"; // the first name of the game; changing it would lose the settings and results
// Arcade games show the time in view as a green number: 600 for one second.
const showSpeed = (v) => [`${v.toFixed(2)} s`, `Green ${Math.round(v * 600)}`];
const ms = (v) => [`${v} ms`];
const showShare = (v) => [v ? `${v}%` : "Off"];
const SETTINGS = [
  { tab: "Play", id: "visible", name: "Note time", hint: "How long a note is in view. Less is faster.", value: .8, min: .2, max: 2, step: .02, show: showSpeed },
  { id: "judge", name: "Judging", hint: "Easy is the standard. The others are unranked: no result is kept.", value: "easy", choices: Object.entries(STRICT) },
  { id: "gauge", name: "Gauge", hint: "Easy and Normal need 80% at the end. Hard and EX-Hard stop at 0%.", value: "normal", choices: Object.entries(GAUGES).map(([id, { name }]) => [id, name]) },
  { id: "order", name: "Lanes", hint: "Random mixes the keys anew each time. The scratch stays.", value: "off", choices: [["off", "Normal"], ["mirror", "Mirror"], ["random", "Random"]] },
  { id: "autoScratch", name: "Auto scratch", hint: "The scratch becomes thin, so the keys get wider.", value: false },
  { id: "auto", name: "Autoplay", value: false },
  { tab: "Display", id: "cover", name: "SUDDEN+", hint: "Covers the top of the lanes. Notes slow down to keep the note time.", value: 0, min: 0, max: 70, step: 5, show: showShare },
  { id: "film", name: "Video", hint: "The song's video or pictures behind the lanes, when it has them.", value: true },
  { id: "filmSize", name: "Video size", hint: "Fill the screen cuts off what does not fit.", value: "whole", choices: [["whole", "Whole picture"], ["fill", "Fill the screen"]] },
  { id: "dim", name: "Video darkness", hint: "Darker makes the notes easier to see.", value: 70, min: 0, max: 95, step: 5, show: showShare },
  { id: "laneArt", name: "Title card", hint: "The song's #BACKBMP in the lanes, until the first notes come.", value: true },
  { id: "showScore", name: "Score", hint: "What grades and best results go by. Nanoki counts misses, EX score timing.", value: "nanoki", choices: [["nanoki", "Nanoki"], ["ex", "EX score"]] },
  { id: "chase", name: "Compare with best", hint: "Blue: ahead of your best result. Red: behind.", value: "combo", choices: [["combo", "Beside combo"], ["lanes", "Beside lanes"], ["off", "Off"]] },
  { id: "backdrop", name: "Songs without a picture", hint: "What the list, the waiting screen and the result show.", value: "film", choices: [["film", "Video"], ["color", "Color"], ["plain", "Black"]] },
  { id: "effects", name: "Effects", hint: "Movement when you hit notes and change screens.", value: !matchMedia("(prefers-reduced-motion: reduce)").matches },
  { id: "fps", name: "Show FPS", value: false },
  { tab: "Keys", id: "layout", name: "Rows", upright: true, value: "rows", choices: [["rows", "Two rows"], ["even", "One row"]] },
  { id: "height", name: "Height", upright: true, value: 37, min: 20, max: 55, step: 1, show: (v) => [`${v}%`] },
  { id: "spread", name: "Lane width", hint: "At 100% the lanes just fit the screen.", upright: false, value: 100, min: 50, max: 100, step: 5, show: showShare },
  { id: "open", name: "Compact Mode", hint: "No lines between the keys, and wider notes where there is room. It has its own results.", value: false, off: true }, // beside Sort in song select
  { id: "slide", name: "Slide across keys", hint: "Each key a finger slides onto is pressed.", value: true },
  { id: "aim", name: "Help at the edges", hint: "A touch just beside a key counts for it when only that key has a note.", value: true },
  { id: "side", name: "Scratch side", value: "left", choices: [["left", "Left"], ["right", "Right"]] },
  { id: "keepFilm", name: "Include videos", hint: "They play behind the notes and take more space.", value: true, off: true }, // shown while importing
  // The archive tools: which kinds of files to take, and where to put them.
  { id: "takeCharts", name: "Charts", value: true, off: true },
  { id: "takeSounds", name: "Sounds", value: true, off: true },
  { id: "takePictures", name: "Pictures", value: true, off: true },
  { id: "takeVideos", name: "Videos", value: true, off: true },
  { id: "takeOthers", name: "Other files", value: false, off: true },
  { id: "makeZips", name: "ZIP files", hint: "In Documents/Nanozi, to share or keep.", value: true, off: true },
  { id: "makeOne", name: "Everything in one ZIP", hint: "A new one begins after each 1 GB.", value: false, off: true },
  { id: "makeFolders", name: "Song folders", hint: "In Documents/Nanoki, where Scan finds them.", value: false, off: true },
  { tab: "Sound", id: "volume", name: "Volume", value: 100, min: 0, max: 100, step: 5, show: showShare },
  { id: "musicVolume", name: "Music volume", hint: "With key sounds off, this is everything.", value: 100, min: 0, max: 100, step: 5, show: showShare },
  { id: "preview", name: "Preview", hint: "A part of the chosen song plays in all menus.", value: true },
  { id: "keyVolume", name: "Key volume", value: 100, min: 0, max: 100, step: 5, show: showShare },
  { id: "keySounds", name: "Key sounds", hint: "A note is heard when you press it. Off: all notes are heard on time.", value: false },
  { id: "music", name: "Music offset", hint: "Raise it when notes come before the sound.", value: 0, min: -300, max: 500, step: 5, show: ms },
  { id: "touch", name: "Touch offset", hint: "Raise it when your hits are judged late.", value: 0, min: -200, max: 200, step: 5, show: ms },
];
const TABS = [...new Set(SETTINGS.map((s) => s.tab).filter(Boolean)), "Data"];
let settingsTab = TABS[0];
const set = Object.fromEntries(SETTINGS.map((s) => [s.id, s.value]));
function takeSettings(saved) {
  if (saved.chase === false) saved.chase = "off"; // in 0.63 it was on or off
  for (const s of SETTINGS) {
    const value = saved[s.id];
    if (s.choices ? s.choices.some(([v]) => v === value) : !s.step ? typeof value === "boolean" : value >= s.min && value <= s.max) set[s.id] = value;
  }
}
try { takeSettings(JSON.parse(localStorage.getItem(STORE)) || {}); } catch { /* storage is off or empty */ }

function keep(id, value) {
  set[id] = value;
  try { localStorage.setItem(STORE, JSON.stringify(set)); } catch { /* not kept */ }
}

function change(id, value) {
  keep(id, value);
  showSettings();
  setVolumes();
  if (id === "preview") {
    if (value) autoListen(); else stopListening();
    showListen();
  }
  if (film) showFilm(set.film);
  layOut();
}

function settingRow(s) {
  const row = element("div", "setting"), text = element("div", "", s.name);
  if (s.hint) text.append(element("small", "", s.hint));
  const button = (key, value, label) => {
    const node = element("button");
    node.type = "button";
    node.dataset.key = `${s.id}${key}`;
    node.setAttribute("aria-label", label);
    node.addEventListener("click", () => change(s.id, value));
    return node;
  };
  let control;
  if (s.choices) {
    control = element("div", "segments");
    for (const [value, label] of s.choices) {
      const node = button(value, value, `${s.name}: ${label}`);
      node.textContent = label;
      node.setAttribute("aria-pressed", String(set[s.id] === value));
      control.append(node);
    }
  } else if (s.step) {
    control = element("div", "stepper");
    const step = (way, word, mark) => {
      const next = Math.round((set[s.id] + way * s.step) * 100) / 100;
      const node = button(way, next, `${s.name}: ${word}`);
      node.append(icon(mark));
      node.disabled = next < s.min || next > s.max;
      return node;
    };
    const [value, more] = s.show(set[s.id]), output = element("output", "", value);
    if (more) output.append(element("small", "", more));
    control.append(step(-1, "less", "minus"), output, step(1, "more", "plus"));
  } else {
    control = button("", !set[s.id], s.name);
    control.className = "switch";
    control.setAttribute("role", "switch");
    control.setAttribute("aria-checked", String(set[s.id]));
  }
  row.append(text, control);
  return row;
}

function showSettings() {
  document.body.classList.toggle("moving", set.effects);
  const focused = document.activeElement?.dataset.key, place = document.activeElement?.closest("#options");
  $("settings-tabs").replaceChildren(...TABS.map((name) => {
    const node = element("button", "", name);
    node.type = "button";
    node.dataset.key = `tab${name}`;
    node.setAttribute("aria-pressed", String(name === settingsTab));
    node.addEventListener("click", () => {
      settingsTab = name;
      dataNews = "";
      $("settings").scrollTop = 0;
      showSettings();
    });
    return node;
  }));
  let tab = "";
  const mine = SETTINGS.filter((s) => (tab = s.tab || tab) === settingsTab && !s.off && (s.upright === undefined || s.upright !== sideways));
  $("settings").replaceChildren(...(settingsTab === "Data" ? dataRows() : mine.map(settingRow)));
  $("import-film").replaceChildren(settingRow(SETTINGS.find((s) => s.id === "keepFilm")));
  if (settingsTab === "Sound") {
    const row = element("div", "setting"), text = element("div", "", "Find the offsets"), button = element("button", "", "Start");
    text.append(element("small", "", "Tap along for half a minute, with the speaker or headphones that you play with."));
    button.type = "button";
    button.addEventListener("click", openCalibration);
    row.append(text, button);
    $("settings").append(row);
  }
  if (focused) (place || $("import-film")).querySelector(`[data-key="${focused}"]`)?.focus();
}

// What the game keeps on this device.
let dataNews = ""; // how the last backup went
function dataRows() {
  const fact = (name, hint, value) => {
    const row = element("div", "setting"), text = element("div", "", name);
    text.append(element("small", "", hint));
    row.append(text, value);
    return row;
  };
  const button = (label, act) => {
    const node = element("button", "", label);
    node.type = "button";
    node.dataset.key = `data${label}`;
    node.addEventListener("click", act);
    return node;
  };
  const best = Object.keys(records).length;
  const songs = new Set(rows.map((one) => one.of)).size, space = button("View", openSpace), news = element("p", "", dataNews);
  space.disabled = !songs || !!run; // not in the middle of a song
  const folder = button("Change", () => { // it is scanned at once
    openImport();
    runImport("other");
  }), open = button("Open", () => tellData(restore));
  const back = button("Save", () => tellData(backUp)), clear = button("Delete", () => { // a second tap, so that a slip deletes nothing
    if (!clear.classList.contains("sure")) {
      clear.classList.add("sure");
      clear.textContent = "Tap again";
      setTimeout(() => {
        clear.classList.remove("sure");
        clear.textContent = "Delete";
      }, 3000);
      return;
    }
    records = {};
    keepRecords();
    dataNews = "All results are deleted.";
    showSettings();
  });
  back.disabled = !hasBackup();
  const updating = button("Update", () => tellData(takeUpdate)), undo = sureButton("Undo", () => {
    if (AndroidApp.updateReset()) startAgain(); else tellData(() => "That did not work.");
  });
  folder.disabled = open.disabled = updating.disabled = undo.disabled = !!run; // not in the middle of a song
  clear.disabled = !best;
  news.setAttribute("role", "status");
  return [
    fact("Songs", `${songs} on this device. See how much space each one takes, and delete what you do not need.`, space),
    ...canScan() ? [fact("Song folder", AndroidApp.folder() || "Not chosen yet. Import songs, Scan reads what is new in it.", folder)] : [],
    fact("Back up", `${best ? `Results of ${best} ${best === 1 ? "chart" : "charts"}, courses, settings and choices, but not the songs.` : "Results, courses, settings and choices, but not the songs."}${canCopy() ? ` A copy is always kept in ${COPIES}.` : ""}`, back),
    fact("Restore", canCopy() ? `Open the files in ${COPIES}. The better result of each chart stays.` : "Adds what is in a backup. The better result of each chart stays.", open),
    fact("Delete all results", "Back them up first to keep them.", clear),
    ...window.AndroidApp?.version?.() ? [fact("Version", `Nanoki ${AndroidApp.version()}. An update is a small file that ends in .update. Songs and results stay.`, updating)] : [],
    ...window.AndroidApp?.isUpdated?.() ? [fact("Undo updates", "Goes back to the version that was installed as an app.", undo)] : [],
    news,
  ];
}

/* Updates: newer pages for the Android app, see Updates.java */

let updateDone = null;
function updated(name, problem) { // called by the Android app
  updateDone?.([name, problem]);
  updateDone = null;
}

async function takeUpdate() {
  const files = await chooseFiles(false);
  if (!files.length) return "";
  const [name, problem] = await new Promise((resolve) => {
    updateDone = resolve;
    AndroidApp.update();
  });
  if (problem) return problem;
  sessionStorage.setItem("updated", name);
  startAgain();
  return `Nanoki ${name} starts…`;
}

function startAgain() {
  keepCopy();
  stopListening();
  setTimeout(() => AndroidApp.restart(), 300);
}

// After the songs are read: this version works. What became of an update is told where the player asked for it.
function tellStarted() {
  if (!window.AndroidApp?.started) return;
  AndroidApp.started();
  const failed = AndroidApp.updateFailed(), name = sessionStorage.getItem("updated");
  sessionStorage.removeItem("updated");
  if (!failed && name !== AndroidApp.version()) return;
  dataNews = failed ? `Nanoki ${failed} did not start, so ${AndroidApp.version()} is back.` : `Updated to Nanoki ${name}.`;
  settingsTab = "Data";
  showSettings();
  openSettings();
}

async function tellData(act) {
  try {
    dataNews = await act();
  } catch (error) {
    console.error(error);
    dataNews = error instanceof ImportError ? error.message : "That did not work.";
  }
  if (settingsTab === "Data") showSettings();
}

/* Screens. No screen at all is the game itself. */

let screen = "home", cameFrom = "home", importFrom = "home"; // where Settings and Import go back to
function show(name) {
  const from = screen;
  screen = name;
  if (resting && name !== "results" && name !== "options") fadeMusic();
  if (!mayListen()) stopListening();
  for (const node of document.querySelectorAll(".screen")) node.hidden = node.id !== name;
  $("tools").hidden = name !== "";
  setMore(false);
  if (["home", "menu", "results"].includes(name)) setTimeout(keepCopy, 1500);
  if (name === "home") choosing = null;
  if (name === "home" || name === "menu") setTimeout(filesGiven);
  if (name !== "preview") autoListen(); // that screen begins by itself
  if (name === "menu") showList(); // there may be a new best, or another way of judging
  if (name === "menu" && ["home", "chill"].includes(from) && row) $("list").children[visibleRows().indexOf(row)]?.scrollIntoView({ block: "center" });
  draw();
}

function openSettings() {
  cameFrom = screen;
  $("later").hidden = screen !== "paused";
  show("options");
}

function leave() {
  const back = tour ? "courses" : "menu";
  run = practice = tour = null;
  pace = 1;
  closeFilm();
  show(back);
  if (back === "courses") showCourses();
}

// One step back; false on the home screen, where the app closes. The Android app calls this.
function goBack() {
  if (playing || ending) pause();
  else if (screen === "loading") {
    starting = 0;
    leave();
  } else if (screen === "import") closeImport();
  else if (screen === "archives") closeTools();
  else if (screen === "calibrate") closeCalibration();
  else if (screen === "options") show(cameFrom);
  else if (screen === "home") return false;
  else if (screen === "adjust") closeAdjust(false);
  else if (screen === "frame") closeFrame();
  else if (screen === "practice") closePractice();
  else if (screen === "preview") closePreview();
  else if (screen === "space") show("options");
  else if (["collections", "putting"].includes(screen)) backToSongs();
  else if (screen === "collection") closeEditing();
  else if (screen === "delete") openInfo();
  else if (screen === "info") show("menu");
  else if (screen === "chill") return backFromChill();
  else if (screen === "courses") return backFromCourses();
  else if (screen !== "menu") leave();
  else if (!$("more").hidden) setMore(false);
  else if (!$("finder").hidden) closeSearch();
  else if (choosing) openCourses();
  else if (tab !== "insane" || !leaveInsane()) show("home");
  return true;
}

/* Where everything is. Lane 0 is the scratch. */

const canvas = $("game");
let song = null, saved = null, chart = null, lanes = [], mainBpm = 120, run = null, playing = false;
let g, scale = 1, width = 0, height = 0, line = 0, left = 0, right = 0;
let columns = []; // for each lane: x and width of its notes
let keys = [];    // for each lane: the rectangle drawn as its key
let zones = [];   // for each lane: the rectangle to press
let sideways = false; // wider than tall: tilted lanes without keys, tapped at the line

// A scratch that the game plays needs no room for a finger.
const thinScratch = () => (run ? !run.mine[0] && run.mine[1] : set.autoScratch && !set.auto);

const scratchIsKey = () => sideways && !thinScratch(); // then it is tapped, not turned

const GAUGE = 16; // the room for the gauge beside the lanes
const EDGE = 12;
function layOut() {
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  if (!width || !height) return;
  scale = Math.min(devicePixelRatio || 1, 2);
  g = painter(canvas, width, height, scale);
  sideways = width > height;
  line = Math.round(height * (sideways ? .8 : 1 - set.height / 100));
  $("options").style.setProperty("--panel", line >= 520 && lanes.length ? `${line - 12}px` : "100%");
  // Sideways the lanes are widest at the bottom edge. A little room is left there, as Android has gestures at the sides.
  const widest = Math.min(width - 2 * EDGE, height * 1.8) / (FAR + (1 - FAR) * height / line);
  const all = sideways ? widest * set.spread / 100 : Math.min(width, height * .75), wide = all - GAUGE, count = lanes.length - 1;
  left = (width - all) / 2 + (set.side === "right" ? GAUGE : 0); // the gauge is away from the scratch
  right = left + wide;
  if (count > 0) {
    const mirror = set.side === "right";
    const disc = thinScratch() ? wide * .05 : sideways ? wide / (count + 1) : set.layout === "rows" ? wide * .2 : wide * 1.35 / (count + 1.35);
    const from = mirror ? left : left + disc, area = wide - disc, lane = area / count;
    columns = lanes.map((_, i) => (i ? { x: from + (i - 1) * lane, w: lane }
      : { x: mirror ? right - disc : left, w: disc }));
    const top = line + 14, tall = height - top - 12; // off the edge, where Android has gestures
    keys = columns.map(({ x, w }, i) => {
      if (!i || set.layout === "even") return { x, y: top, w, h: tall };
      const size = area / Math.ceil(count / 2); // odd keys touch each other; even keys sit between them
      return i % 2 ? { x: from + (i - 1) / 2 * size, y: top + tall * .46, w: size, h: tall * .54 }
        : { x: from + (i / 2 - .42) * size, y: top, w: size * .84, h: tall * .46 };
    });
    zones = sideways ? columns.map(({ x, w }) => ({ x, y: 0, w, h: height })) : keys;
    makeBackdrop();
  }
  draw();
}

const awayFrom = (key, x, y) =>
  Math.hypot(Math.max(key.x - x, 0, x - key.x - key.w), Math.max(key.y - y, 0, y - key.y - key.h));

// The key nearest to a touch, so a finger between two keys still counts.
const onKeys = (y) => y >= (sideways ? line / 2 : line - 24); // higher up only the scratch of Compact is swiped
function laneAt(x, y) {
  if (!zones.length || !onKeys(y)) return -1;
  let best = -1, least = 60;
  zones.forEach((key, i) => {
    if (!i && thinScratch()) return;
    const away = awayFrom(key, x, y);
    if (away < least) [best, least] = [i, away];
  });
  return best;
}

// The tilted lanes get wider on the way down, also below the line. This is where a touch would be on the line.
function placeOf({ clientX: x, clientY: y }) {
  const middle = (left + right) / 2;
  return [sideways ? middle + (x - middle) / (FAR + (1 - FAR) * y / line) : x, y];
}

// Fingers stray from narrow keys. When the touched key has no note to hit, a key right beside the touch that has one
// gets the press.
const REACH = .35; // how far beside a key, as a share of its width
function aim(x, y, ms) {
  const touched = laneAt(x, y);
  if (touched > 0 && playing && isOpen()) {
    const again = run.held.findIndex((note, lane) => { // a long note that waits for its finger after a pause
      const { x: from, w } = note && lane ? spanOf(note, lane) : {};
      return note && lane && run.mine[lane] && !down[lane] && x >= from && x <= from + w;
    });
    const under = noteUnder(x, ms, run.within[again > 0 ? 1 : 2]);
    if (under > 0 || again > 0) return under > 0 ? under : again;
    const later = noteUnder(x, ms, NEAR * pace);
    return later < 0 ? touched : later;
  }
  if (touched < 0 || !playing || !set.aim) return touched;
  const time = touchTime(ms);
  const off = (lane) => (run.mine[lane] ? Math.min(...run.queues[lane].slice(run.next[lane], run.next[lane] + 3)
    .map((note) => (note.done ? Infinity : Math.abs(time - note.time)))) : Infinity);
  let best = touched, least = run.within[2]; // near enough for a Good
  if (off(touched) <= least) return touched;
  zones.forEach((key, lane) => {
    if (lane === touched || awayFrom(key, x, y) > key.w * REACH) return;
    const error = off(lane);
    if (error <= least) [best, least] = [lane, error];
  });
  return best;
}

/* Music and its clock */

let audio = null, buffer = null, source = null, startAt = 0, startFrom = 0;
let gap = null, latency = 0;
let pace = 1; // how fast the song goes: less than 1 only in Practice
let sounds = null; // from loadSounds(): the music, the sounds of the notes, and how loud they are
const LIMITER = .006; // seconds that the browser's limiter holds the sound back
const ringing = new Map(); // for each sound of a key: what is playing it

// The audio clock moves in jumps; the clock of the page and of touches does not. The
// distance between them is followed slowly, so notes move smoothly and stay with the music.
function readClock() {
  const raw = audio.currentTime - performance.now() / 1000;
  const late = (audio.outputLatency || audio.baseLatency || 0) + (sounds?.live ? LIMITER : 0);
  if (gap === null || Math.abs(raw - gap) > .06) [gap, latency] = [raw, late];
  gap += (raw - gap) * .04;
  latency += (late - latency) * .04;
}
// The place in the song that is heard at a time of the page's clock, in milliseconds.
const songTime = (ms) => (ms / 1000 + gap - latency - startAt - set.music / 1000) * pace + startFrom;
const touchTime = (ms) => songTime(ms) - set.touch / 1000 * pace;

function stopMusic() {
  resting = false;
  if (source) source.stop();
  source = null;
  for (const { node } of ringing.values()) node.stop();
  ringing.clear();
}

// The music after the last note goes on in the results. Then, or when they are left, the preview begins.
let resting = false;
function letRest() {
  resting = true;
  if (source) source.stop(Math.max(audio.currentTime, startAt + (heardUntil(buffer) - startFrom) / pace)); // not through silence
  restOver();
}

function restOver() {
  if (!resting || source || ringing.size) return;
  resting = false;
  autoListen();
}

// Let go of what is heard. `fall`: over how many seconds it also gets slower and deeper, like a record that is stopped.
function fadeMusic(fall = 0) {
  resting = false;
  if (!source && !ringing.size) return;
  const now = audio.currentTime, soft = audio.createGain(), end = now + (fall || PREVIEW_FADE * 7);
  soft.connect(mixer.music);
  if (source) {
    source.disconnect();
    source.connect(soft);
  }
  for (const gain of [soft.gain, ...[...ringing.values()].map(({ volume }) => volume.gain)]) {
    if (!fall) gain.setTargetAtTime(0, now, PREVIEW_FADE);
    else {
      gain.setValueAtTime(1, now);
      gain.linearRampToValueAtTime(0, end);
    }
  }
  for (const node of [source, ...[...ringing.values()].map((one) => one.node)]) {
    if (!node) continue;
    if (fall) {
      node.playbackRate.setValueAtTime(pace, now);
      node.playbackRate.linearRampToValueAtTime(pace * .3, end);
    }
    node.stop(end);
  }
  source = null;
  ringing.clear();
}

// Where the last sound of a piece of music ends, in seconds.
function heardUntil(music) {
  let last = 0;
  for (let i = 0; i < music.numberOfChannels; i += 1) {
    const data = music.getChannelData(i);
    let at = data.length - 1;
    while (at > last && Math.abs(data[at]) < .002) at -= 1;
    last = Math.max(last, at);
  }
  return last / music.sampleRate;
}

function startMusic(from) {
  stopMusic();
  gap = null;
  startAt = audio.currentTime + .05;
  startFrom = from;
  if (!buffer || from >= buffer.duration) return;
  const node = source = audio.createBufferSource();
  source.onended = () => {
    if (source === node) source = null;
    restOver();
  };
  source.buffer = buffer;
  source.playbackRate.value = pace;
  source.connect(soundOut());
  if (from < 0) source.start(startAt - from / pace); else source.start(startAt, from);
}

// Music and keys have their own volume. With key sounds, both pass a limiter; the volume of all comes after it.
let mixer = null;
function soundOut() {
  if (!mixer) {
    const node = () => audio.createGain();
    mixer = { music: node(), keys: node(), level: node(), all: node(), preview: node() };
    mixer.keys.connect(mixer.level);
    mixer.level.connect(new DynamicsCompressorNode(audio, { threshold: -3, knee: 0, ratio: 20, attack: .001, release: .1 }))
      .connect(mixer.all);
    mixer.preview.connect(mixer.all);
    mixer.all.connect(audio.destination);
  }
  mixer.level.gain.value = sounds?.gain ?? 1;
  mixer.music.disconnect();
  mixer.music.connect(sounds?.live ? mixer.level : mixer.all);
  setVolumes();
  return mixer.music;
}

function setVolumes() {
  if (!mixer) return;
  for (const [node, value] of [[mixer.music, set.musicVolume], [mixer.preview, set.musicVolume], [mixer.keys, set.keyVolume], [mixer.all, set.volume]]) {
    node.gain.value = (value / 100) ** 2; // closer to how loud it seems
  }
}

// Play the sound of a note at once, or at a time of the song that is still to come. The same sound does not overlap itself.
function ring(sound, at = -Infinity) {
  if (!sound || !mixer) return;
  const now = audio.currentTime, before = ringing.get(sound);
  if (before) {
    before.volume.gain.setTargetAtTime(0, now, .002);
    before.node.stop(now + .02);
  }
  const node = audio.createBufferSource(), volume = audio.createGain();
  node.buffer = sound;
  node.playbackRate.value = pace;
  node.connect(volume).connect(mixer.keys);
  node.onended = () => {
    volume.disconnect();
    if (ringing.get(sound)?.node === node) ringing.delete(sound);
    restOver();
  };
  node.start(Math.max(now, startAt + (at - startFrom) / pace));
  ringing.set(sound, { node, volume });
}

/* Judging */

const byItself = () => chill.on || set.auto; // the game plays all lanes
const byHand = (lane) => !byItself() && !(set.autoScratch && !lane); // the player presses this lane

// Where each lane of the chart is played. Only the keys move.
function placesOf(order) {
  const places = lanes.map((_, i) => i), last = lanes.length - 1;
  if (order === "mirror") return places.map((i) => i && last + 1 - i);
  if (order === "random") for (let i = last; i > 1; i -= 1) {
    const other = 1 + Math.floor(Math.random() * i);
    [places[i], places[other]] = [places[other], places[i]];
  }
  return places;
}

// A long note counts twice: its beginning and its end. In Practice not when it ends after the part.
const hasEnd = ({ hold }) => !!hold && !(practice && hold.endTime >= practice.to);
function totalsOf(queues) {
  const notes = queues.flat();
  return { notes: notes.length, total: notes.length + notes.filter(hasEnd).length }; // before 0.83 only `notes` counted
}

function newRun() {
  const places = placesOf(chill.on ? "off" : set.order);
  const queues = lanes.map(() => []);
  const ends = new Map(chart.holds.map((h) => [`${h.lane}:${h.beat}`, h]));
  const counts = lanes.map(() => 0);
  let slot = 0; // where a note stands in `taps`, see score.js
  for (const note of chart.notes) {
    const queue = queues[places[note.lane]], sound = sounds?.keys[note.lane]?.[counts[note.lane]];
    counts[note.lane] += 1;
    if (practice && (note.time < practice.from - 1e-6 || note.time >= practice.to)) continue;
    const one = { time: note.time, beat: note.beat, hold: ends.get(`${note.lane}:${note.beat}`), sound, done: false };
    queue.push(one);
    if (!byHand(places[note.lane]) && !byItself()) continue;
    one.slot = slot;
    slot += hasEnd(one) ? 2 : 1;
  }
  spreadNotes(queues);
  return {
    open: set.open, queues, next: lanes.map(() => 0), held: lanes.map(() => null), mine: lanes.map((_, i) => byHand(i)),
    ...totalsOf(queues.filter((_, i) => byHand(i) || byItself())),
    counts: [0, 0, 0, 0, 0], early: 0, late: 0, errors: [],
    taps: Array(slot).fill(UNSEEN), story: [], marks: [], combo: tour?.combo || 0, best: tour?.combo || 0, points: 0, last: null, empty: 0, life: tour ? tour.life : GAUGES[set.gauge].start, gauge: tour ? "course" : set.gauge, dead: false, order: { mirror: "Mirror", random: "Random" }[set.order], judging: set.judge, within: WINDOWS[set.judge].map((most) => most * pace), time: -2, gaps: [], assisted: set.auto ? "Autoplay" : set.autoScratch ? "Auto scratch" : set.judge !== "easy" ? "Unranked" : "", // with any of them no result is kept
  };
}

const glow = []; // for each lane: when it was last lit, on the page's clock
const flash = []; // for each lane: when a note was last hit, and how well
const down = lanes.map(() => 0);

const EMPTY = 5; // what an empty tap costs is after the judgments
function feed(judge) {
  const { fill, hit, lose, last, ease } = GAUGES[run.gauge];
  if (run.dead || practice) return;
  if (judge < 3) {
    const each = last ? hit : fill * (rules.total ?? usualTotal(run.notes)) / Math.max(run.total, 1);
    run.life = Math.min(100, run.life + (judge < 2 ? each : each / 2));
  } else run.life = Math.max(last ? 0 : 2, run.life - lose[judge - 3] * (last && run.life <= 30 ? ease : 1));
  if (last && run.life <= 0) run.dead = true;
  run.story.push([run.time, run.life]);
}
const USUAL = { total: null };
let rules = USUAL; // of the chart that is loaded
const usualTotal = (notes) => 160 + (notes + Math.min(200, Math.max(0, notes - 400))) * .16; // LR2's, for charts without it
const percent = (life) => (life > 0 && life < 1 ? 1 : Math.floor(life + 1e-9)); // never 80 before it is, nor 0
const isClear = ({ gauge, life, dead }) => (GAUGES[gauge].last ? !dead : life >= ENOUGH - 1e-9);

function score(lane, note, judge, error) {
  if (run.held[lane]) endHold(lane, 0); // the next note is there already, so it was held long enough
  note.done = true;
  count(judge);
  feed(judge);
  if (judge && judge < MISS) run[error < 0 ? "early" : "late"] += 1;
  run.last = { judge, error, at: performance.now(), note };
  run.marks.push([note.time, error / pace, judge]);
  run.taps[note.slot] = judge;
  if (judge < 3) flash[lane] = { at: performance.now(), judge, note };
  if (note.hold && judge < 3) run.held[lane] = note;
  else if (hasEnd(note)) { // its end is missed too, which costs the gauge nothing more
    count(MISS);
    run.marks.push([note.time, 0, MISS]);
    run.taps[note.slot + 1] = MISS;
  }
}

function count(judge) {
  run.counts[judge] += 1;
  run.points += JUDGES[judge]?.points || 0;
  run.combo = judge < 3 ? run.combo + 1 : 0;
  run.best = Math.max(run.best, run.combo);
}

// The end of a long note: a Perfect when it was held until there, else a Miss.
function endHold(lane, judge) {
  const note = run.held[lane];
  run.held[lane] = null;
  if (!hasEnd(note)) return;
  count(judge);
  feed(judge);
  run.last = { judge, error: 0, at: performance.now() };
  run.marks.push([run.time, 0, judge, true]);
  run.taps[note.slot + 1] = judge;
  if (judge < 3) flash[lane] = { at: performance.now(), judge, note };
}

// A tap on a key while no note of that key is near, between the first and the last note of the song. The scratch is left
// out, because a finger rests on it before it swipes.
const NEAR = .25;
function isEmpty(lane, time) {
  if (!lane || run.held[lane] || time < chart.notes[0].time || time > chart.last) return false;
  if (isOpen() && flickNear(time, .5 * pace)) return false; // the finger came to swipe
  return !run.queues[lane].some(({ time: from, hold }) => time > from - NEAR * pace && time < (hold?.endTime ?? from) + NEAR * pace);
}

function press(lane, ms, slid) {
  glow[lane] = performance.now();
  if (!playing || !run.mine[lane]) return;
  const time = touchTime(ms), queue = run.queues[lane];
  let i = run.next[lane];
  while (queue[i]?.done) i += 1;
  // A note that is already well past gives way to a nearer one after it.
  while (queue[i + 1] && time - queue[i].time > run.within[2]
    && Math.abs(time - queue[i + 1].time) < time - queue[i].time) {
    score(lane, queue[i], MISS, 0);
    i += 1;
  }
  run.next[lane] = i;
  const note = queue[i];
  ring((note || queue[i - 1])?.sound); // also when the press is too early or late to count
  if (!slid && isEmpty(lane, time)) { // keeps the combo; a finger that slides over keys pays nothing
    run.empty += 1;
    return feed(EMPTY);
  }
  if (!note) return;
  const error = time - note.time, judge = run.within.findIndex((most) => Math.abs(error) <= most);
  if (judge < 0) return;
  if (judge < BAD && isEx(note)) {
    score(lane, note, 0, 0);
    run.next[lane] += 1;
    return;
  }
  score(lane, note, judge, error);
  run.next[lane] += 1;
  run.errors.push(error / pace);
}

// Letting go of a long note too early is a Miss. The scratch does not need holding.
function release(lane, ms) {
  const note = run && run.held[lane];
  if (!note || !playing || !lane || !run.mine[lane]) return;
  endHold(lane, touchTime(ms) >= note.hold.endTime - run.within[BAD] ? 0 : MISS);
}

function passNotes(time) {
  run.queues.forEach((queue, lane) => {
    const mine = run.mine[lane], limit = mine ? time - set.touch / 1000 * pace - run.within[BAD] : time;
    let i = run.next[lane];
    for (; queue[i] && (queue[i].done || queue[i].time < limit); i++) {
      if (queue[i].done) continue;
      if (mine) score(lane, queue[i], MISS, 0);
      else {
        glow[lane] = performance.now();
        if (byItself()) score(lane, queue[i], 0, 0);
        else {
          queue[i].done = true;
          if (queue[i].hold) run.held[lane] = queue[i];
        }
      }
    }
    run.next[lane] = i;
    if (run.held[lane] && time >= run.held[lane].hold.endTime) {
      // No finger is on it only when the game was paused meanwhile: it has to be held again. The scratch never needs it.
      if (mine || byItself()) endHold(lane, mine && lane && !down[lane] ? MISS : 0);
      else run.held[lane] = null;
    }
  });
}

/* Touches */

const fingers = new Map();
const TURN = 14; // how far a finger on the scratch must move to count again
const STILL = 100; // milliseconds without moving, after which a finger on the scratch begins a new swipe
const LEAVE = 8; // how far a finger must be off its key to slide onto the next one

function hold(id, lane, x, y, ms) {
  const off = zones[lane] ? awayFrom(zones[lane], x, y) : 0; // a touch beside its key must not slide off it at once
  fingers.set(id, { lane, x, y, ms, off, swipe: swipeFrom(x, y, ms), stroke: strokeFrom(x, y, ms), took: 0 });
  if (lane < 0) return;
  down[lane] = (down[lane] || 0) + 1;
  if (!lane && playing && isOpen()) { // it has to be swiped; a key of a keyboard cannot
    if (typeof id === "string") flick(ms);
    else fingers.get(id).tap = flickNear(touchTime(ms), run.within[2]);
    return;
  }
  if (lane || typeof id === "string" || !landsEarly(ms)) { // a string: from a keyboard
    if (holdsAgain(lane, ms)) return void (glow[lane] = performance.now());
    const { last } = run || {};
    press(lane, ms);
    if (run && run.last !== last) Object.assign(fingers.get(id), { took: lane, span: run.last.note?.span }); // see slideEx
  }
}

// A finger that comes back to a long note after a pause only holds it: it must not spend the note after it, unless that
// one is due right now.
function holdsAgain(lane, ms) {
  const held = playing && lane && run.mine[lane] && down[lane] === 1 && run.held[lane], time = touchTime(ms);
  if (!held || time >= held.hold.endTime) return false;
  return !run.queues[lane].slice(run.next[lane]).some((note) => !note.done && Math.abs(note.time - time) <= run.within[1]);
}

// A finger is often put on the scratch a moment before it swipes. That must not spend the note as a Bad.
function landsEarly(ms) {
  if (!playing || !run.mine[0]) return false;
  const note = run.queues[0].slice(run.next[0]).find((one) => !one.done), early = note ? note.time - touchTime(ms) : 0;
  return early > run.within[2] && early <= run.within[BAD];
}

/* A finger on the scratch presses it when it lands, each time it turns back, in any direction, and when it moves on after
   a rest. Such a press belongs to the moment when the movement began. */

function swipeFrom(x, y, ms) {
  return { far: { x, y, ms }, still: { x, y, ms }, way: null, rested: false, times: 0 };
}

function swipe(finger, x, y, ms) {
  const one = finger.swipe, place = { x, y, ms };
  if (Math.hypot(x - one.still.x, y - one.still.y) > 5) {
    if (ms - one.still.ms > STILL) Object.assign(one, { way: null, rested: true, far: { ...one.still, ms } });
    one.still = place;
  }
  const dx = x - one.far.x, dy = y - one.far.y, far = Math.hypot(dx, dy);
  if (!one.way) {
    if (far <= TURN) return;
    if (one.rested) turnScratch(one);
    Object.assign(one, { way: { x: dx / far, y: dy / far }, far: place });
    return;
  }
  const on = dx * one.way.x + dy * one.way.y;
  if (on >= 0) one.far = place;
  else if (on < -TURN) {
    turnScratch(one);
    Object.assign(one, { way: { x: dx / far, y: dy / far }, far: place });
  }
}

// Unlike a tap it does nothing when no note is near, so a finger that trembles does no harm.
function turnScratch(one) {
  one.rested = false;
  one.times += 1;
  glow[0] = performance.now();
  if (!playing || !run.mine[0]) return;
  const time = touchTime(one.far.ms);
  if (run.queues[0].slice(run.next[0], run.next[0] + 3).some((note) => !note.done && Math.abs(time - note.time) <= run.within[2])) {
    press(0, one.far.ms);
  }
}

function lift(id, ms) {
  const finger = fingers.get(id);
  if (!finger) return;
  fingers.delete(id);
  if (playing && finger.tap && !finger.tap.done && !finger.stroke.times) score(0, finger.tap, MISS, 0); // tapped, not swiped
  letGo(finger.lane, ms);
}

function letGo(lane, ms) {
  if (lane < 0) return; // it is on no key
  down[lane] -= 1;
  if (!down[lane]) release(lane, ms);
}

// A quick slide jumps over whole keys between two events, so the line between them is
// followed in small steps, each with its own time.
function slide(finger, x, y, ms) {
  const from = { x: finger.x, y: finger.y, ms: Math.max(finger.ms, ms - 20) }; // a finger that rests sends nothing
  [finger.x, finger.y, finger.ms] = [x, y, ms];
  const steps = Math.ceil(Math.hypot(x - from.x, y - from.y) / 6);
  for (let i = 1; i <= steps; i++) {
    const part = i / steps, at = from.ms + (ms - from.ms) * part;
    const px = from.x + (x - from.x) * part, py = from.y + (y - from.y) * part;
    const open = playing && isOpen();
    if (open) {
      stroke(finger.stroke, px, py, at);
      if (onKeys(py)) slideEx(finger, px, at, run.within[2]);
    } else if (!finger.lane) swipe(finger, px, py, at);
    if (!set.slide || (!finger.lane && !scratchIsKey())) continue;
    // A finger that swipes the scratch may stray a little onto the key beside it.
    const stay = !finger.lane && finger.swipe.times ? zones[0].w * .5 : LEAVE;
    if (finger.lane >= 0 && awayFrom(zones[finger.lane], px, py) < stay + finger.off) continue;
    let lane = laneAt(px, py), counts = true;
    if (open) {
      const held = run.held[finger.lane], { x: from, w } = held ? spanOf(held, finger.lane) : {};
      if (held && px >= from && px <= from + w) continue; // still on the long note
      // In a stroke for the scratch, a key that is crossed only counts when it is due.
      const under = !onKeys(py) ? -1 : noteUnder(px, at, run.within[finger.stroke.used || flickNear(touchTime(at), run.within[2]) ? 1 : 2]);
      if (under > 0) lane = under;
      counts = under > 0 && under !== finger.took;
    }
    if (lane < (scratchIsKey() ? 0 : 1) || lane === finger.lane) continue; // never onto the scratch by accident
    letGo(finger.lane, at);
    finger.lane = lane;
    finger.off = 0;
    finger.swipe = swipeFrom(px, py, at);
    down[lane] += 1;
    if (counts) press(lane, at, true);
  }
}

canvas.addEventListener("pointerdown", (event) => {
  if (ending || (event.pointerType === "mouse" && event.button)) return;
  const [x, y] = placeOf(event), lane = aim(x, y, event.timeStamp);
  if (lane >= 0 || (playing && isOpen())) hold(event.pointerId, lane, x, y, event.timeStamp); // a swipe there counts too
  if (!playing) requestAnimationFrame(idle);
});
canvas.addEventListener("pointermove", (event) => {
  const finger = fingers.get(event.pointerId);
  if (!finger) return;
  if (!finger.lane && !scratchIsKey()) spin += event.clientY - finger.y;
  if (finger.lane && !set.slide && !isOpen()) return;
  const events = event.getCoalescedEvents?.() || []; // every place since the last frame
  for (const one of events.length ? events : [event]) slide(finger, ...placeOf(one), one.timeStamp);
});
for (const name of ["pointerup", "pointercancel"]) {
  addEventListener(name, (event) => lift(event.pointerId, event.timeStamp));
}
// No long-press menu, scrolling or zoom on the keys.
canvas.addEventListener("touchstart", (event) => event.cancelable && event.preventDefault(), { passive: false });
canvas.addEventListener("contextmenu", (event) => event.preventDefault());
addEventListener("keydown", (event) => {
  if (event.code === "Escape") return goBack();
  const tuning = { ArrowUp: ["visible", -1], ArrowDown: ["visible", 1], ArrowRight: ["cover", 1], ArrowLeft: ["cover", -1] }[event.code];
  if (playing && tuning) {
    event.preventDefault();
    return tune(...tuning);
  }
  const lane = (KEYBOARD[lanes.length - 1] || []).indexOf(event.code);
  if (!playing || lane < 0) return;
  event.preventDefault();
  if (!event.repeat && !fingers.has(event.code)) hold(event.code, lane, 0, 0, event.timeStamp);
});
addEventListener("keyup", (event) => lift(event.code, event.timeStamp));

/* Drawing. Flat: tone against tone, with no gradients, glow or shadows. */

let backdrop, spin = 0; // the still parts, drawn once for each size
const noteTall = () => Math.max(12, Math.round(height / 80));
const INK = { back: "#0e0f13", field: "#15161b", scratch: "#1b1c22", key: "#26282f", second: "#1f2127", edge: "#0e0f13" };

function round(p, x, y, w, h, radius, fill) {
  p.fillStyle = fill;
  p.beginPath();
  p.roundRect(x, y, w, h, Math.min(radius, w / 2, h / 2));
  p.fill();
}

// Tilted lanes: what is farther from the line is smaller and nearer to the middle. Distances are those of upright
// lanes, so a note is in view for as long either way.
const FAR = .45; // how wide the lanes are at the top, as a share of their width at the line
const sizeAt = (away) => (sideways ? 1 / (1 + (1 / FAR - 1) * away / line) : 1);
const heightAt = (away) => (sideways ? line * (1 - (1 - sizeAt(away)) / (1 - FAR)) : line - away);
function slab(p, x, w, from, to, color, alpha = 1) { // a part of a lane between two heights on the screen
  if (!sideways) return box(p, x, to, w, from - to, color, alpha);
  const middle = (left + right) / 2, near = FAR + (1 - FAR) * from / line, far = FAR + (1 - FAR) * to / line;
  p.globalAlpha = alpha;
  p.fillStyle = color;
  p.beginPath();
  p.moveTo(middle + (x - middle) * near, from);
  p.lineTo(middle + (x + w - middle) * near, from);
  p.lineTo(middle + (x + w - middle) * far, to);
  p.lineTo(middle + (x - middle) * far, to);
  p.fill();
  p.globalAlpha = 1;
}

function drawKey(p, i, lit, alpha = 1) {
  const { x, y, w, h } = keys[i], color = lanes[i].color;
  p.globalAlpha = alpha;
  round(p, x + 3, y + 3, w - 6, h - 6, 14, lit ? color : i % 2 ? INK.key : INK.second);
  label(p, x + w / 2, y + h - 24, lanes[i].name, 18, lit ? "#111" : color, "center", true);
  p.globalAlpha = 1;
}

const filmed = () => !!film && !$("film").hidden; // then what is beside the lanes stays clear

// #BACKBMP: a card with the title, in the middle of the lanes until the first notes come, as in LR2.
const CARD = { in: .3, out: .35, least: .9 }; // seconds; `least`: how long it is seen when notes come early
let laneArt = null; // {of, roll, image}; `image` is null for a song without one
async function loadLaneArt(of, each) {
  if (!set.laneArt || (laneArt?.of === of && laneArt.roll === each.roll)) return;
  const mine = laneArt = { of, roll: each.roll, image: null }, found = await pictureUrlOf(of, "back", each);
  if (!found) return;
  const node = Object.assign(new Image(), { src: found.url });
  mine.image = await node.decode().then(() => withoutBlack(node)).catch(() => null);
  URL.revokeObjectURL(found.url);
}

// Most are bright on black. Black becomes clear, by how dark each dot is, so that no box is seen on the lanes.
function withoutBlack(image) {
  const canvas = element("canvas"), part = Math.min(1, 1280 / image.naturalWidth);
  [canvas.width, canvas.height] = [Math.round(image.naturalWidth * part), Math.round(image.naturalHeight * part)];
  const p = canvas.getContext("2d", { willReadFrequently: true });
  p.drawImage(image, 0, 0, canvas.width, canvas.height);
  const picture = p.getImageData(0, 0, canvas.width, canvas.height), dots = picture.data;
  for (let i = 0; i < dots.length; i += 4) {
    const most = Math.max(dots[i], dots[i + 1], dots[i + 2]);
    if (!most) { dots[i + 3] = 0; continue; }
    for (let j = i; j < i + 3; j += 1) dots[j] = dots[j] * 255 / most;
    dots[i + 3] = dots[i + 3] * most / 255;
  }
  p.putImageData(picture, 0, 0);
  return canvas;
}

function drawCard() {
  const image = set.laneArt && !practice && !chill.on && laneArt?.of === song && laneArt.image;
  if (!image || !chart.notes.length) return;
  const start = startOfRun(), end = Math.max(start + CARD.least, chart.notes[0].time - set.visible * pace);
  const light = Math.min(1, (run.time - start) / CARD.in, (end + CARD.out - run.time) / CARD.out);
  if (light <= 0) return;
  // Its upper corners stay in the lanes, which get narrower upwards.
  const wide = (right - left) * .94, far = sideways ? FAR : 1, shape = image.width / image.height;
  const h = Math.min(line * .8, wide * (1 + far) / 2 / (shape + wide * (1 - far) / 2 / line)), w = h * shape;
  g.globalAlpha = light;
  g.drawImage(image, (left + right - w) / 2, (line - h) / 2, w, h);
  g.globalAlpha = 1;
}

function makeBackdrop() {
  backdrop = document.createElement("canvas");
  const p = painter(backdrop, width, height, scale);
  const low = sideways ? height : line, clear = filmed();
  if (clear) slab(p, left, right - left, low, 0, INK.back, .85);
  else box(p, 0, 0, width, height, INK.back);
  const field = columns.length > 1 && isOpen() ? [columns[0], placeOn([0, columns.length - 1])] : columns;
  field.forEach(({ x, w }, i) => slab(p, x + .5, w - 1, low, 0, i ? INK.field : INK.scratch, clear ? .5 : 1));
  if (!sideways) keys.forEach((key, i) => i && drawKey(p, i, false));
}

// How brightly a lane is lit, from 0 to 1: at once when pressed, fading after it is let go.
const FADE = 260; // milliseconds; half of the light is gone after 76
const litAt = [];
function lightOf(lane, now) {
  if (down[lane] > 0 || now - (glow[lane] ?? -1e9) < 70) {
    litAt[lane] = now;
    return 1;
  }
  return set.effects ? Math.max(0, 1 - (now - (litAt[lane] ?? -1e9)) / FADE) ** 2 : 0;
}

function draw() {
  if (!g || ["home", "menu", "loading", "results", "calibrate", "courses", "adjust", "frame", "filter", "practice", "preview", "space", "info"].includes(screen)) return;
  if (chill.on && chill.view !== "notes") return;
  const now = performance.now();
  if (!chart || !backdrop) return box(g, 0, 0, width, height, INK.back);
  if (filmed()) g.clearRect(0, 0, width, height);
  g.drawImage(backdrop, 0, 0, width, height);
  const lit = lanes.map((_, i) => lightOf(i, now));
  lit.forEach((light, i) => light && slab(g, columns[i].x + .5, columns[i].w - 1, line, 0, lanes[i].color, .1 * light));
  const cover = coverOf() && heightAt(line - coverOf());
  if (cover) {
    slab(g, left, right - left, cover, 0, INK.second);
    slab(g, left, right - left, cover, cover - 2, COLORS.dim);
  }
  if (run) {
    drawCard();
    drawWords(now);
    if (cover) { // notes come out from under it
      g.save();
      g.beginPath();
      g.rect(0, cover, width, height);
      g.clip();
    }
    drawNotes(now);
    if (cover) g.restore();
  }
  box(g, left, line, right - left, 3, COLORS.red);
  if (run) drawHits(now);
  if (run && !chill.on && !practice) drawGauge();
  if (sideways) return lit.forEach((light, i) => light && slab(g, columns[i].x + 2, columns[i].w - 4, height, line + 3, lanes[i].color, .4 * light));
  lit.forEach((light, i) => i && light && drawKey(g, i, true, light));
  drawScratch(lit[0]);
}

// Lines that move with the finger show the scratch turning.
function drawScratch(lit) {
  const { x, y, w, h } = keys[0], gap = 56;
  if (lit === 1 && ![...fingers.values()].some((f) => !f.lane)) spin += 6; // turned by the game itself
  round(g, x + 3, y + 3, w - 6, h - 6, 14, INK.key);
  g.globalAlpha = lit;
  if (lit) round(g, x + 3, y + 3, w - 6, h - 6, 14, COLORS.red);
  g.globalAlpha = 1;
  const from = ((spin % gap) + gap) % gap;
  for (let at = from; at < h - 6; at += gap) {
    if (at > 14 && at < h - 20) box(g, x + w * .3, y + 3 + at, w * .4, 3, lit > .5 ? "#111" : COLORS.dim, .4);
  }
}

const coverOf = () => Math.round(line * set.cover / 100);

function drawNotes(now) {
  const time = run.time, at = chart.beatAt(time);
  const seen = line - coverOf(), beat = seen / (set.visible * mainBpm / 60), top = at + seen / beat + .3;
  const away = (b) => (b - at) * beat, tall = noteTall();
  for (let i = Math.max(after(chart.bars, at, (b) => b.beat) - 1, 0); i < chart.bars.length && chart.bars[i].beat < top; i++) {
    if (chart.bars[i].beat >= at) {
      const y = heightAt(away(chart.bars[i].beat));
      slab(g, left, right - left, y + .5, y - .5, "#fff", .16);
    }
  }
  run.queues.forEach((queue, lane) => {
    const color = lane && isOpen() ? COLORS.white : lanes[lane].color;
    const body = (note, from) => {
      const { x, w } = spanOf(note, lane), held = run.held[lane] === note && (!lane || !run.mine[lane] || down[lane] > 0); // after a pause no finger is on it
      const end = Math.max(heightAt(away(note.hold.end)), 0);
      if (from > end) slab(g, x + 2, w - 4, from, end, color, held ? .75 : .35);
    };
    if (run.held[lane]) body(run.held[lane], heightAt(Math.max(away(run.held[lane].beat), 0))); // it can be before its begin, for the music goes back a little
    for (let i = run.next[lane]; i < queue.length && queue[i].beat < top; i++) {
      const note = queue[i], { x, w } = spanOf(note, lane);
      if (note.done || (ending && note.time < time)) continue;
      const far = Math.max(away(note.beat), -4), place = Math.min(heightAt(far), line + 4); // a note just missed waits at the line
      const top = place - tall * sizeAt(far);
      if (note.hold) body(note, top);
      const shown = note.time < time ? .45 : 1, ex = isEx(note), rim = ex ? Math.max(2, 4 * sizeAt(far)) : 0;
      if (ex) slab(g, x, w, place + rim / 2, top - rim, GOLD, shown); // its frame
      slab(g, x + 2 + rim, w - 4 - 2 * rim, place - rim / 2, top, color, shown);
    }
  });
}

// A frame around a note on the line, `wide` away from it, with the tilt of its lane.
function hitFrame(x, w, tall, wide, color, alpha) {
  const from = line + tall / 2 + 3 + wide, to = line - tall / 2 - wide, middle = (left + right) / 2;
  const at = (side, y) => (sideways ? middle + (side - middle) * (FAR + (1 - FAR) * y / line) : side);
  const [first, last] = [x + 2 - wide / 3, x + w - 2 + wide / 3];
  g.beginPath();
  g.moveTo(at(first, from), from);
  g.lineTo(at(last, from), from);
  g.lineTo(at(last, to), to);
  g.lineTo(at(first, to), to);
  g.closePath();
  Object.assign(g, { globalAlpha: alpha, strokeStyle: color, lineWidth: 3, lineJoin: "miter" });
  g.stroke();
}

function drawHits(now) {
  const tall = noteTall();
  flash.forEach((hit, lane) => { // the line takes the color of the judgment for a moment
    if (!hit || now - hit.at >= 110) return;
    const { x, w } = spanOf(hit.note, lane);
    slab(g, x + 2, w - 4, line + tall / 2 + 3, line - tall / 2, JUDGES[hit.judge].color);
  });
  if (!set.effects) return;
  const beat = chart.beatAt(run.time), rest = 1 - (beat - Math.floor(beat)); // from 1 to 0 in each beat
  run.held.forEach((note, lane) => { // a frame beats with the song while a long note is held
    if (!note) return;
    const wide = 3 + 9 * rest ** 2, { x, w } = spanOf(note, lane);
    hitFrame(x, w, tall, wide, lanes[lane].color, .45 + .55 * rest);
  });
  flash.forEach((hit, lane) => { // a flat frame opens from the note: the better the hit, the wider
    const part = hit ? (now - hit.at) / 240 : 1;
    if (part >= 1) return;
    const wide = [30, 20, 11][hit.judge] * (1 - (1 - part) ** 3), { x, w } = spanOf(hit.note, lane);
    hitFrame(x, w, tall, wide, JUDGES[hit.judge].color, 1 - part);
  });
  g.globalAlpha = 1;
}

// Words over the video have a thin dark edge, so that they can be read on a bright one.
function edged(g, x, y, text, size, color, align, bold) {
  g.font = `${bold ? 700 : 400} ${size}px ${FONT}`;
  g.textAlign = align;
  g.lineJoin = "round";
  g.lineWidth = 3;
  g.strokeStyle = COLORS.back;
  g.strokeText(text, x, y);
  label(g, x, y, text, size, color, align, bold);
}

// Gray below the 80% that Easy and Normal need, else in the color of its clear.
function drawGauge() {
  const { color, last } = GAUGES[run.gauge], x = (set.side === "right" ? left - GAUGE : right) + 4, w = GAUGE - 8;
  const top = sideways ? 12 : 84, foot = line - 8, tall = foot - top, full = foot - Math.round(tall * run.life / 100);
  const enough = foot - Math.round(tall * ENOUGH / 100), good = last || isClear(run);
  if (sideways) slab(g, x - 2, w + 4, foot + 2, top - 2, COLORS.back);
  slab(g, x, w, foot, top, INK.key);
  slab(g, x, w, foot, full, good ? color : COLORS.dim);
  if (!last) slab(g, x - 4, GAUGE, enough + 2, enough, "#fff");
  if (!sideways) return;
  const way = set.side === "right" ? -1 : 1, middle = (left + right) / 2;
  const beside = (y) => middle + ((way > 0 ? x + w : x) - middle) * (FAR + (1 - FAR) * (y + 10) / line) + 14 * way;
  // Beside the top of what is full, below the buttons. Those are in two rows on a narrow screen, see #tools.
  const least = way < 0 ? 34 : width <= 976 && beside(104) + 64 > width - 162 ? 156 : 104;
  const y = Math.max(least, Math.min(full + 6, line - 34)), at = beside(y);
  edged(g, at, y, `${percent(run.life)}%`, 22, good ? color : "#fff", way > 0 ? "left" : "right", true);
  edged(g, at, y + 18, GAUGES[run.gauge].name, 14, "#fff", way > 0 ? "left" : "right");
}

// How far the points are ahead of the best result at the same place in the song. It stays while the combo comes and goes.
function drawChase() {
  if (set.chase === "off" || run.assisted || practice || tour) return;
  const ahead = leadOver(recordOf(song, saved)), middle = (left + right) / 2;
  if (ahead === null) return;
  const text = `${ahead > 0 ? "+" : ahead < 0 ? "−" : "±"}${showNanoki(Math.abs(ahead))}`, color = ahead > 0 ? EARLY : ahead < 0 ? COLORS.red : "#fff";
  if (set.chase === "combo" || !sideways) return edged(g, middle + 22 * Math.max(3, String(run.total).length) + 16, line * .5 + 6, text, 32, color, "left", true);
  const y = Math.max(line * .5, 184), way = set.side === "right" ? 1 : -1; // on the side without the gauge, below what is in the corner
  edged(g, middle + ((way > 0 ? right : left) - middle) * (FAR + (1 - FAR) * (y + 10) / line) + 18 * way, y, text, 32, color, way > 0 ? "left" : "right", true);
}

// Drawn before the notes, so that it never hides one.
function drawWords(now) {
  if (chill.on) return;
  const middle = (left + right) / 2, last = run.last, since = last ? now - last.at : 1e9;
  const tuning = now - tuned.at < 1200, crowded = tuning && line * .3 < 146; // no room for both on a phone
  if (since < 600) {
    const judge = JUDGES[last.judge] || { name: "Miss", color: COLORS.dim };
    const y = line * .5;
    if (set.effects) g.globalAlpha = Math.min(1, (600 - since) / 150);
    if (!crowded) label(g, middle, y - 66, judge.name, 28, judge.color, "center", true);
    if (run.combo > 1) { // jumps a little at each hit, and more at every hundred
      const big = run.combo % 100 === 0, part = Math.min(1, since / (big ? 320 : 110));
      g.save();
      g.translate(middle, y - 20);
      if (set.effects) g.scale(1 + (big ? .5 : .14) * (1 - part) ** 2, 1 + (big ? .5 : .14) * (1 - part) ** 2);
      g.globalAlpha *= .6; // the notes stay the brightest
      label(g, 0, 26, String(run.combo), 72, judge.color, "center", true);
      g.restore();
    }
    if (!crowded && last.judge && last.judge < MISS) label(g, middle, y - 98, last.error < 0 ? "Early" : "Late", 18, last.error < 0 ? EARLY : LATE, "center", true);
    g.globalAlpha = 1;
  }
  drawChase();
  if (tuning) {
    const [first, second] = tuned.cover ? ["SUDDEN+", showShare(set.cover)[0]] : showSpeed(set.visible);
    label(g, middle, line * .2, tuned.cover ? second : first, 30, "#fff", "center", true);
    label(g, middle, line * .2 + 24, tuned.cover ? first : second, 16, COLORS.dim, "center");
  }
  const [start, end] = sideways ? [0, width] : [left, right], side = start + 16; // sideways there is room beside the lanes
  const seen = run.counts.reduce((sum, count) => sum + count, 0);
  const sum = sumOf(run.counts); // the score grows from 0, and the grade is that of the notes so far
  edged(g, side, 40, byEx() ? String(run.points) : showNanoki(scoreOf(sum, run.total)), 28, "#fff", "left", true);
  edged(g, side, 62, run.assisted || (!seen ? "–" : byEx() ? gradeOf(run.points, seen) : nanokiGrade(sum, seen)), 16, "#fff", "left", !run.assisted);
  const { min, max } = chart.tempo; // like the points: what it is now, and under it what belongs to it
  edged(g, side, 98, String(Math.round(chart.pointAt(run.time).shown * 100) / 100), 28, "#fff", "left", true);
  edged(g, side, 118, min === max ? "BPM" : `BPM ${formatRange(min, max)}`, 14, "#fff", "left");
  let low = 124;
  const add = (text, color, bold) => edged(g, side, low += 22, text, 14, color, "left", bold);
  if (practice) {
    add(`Round ${practice.round}`, "#fff", true);
    add(`Practice, ${Math.round(100 * pace)}% speed`, COLORS.dim);
    if (practice.last) add(`Last round ${practice.last}`, "#fff");
  }
  if (tour) add(stageText(), "#fff");
  if (set.fps) add(`${rate} fps${screenRate()}`, COLORS.dim);
  box(g, start, 0, end - start, 4, "#fff", .12);
  box(g, start, 0, (end - start) * Math.max(0, Math.min(1, run.time / chart.last)), 4, "#fff");
}

// Keys also light up beside the settings, to try the layout.
function idle() {
  if (playing) return;
  draw();
  if (fingers.size || glow.some((at) => performance.now() - at < 300) || lanes.some((_, i) => lightOf(i, performance.now()))) requestAnimationFrame(idle);
}

/* Playing */

// Faster or slower notes during a song. The menu is brought up to date when it opens.
let tuned = { at: -1e9, cover: false }; // what was changed last, to show it for a moment
function tune(id, way) {
  const { min, max, step: by } = SETTINGS.find((s) => s.id === id);
  keep(id, Math.max(min, Math.min(max, Math.round((set[id] + way * by) * 100) / 100)));
  tuned = { at: performance.now(), cover: id === "cover" };
}

// Real frames, counted from the times the browser gives for them.
let frameAt = 0, rate = 0, counted = 0, countFrom = 0;
function countFrame(ms) {
  if (frameAt && ms > frameAt) run.gaps.push(ms - frameAt);
  frameAt = ms;
  counted += 1;
  if (countFrom && ms - countFrom < 500) return;
  if (countFrom) rate = Math.round(counted * 1000 / (ms - countFrom));
  [counted, countFrom] = [0, ms];
}
// The Android app tells how often the screen is drawn; a browser does not.
const screenRate = () => (window.AndroidApp ? ` / ${Math.round(AndroidApp.screenRate())} Hz` : "");

function frameFacts(gaps) {
  if (gaps.length < 100) return "";
  const sorted = [...gaps].sort((a, b) => a - b), usual = sorted[sorted.length >> 1];
  const slow = gaps.filter((ms) => ms > usual * 1.5).length;
  const average = gaps.length * 1000 / gaps.reduce((sum, ms) => sum + ms, 0);
  return `Average ${average.toFixed(1)} fps${screenRate()}, ${slow} slow frames of ${gaps.length}, longest ${Math.round(sorted[sorted.length - 1])} ms.`;
}

// When a frame is drawn varies a little within the time between two of them, but the screen shows them evenly. So the notes
// move by the time that the browser gives each frame (`ms`), plus how much later it is drawn on average.
let frameLag = null;
function frameTime(ms) {
  const now = performance.now(), lag = now - ms;
  if (!(lag >= 0 && lag < 100)) return now;
  frameLag = frameLag === null ? lag : frameLag + (lag - frameLag) * .03;
  return ms + frameLag;
}

function step(ms) {
  if (!playing) return;
  countFrame(ms);
  readClock();
  run.time = songTime(frameTime(ms));
  waitEx();
  passNotes(run.time);
  if (run.dead) return endSong();
  if (practice && run.time > practice.to + .4) nextRound();
  if (set.film) film?.at(run.time, true, pace);
  draw();
  if (!practice && run.time > chart.last + 1) endSong();
  else requestAnimationFrame(step);
}

/* The end of a song: two curtains meet on the line from the lower left to the upper right corner and say how it ended.
   Behind them come the results, or the next song of a course. With an empty gauge the notes and the music stop first; else
   the music goes on. */

const CURTAIN = { move: 420, stay: 1300, late: 450 }, FALL = 900; // milliseconds; `late`: after the gauge is empty
let ending = null; // {at, time, shut}: when it began, on the page's clock and in the song, and when the curtains close

function endingOf(run) {
  if (byItself()) return ["Track Completed", "completed"]; // nobody played
  if (!isClear(run)) return ["Track Lost", "lost"];
  return { perfect: ["Perfect Play", "perfect"], combo: ["Full Combo", "combo"] }[fullOf(run)] || ["Track Completed", "completed"];
}

function endSong() {
  const now = performance.now(), [text, kind] = endingOf(run), node = $("curtain");
  ending = { at: now, time: run.time, shut: now + (run.dead && set.effects ? CURTAIN.late : 0) };
  playing = false;
  fingers.clear();
  down.fill(0);
  $("tools").hidden = true;
  node.className = kind;
  node.style.setProperty("--tilt", `${-Math.atan2(innerHeight, innerWidth)}rad`);
  $("ending").textContent = text;
  if (run.dead) {
    film?.stop();
    fadeMusic(FALL / 1000);
  }
  requestAnimationFrame(curtainStep);
}

function curtainStep() {
  if (!ending) return;
  const now = performance.now(), part = Math.min(1, (now - ending.at) / FALL), closed = ending.shut + (set.effects ? CURTAIN.move : 0);
  if (now > closed + CURTAIN.stay) {
    finish();
    return openCurtain();
  }
  if (now >= ending.shut) $("curtain").hidden = false;
  if (now < closed + 50) { // later nothing of it is seen
    if (!run.dead) {
      readClock();
      run.time = songTime(performance.now());
      if (set.film) film?.at(run.time, true, pace);
    } else if (set.effects) run.time = ending.time + FALL / 1000 * pace * (part - part * part / 2);
    draw();
  }
  requestAnimationFrame(curtainStep);
}

function openCurtain() {
  const node = $("curtain");
  if (!set.effects) return hideCurtain();
  node.classList.add("open");
  node.lastElementChild.addEventListener("animationend", hideCurtain, { once: true });
}
const hideCurtain = () => { $("curtain").hidden = true; };

// A chart with #RANDOM is another one each time it is played: other notes, sounds and pictures. `saved` and `chart` hold
// that one until a chart is chosen or played again. Its results belong to the chart that the song has.
let rolls = 0;
async function rollChart(mine) {
  const of = song, base = saved.base || saved;
  if (!base.random) return;
  try {
    const bytes = rollOf(await chartFile(of, base)), files = filesOf(await packOf(of.id)), pictures = {};
    const { lines } = splitLines(bytes), source = readObjects(lines);
    for (const [kind, name] of Object.entries({ banner: "BANNER", stage: "STAGEFILE", back: "BACKBMP" })) {
      const path = source.plain.get(name) && findFile(source.plain.get(name), files, PICTURE_ENDINGS);
      if (path) pictures[kind] = path;
    }
    const each = { ...base, ...readNotes(source, base.keys), base, bytes, pictures, roll: ++rolls }, notes = decode(each);
    if (mine === starting && each.notes) [saved, chart] = [each, notes];
  } catch (error) {
    console.warn(error); // played as it is shown
  }
}

let starting = 0; // which start is under way; 0 when none is
let starts = 0;
const WAIT = 1000; // the least time for the waiting screen, so that it does not just flash by

function showLoading() {
  $("loading-level").className = row.tone;
  $("loading-level").textContent = `${row.tone === "unknown" ? "Level" : capital(row.difficulty)} ${saved.level ?? "?"}`;
  $("loading-title").replaceWith(Object.assign(original("h2", "", titleOf(song)), { id: "loading-title" }));
  $("loading-artist").replaceWith(Object.assign(original("p", "", artistOf(song, saved)), { id: "loading-artist" }));
  $("credit").textContent = saved.audio ? `Music: ${artistOf(song, saved)}` : "No music for this song";
  $("loading-stage").textContent = tour ? `${tour.course.name}, ${stageText().toLowerCase()} · Gauge ${percent(tour.life)}%` : "";
  $("loading-stage").hidden = !tour;
  showArt(song, saved);
  show("loading");
}

const startOfRun = () => (practice ? practice.from - 1.5 * pace : -2);
async function begin(fresh) {
  if (starting || playing || !chart) return;
  const mine = starting = ++starts;
  if (resting) fadeMusic();
  stopListening();
  document.activeElement?.blur(); // Space is a key now, not the button
  if (!window.AndroidApp && document.fullscreenEnabled && !document.fullscreenElement) {
    document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => {});
  }
  if (fresh && saved.random && !practice) {
    await rollChart(mine);
    if (mine !== starting) return; // Back was pressed
  }
  const wait = screen === "menu" || (fresh && !!tour) || (fresh && musicOf !== musicKey());
  if (wait) showLoading();
  try {
    await Promise.all([audio.resume(), fresh && loadMusic(), loadFilm(song, saved, set.film), loadLaneArt(song, saved), wait && new Promise((done) => setTimeout(done, tour?.stage ? REST : WAIT))]);
  } catch (error) {
    console.error(error);
    if (starting !== mine) return;
    starting = 0;
    leave();
    return say("The sound could not start. Press Play again.");
  }
  if (starting !== mine) return; // Back was pressed
  starting = 0;
  if (fresh) pace = practice?.speed || 1;
  if (document.hidden) {
    if (tour && fresh) { // it waits there with what was reached
      run = newRun();
      return show("paused");
    }
    return wait ? leave() : undefined;
  }
  showFilm(true);
  if (fresh) run = newRun();
  layOut(); // the scratch may have become thin or wide, and a video may have come
  startMusic(fresh ? startOfRun() : Math.max(-2, run.time + set.music / 1000 * pace - 1.5)); // back a little, to find the rhythm
  readClock();
  playing = true;
  frameAt = countFrom = counted = rate = 0;
  frameLag = null;
  show("");
  requestAnimationFrame(step);
}

// Only the sounds of the chart being played are kept: ready to play, they are large.
let musicOf = null;
const liveLanes = () => lanes.map((_, i) => set.keySounds && byHand(i));
const musicKey = () => [song.id, song.charts.indexOf(saved.base || saved), saved.roll || 0, ...liveLanes()].join(" ");
async function loadMusic() {
  const key = musicKey(), mine = starts;
  if (musicOf === key) return;
  rules = USUAL;
  try {
    rules = rulesOf(await chartFile(song, saved));
  } catch (error) {
    console.warn(error); // the usual ones take their place
  }
  if (mine !== starting) return;
  buffer = musicOf = sounds = null;
  $("loading-state").textContent = "Loading…";
  if (saved.audio) {
    try {
      const loaded = await loadSounds(audio, song, saved, liveLanes(), (part) => {
        if (mine === starting) $("loading-state").textContent = `Loading… ${Math.floor(100 * part)}%`;
      }, () => mine !== starting);
      if (mine !== starting) return; // Back was pressed, or a later start loads its own
      if (!loaded) throw new Error("none of the sounds can be read");
      sounds = loaded;
      buffer = loaded.music;
    } catch (error) {
      console.error(error);
      if (mine === starts) say("The sounds could not be loaded. The chart plays without them.");
      return;
    }
  }
  musicOf = key;
}

function halt(goOn = false) {
  playing = false;
  ending = null;
  if (!goOn) stopMusic();
  film?.stop();
  fingers.clear();
  down.fill(0);
  showSettings(); // the speed may have changed
}

function pause() {
  breakCalibration();
  chillPause();
  if (ending) { // not to be waited for
    hideCurtain();
    return finish();
  }
  if (!playing) return;
  halt();
  $("paused-part").hidden = !practice;
  $("paused").querySelector(".leave").textContent = tour ? "End the course" : "Choose a song";
  show("paused");
}

const pairs = (rows) => rows.map(([name, value]) => {
  const row = element("div");
  row.append(element("dt", "", name), element("dd", "", String(value)));
  return row;
});

function finish() {
  const alive = !run.dead;
  halt(alive);
  const done = tour ? afterStage(run) : { ...run, end: Math.max(chart.last, 1) };
  if (!done) return stopMusic(); // the next song of the course is coming
  if (alive) letRest();
  const { counts, marks, total, best, early, late, errors, assisted, gaps, empty, judging, points, gauge, life, dead, order, open } = done;
  run = null;
  showArt(song, saved);
  const sum = sumOf(counts), ex = byEx();
  $("results").querySelector(".leave").textContent = tour ? "Back to courses" : "Choose a song";
  $("played").textContent = tour ? `${tour.course.name}${dead ? ` · stopped at song ${tour.stage + 1} of ${tour.list.length}` : ""}` : `${titleOf(song)} · ${chartLabel(saved, song).name} ${saved.level ?? "?"}`;
  $("grade").textContent = ex ? gradeOf(points, total) : nanokiGrade(sum, total);
  $("how").textContent = [ex ? `Score ${showNanoki(scoreOf(sum, total))}, ${nanokiGrade(sum, total)}` : `EX score ${points} / ${total * 2}, ${gradeOf(points, total)}`,
    judging !== "easy" && `${STRICT[judging]} judging`, open && "Compact", order, assisted]
    .filter(Boolean).join(" · ");
  const all = dead ? "" : fullOf(done), full = !!all, perfect = all === "perfect";
  if (full && assisted !== "Autoplay") $("grade").append(fullMark(perfect));
  const clear = assisted === "Autoplay" ? null : isClear({ gauge, life, dead }) ? (tour ? 2 : CLEARS.indexOf(gauge)) : 0; // null: nobody played
  $("grade").className = clear ? `clear-${CLEARS[clear]}` : clear === 0 ? "failed" : "";
  const best_ = assisted ? null : tour ? keepCourse(done, all, clear) : recordOf(song, saved, open);
  // By rate, because a chart with #RANDOM can have more notes one time than another.
  const better = !assisted && (!best_ || points * best_.total > best_.points * total);
  const taps = tour ? undefined : packTaps(done.taps), mine = { counts, total, path: pathOf(marks, total, "weight"), taps };
  const nanoki = betterNanoki(best_?.nanoki, mine), news = !assisted && (ex ? better : beatsNanoki(mine, best_?.nanoki));
  const shown = better || (points === best_?.points && total === best_.total && !best_.taps); // its way through the song is kept
  if (!assisted && !tour) keepRecord(song, saved, open, { nanoki, ...(better ? { points, total } : { points: best_.points, total: best_.total }), combo: Math.min(Math.max(best, best_?.combo || 0), better ? total : best_.total), full: full || !!best_?.full, ...((perfect || isPerfect(best_)) && { perfect: true }), clear: Math.max(clear, best_?.clear || 0),
    ...(shown ? { path: pathOf(marks, total, "points"), taps } : { path: best_.path, taps: best_.taps }) });
  $("record").textContent = [clear === null ? "" : clear ? `${GAUGES[gauge].name} clear` : "Failed", full && (perfect ? "Perfect play" : "Full combo"), news && clear && "New best"].filter(Boolean).join(" · ");
  const names = [...JUDGES, { name: "Miss", color: COLORS.dim }];
  $("counts").replaceChildren(...pairs(names.map((j, i) => [j.name, counts[i]])).map((row, i) => {
    const bar = element("i");
    bar.style.setProperty("--part", `${100 * counts[i] / Math.max(total, 1)}%`);
    bar.style.setProperty("--bar", names[i].color);
    row.firstChild.after(bar);
    return row;
  }));
  const facts = [["Gauge", `${percent(life)}%`], ["Best combo", `${best} / ${total}`], ["Early", early], ["Late", late]];
  if (empty) facts.push(["Empty taps", empty]);
  $("facts").replaceChildren(...pairs(facts));
  // The usual error of the hits shows how far the touch offset is off.
  const middle = Math.round(errors.sort((a, b) => a - b)[errors.length >> 1] * 1000);
  const enough = errors.length >= 30;
  $("timing").textContent = !enough ? "" : middle
    ? `Your hits are usually ${Math.abs(middle)} ms ${middle < 0 ? "early" : "late"}.` : "Your hits are usually right on time.";
  $("frames").textContent = set.fps ? frameFacts(gaps) : "";
  const next = Math.max(-200, Math.min(200, Math.round((set.touch + middle) / 5) * 5));
  $("fix").hidden = !enough || next === set.touch;
  $("fix").textContent = `Set touch offset to ${next} ms`;
  $("fix").onclick = () => { change("touch", next); $("fix").hidden = true; };
  show("results");
  drawGraphs({ ...done, plays: assisted !== "Autoplay" });
  countUp(ex ? (part) => showRate(points * part, total) : (part) => showNanoki(scoreOf(sum, total) * part));
  $("results").querySelector(".page").scrollTop = 0;
}

// The score and the bars grow, then the grade comes.
function countUp(show) {
  const from = performance.now() + ($("curtain").hidden ? 0 : CURTAIN.move * .6), page = $("results"); // when it can be seen
  const grow = () => {
    const at = set.effects && screen === "results" ? Math.max(0, Math.min(1, (performance.now() - from) / 700)) : 1, grown = 1 - (1 - at) ** 3;
    $("rate").textContent = show(grown);
    page.style.setProperty("--grown", grown);
    page.classList.toggle("counting", at < 1);
    if (at < 1) requestAnimationFrame(grow);
  };
  grow();
}

/* Best results, kept in this browser. Each has the best EX score, {points, total, path, taps}, and since 0.74 the best Nanoki
   score, `nanoki`, with how many there were of each judgment. The keys end in "touch", or in "open" for Compact Mode; those that end in "lr2" are from
   when LR2's judging could be chosen, and are only kept. */

const RECORDS = "bms-play-records", LAST = "bms-play-last";
let records = {};
try { records = JSON.parse(localStorage.getItem(RECORDS)) || {}; } catch { /* storage is off or empty */ }
const wayOf = (open = run ? run.open : set.open) => (open ? "open" : "touch");
// Charts of a song that have the same title are told apart by their files, since 0.92. Before, they shared one record.
const twinsOf = (of, each) => of.charts.filter((one) => one.title === each.title && one.subtitle === each.subtitle);
const keyWith = (of, each, open, ...more) => [of.id, each.title, each.subtitle, ...more, wayOf(open)].join("|");
const recordKey = (of, each, open) => keyWith(of, each, open, ...(twinsOf(of, each).length > 1 ? [`file:${each.file}`] : []));
const recordOf = (of, each, open) => {
  const key = recordKey(of, each, open), old = records[key] ? null : keyWith(of, each, open);
  return records[key] || (old !== key && records[old] ? shareOf(records[old], twinsOf(of, each), each.file) : undefined);
};

// What a record that several charts shared says about one of them: each score is of the chart with as many notes. Which one was
// cleared how is not known, so that stays with the scores.
const shares = new WeakMap(); // old record: {file: its share}
function shareOf(old, twins, file) {
  if (!shares.has(old)) {
    const sizes = twins.map((one) => [one, one.notes, one.notes && one.notes + decode(one).holds.length]), random = twins.filter((one) => one.random);
    const owner = (total) => (sizes.find(([, , all]) => all === total) || sizes.find(([, notes]) => notes === total) || (random.length === 1 && random))?.[0]?.file;
    const found = {}, { points, total, path, taps, nanoki, combo, clear } = old;
    const whole = nanoki && nanoki.counts.reduce((a, b) => a + b) === nanoki.total && fullOf(nanoki), ours = nanoki && owner(nanoki.total);
    if (ours) found[ours] = { nanoki, points: 2 * nanoki.counts[0] + nanoki.counts[1], total: nanoki.total, taps: nanoki.taps };
    const other = owner(total);
    if (other) found[other] = { ...found[other], points, total, path, taps };
    for (const [name, one] of Object.entries(found)) {
      Object.assign(one, { combo: Math.min(combo || 0, one.total), clear, full: name === ours && !!whole, ...(name === ours && whole === "perfect" && { perfect: true }) });
    }
    shares.set(old, found);
  }
  return shares.get(old)[file];
}
function keepRecord(of, each, open, record) {
  records[recordKey(of, each, open)] = record;
  keepRecords();
}

function keepRecords() {
  try { localStorage.setItem(RECORDS, JSON.stringify(records)); } catch {
    try { localStorage.setItem(RECORDS, JSON.stringify(records, (name, value) => (name === "taps" ? undefined : value))); } catch { /* not kept */ } // no room for every note
  }
}

// A backup is a small JSON file. The song in each key is told by its ID, so the results fit again after an import.
const BACKUP = "nanoki-results", MOST_BACKUP = 2e7;
const backup = () => ({
  kind: BACKUP, version: 1, records, courses: courseBackup(),
  settings: set, favorites: [...favorites], banners: cuts, frames: frameTimes, // since 0.70
  previews: previewTimes, // since 0.72
  collections: collectionBackup(), // since 0.85
  places, // since 0.86
});
const hasBackup = () => [records, cuts, places, frameTimes, previewTimes].some((one) => Object.keys(one).length) || courses.length > 0 || favorites.size > 0 || collections.length > 0;
const today = () => {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
};

async function backUp() {
  const done = await saveFile(`${BACKUP}-${today()}.json`, JSON.stringify({ ...backup(), saved: new Date().toISOString() }));
  return done > 0 ? "The backup is saved." : done < 0 ? "The backup could not be saved." : "";
}

// The Android app also keeps a copy outside itself, which stays when it is uninstalled. It is written when something
// has changed, never while a song is played, and never when there is nothing to keep.
const COPIES = "Documents/Nanoki";
const canCopy = () => !!window.AndroidApp?.canCopy?.();
let copied = "";
function keepCopy() {
  if (playing || !loaded || !hasBackup() || !canCopy()) return;
  const text = JSON.stringify(backup());
  if (text === copied) return;
  copied = text;
  AndroidApp.copy(`nanoki-${today()}.json`, JSON.stringify({ ...backup(), saved: new Date().toISOString() }));
}
window.copyKept = (done) => { if (!done) copied = ""; }; // again after the next change of screen

// The results in a backup; whatever does not look like one is left out.
function readBackup(text) {
  let data = null;
  try { data = JSON.parse(text); } catch { /* told below */ }
  if (data?.kind !== BACKUP || !data.records || typeof data.records !== "object") throw new ImportError("That file is not a Nanoki backup.");
  if (data.version !== 1) throw new ImportError("That backup is from a newer version of Nanoki.");
  return [data, ...Object.entries(data.records).filter(([key, one]) => /^[0-9a-f]{16}\|.*\|(touch|open|lr2)$/s.test(key)
    && one && isWhole(one.total, 1e6) && one.total && isWhole(one.points, one.total * 2) && isWhole(one.combo, one.total))];
}

async function restore() {
  const files = await chooseFiles(false, ".json");
  if (!files.length) return "";
  if (files.some((file) => file.size > MOST_BACKUP)) throw new ImportError("That file is not a Nanoki backup.");
  return await restoreFrom(files) || "Nothing in the backup is better than what is here.";
}

// Adds results, [key, record], to those that are here; the better ones stay. Gives how many were better.
function takeResults(found) {
  let better = 0;
  for (const [key, { points, total, combo, full, perfect, clear, path, taps, nanoki }] of found) {
    const mine = records[key], way = { path: isPath(path, points) ? path : undefined, taps: isTaps(taps, total, "points", points) ? taps : undefined };
    if (mine && mine.total !== total) { // from before 0.83, or with #RANDOM: the better rate stays
      const fuller = betterNanoki(mine.nanoki, soundNanoki(nanoki)), ahead = points * mine.total > mine.points * total;
      const best = { ...mine, ...(ahead && { points, total, ...way }), nanoki: fuller,
        full: full === true || mine.full, ...(((full === true && perfect === true) || isPerfect(mine)) && { perfect: true }), clear: Math.max(CLEARS[clear] ? clear : 0, mine.clear || 0) };
      best.combo = Math.min(Math.max(combo, mine.combo || 0), best.total);
      if (JSON.stringify(best) === JSON.stringify(mine)) continue;
      records[key] = best;
      better += 1;
      continue;
    }
    const both = {
      points: Math.max(points, mine?.points || 0), total, combo: Math.max(combo, mine?.combo || 0),
      full: full === true || !!mine?.full, ...(((full === true && perfect === true) || isPerfect(mine)) && { perfect: true }), clear: Math.max(CLEARS[clear] ? clear : 0, mine?.clear || 0),
      ...(points > (mine?.points ?? -1) || (points === mine.points && !mine.taps && (way.taps || !mine.path)) ? way : { path: mine.path, taps: mine.taps }),
      nanoki: betterNanoki(mine?.nanoki, soundNanoki(nanoki)),
    };
    if (mine && ["points", "combo", "full", "clear"].every((name) => both[name] === (mine[name] || (name === "full" ? false : 0))) && both.path === mine.path && both.taps === mine.taps && both.nanoki === mine.nanoki && isPerfect(both) === isPerfect(mine)) continue;
    records[key] = both;
    better += 1;
  }
  keepRecords();
  return better;
}

// `any`: other files are left out. Gives what was restored, in words.
async function restoreFrom(files, any) {
  const found = [];
  let better = 0, added = 0, gathered = 0, latest = {}, more = 0;
  for (const file of files) {
    let read;
    try { read = readBackup(await (await file.read()).text()); } catch (error) {
      if (any) continue;
      throw error;
    }
    const [data, ...results] = read;
    found.push(...results);
    added += restoreCourses(data.courses);
    gathered += restoreCollections(data.collections);
    more += restoreChoices(data);
    if (data.settings && String(data.saved) > String(latest.saved || "")) latest = data;
  }
  better = takeResults(found);
  const before = JSON.stringify(set);
  if (latest.settings && typeof latest.settings === "object") {
    takeSettings({ ...latest.settings });
    if (JSON.stringify(set) !== before) {
      more += 1;
      change("effects", set.effects); // shows and keeps them all
    }
  }
  forgetBanners();
  const news = [better && `Results of ${better} ${better === 1 ? "chart" : "charts"}`, added && `${added} ${added === 1 ? "course" : "courses"}`, gathered && `${gathered} ${gathered === 1 ? "collection" : "collections"}`, more && "your settings and choices"].filter(Boolean).join(" and ");
  return news ? `${news[0].toUpperCase()}${news.slice(1)} ${better + added + gathered === 1 && !better && !more ? "is" : "are"} restored.` : "";
}

/* Choosing a chart. The list holds the charts of one difficulty. */

const plain = (text) => text.normalize("NFKC").toLowerCase();
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
let rows = [], tab = "", ready = false, row = null, picked = null, order = 0;
const ORDERS = [["level", "Level ↑"], ["level", "Level ↓", -1], ["title", "Title"], ["bpm", "BPM"]];

// Song select shows the charts for 7 keys or those for 5 keys, never both together.
const KEYS = "bms-play-keys";
let keysShown = kept(KEYS, 7) === 5 ? 5 : 7;
const inKeys = (one) => one.each.keys === keysShown;
const showKeys = (keys) => {
  if (keys !== keysShown) keepAs(KEYS, keysShown = keys);
};

// `tone`: the class for the color of its level, gray when the difficulty is a guess.
function readLibrary(songs) {
  return songs.flatMap((of) => {
    const credits = creditsOf(of.charts); // songs from before 0.71 can lack them
    of.artist ||= credits.artist;
    of.genre ||= credits.genre;
    const text = plain([titleOf(of), of.subtitle, of.artist, of.genre, ...(of.events || [])].filter(Boolean).join("\n"));
    const charts = of.charts.filter((each) => each.notes && (each.keys === 7 || each.keys === 5))
      .map((each) => {
        const { name, difficulty } = chartLabel(each, of);
        return { of, each, text, name, difficulty, tone: difficulty || "unknown" };
      });
    for (const keys of [7, 5]) placeCharts(charts.filter(({ each }) => each.keys === keys));
    for (const { each } of charts) { // here and not in the import, so that songs from before 0.73 get it too
      if (!each.changes) continue;
      const { min, max } = bpmRange(timeline(each));
      Object.assign(each, { bpmMin: min, bpmMax: max });
    }
    for (const one of charts) one.shared = charts.filter((c) => c.difficulty === one.difficulty && c.each.keys === one.each.keys).length > 1;
    return charts;
  });
}
const sameChart = (a, b) => a.title === b.title && a.subtitle === b.subtitle && a.notes === b.notes;

function say(text) {
  $("status").textContent = text;
  $("status").hidden = !text;
}

// The charts of a song that share a difficulty, easiest first. Sorted by title or BPM they share one row, which opens
// to a list of them. Sorted by level each has a row.
const inGroups = () => ORDERS[order][0] !== "level";
const groups = new WeakMap(); // a list of rows: its length, and the rows by shareKey. To look through 1000 songs once, not for each
function sharing(one, from = rows) {
  if (!one.shared) return [one];
  let kept = groups.get(from);
  if (kept?.length !== from.length) {
    groups.set(from, kept = { length: from.length, by: new Map() });
    for (const each of from) {
      const key = shareKey(each);
      if (kept.by.has(key)) kept.by.get(key).push(each); else kept.by.set(key, [each]);
    }
    for (const all of kept.by.values()) all.sort((a, b) => (a.each.level ?? 1e3) - (b.each.level ?? 1e3));
  }
  return kept.by.get(shareKey(one)) || [];
}
let unfolded = ""; // the shareKey of the row that is open
const shownLast = new Map(); // "song|difficulty": the chart that was open last
const shareKey = (one) => `${one.of.id}|${one.difficulty}|${one.each.keys}`;
function shownOf(one, from) {
  const all = sharing(one, from), last = shownLast.get(shareKey(one));
  return all.find((each) => each.each === last) || all[0];
}

function matching() {
  const words = plain($("search").value).split(/\s+/).filter(Boolean);
  return rows.filter((one) => one.difficulty === tab && inKeys(one) && inCollection(one.of) && words.every((word) => one.text.includes(word)) && fitsFilter(one));
}

function visibleRows() {
  const [by, , way = 1] = ORDERS[order];
  const value = { title: () => 0, level: (one) => one.each.level ?? 1e3, bpm: (one) => one.each.bpmMax ?? 0 }[by];
  const byTitle = (a, b) => collator.compare(titleOf(a.of), titleOf(b.of)) || (a.each.level ?? 1e3) - (b.each.level ?? 1e3);
  const found = matching();
  return (inGroups() ? found.filter((one) => one === shownOf(one, found)) : found).sort((a, b) => (value(a) - value(b)) * way || byTitle(a, b));
}

// A grade, with a small plus after it for a full combo, or a star for a perfect play.
function gradeText(record) {
  const node = element("span", `grade ${!record ? "none" : record.clear ? `clear-${CLEARS[record.clear]}` : "failed"}`, (record && gradeIn(record)) || "–");
  if (record?.full) node.append(fullMark(isPerfect(record)));
  return node;
}
function fullMark(perfect) {
  const mark = element("sup", "", perfect ? "" : "+");
  if (perfect) mark.append(icon("star"));
  mark.setAttribute("aria-label", perfect ? "perfect play" : "full combo");
  return mark;
}

// The banners in the list: each is read once its row comes near, and kept until the songs change.
const banners = new Map(); // song ID: URL, or null without a banner
let bannersFor = ""; // the setting "Songs without a picture" that they were read with
async function stripFor(of) {
  if (!banners.has(of.id)) banners.set(of.id, pictureUrlOf(of, "banner").then(async (picture) => picture?.url || await savedStrip(of).catch(() => null) || cutStrip(of)).catch(() => null));
  const reading = banners.get(of.id), url = await reading;
  if (banners.get(of.id) === reading) {
    if (url === undefined) banners.delete(of.id); else banners.set(of.id, url);
  }
  return url;
}
const nearRows = new IntersectionObserver((entries) => entries.forEach(async ({ isIntersecting, target }) => {
  if (!isIntersecting) return;
  nearRows.unobserve(target);
  const url = await stripFor(target.of);
  if (target.isConnected && !target.querySelector("img")) putBanner(target, url);
}), { root: $("list"), rootMargin: "400px 0px" });

function putBanner(button, url) {
  if (!url) return;
  const image = element("img");
  image.alt = "";
  image.decoding = "sync"; // so that it does not blink when the list is drawn again
  image.src = url;
  button.prepend(image);
}

function forgetBanner(id) {
  Promise.resolve(banners.get(id)).then((it) => it && URL.revokeObjectURL(it));
  banners.delete(id);
}

function forgetBanners() {
  for (const url of banners.values()) Promise.resolve(url).then((it) => it && URL.revokeObjectURL(it));
  banners.clear();
}

// A chart in the open row of its song.
function chartRow(one) {
  const button = element("button", "chart");
  button.type = "button";
  if (one === row) button.setAttribute("aria-current", "true");
  button.append(element("span", `level ${one.tone}`, String(one.each.level ?? "?")), original("span", "names", one.name), gradeText(recordOf(one.of, one.each)));
  button.addEventListener("click", () => {
    picked = one.of;
    openRow(one);
  });
  return button;
}

function showList() {
  const found = visibleRows(), all = matching(), list = $("list"), place = list.scrollTop;
  $("songs").className = tab;
  $("hero").hidden = $("sort").hidden = $("compact").hidden = !rows.length;
  $("empty").hidden = !loaded || rows.length > 0;
  list.hidden = !rows.length;
  $("keys").hidden = new Set(rows.map((one) => one.each.keys)).size < 2;
  $("keys").textContent = `${keysShown}K`;
  $("keys").setAttribute("aria-label", `Charts for ${keysShown} keys. Show those for ${12 - keysShown}`);
  showTabs();
  showChosen();
  $("found").hidden = !rows.length || found.length > 0;
  $("collection-open").hidden = !rows.length;
  $("collection-open").firstChild.textContent = nameOf(shownCollection);
  $("collection-open").setAttribute("aria-label", `Collection: ${nameOf(shownCollection)}. Choose another`);
  $("unfilter").hidden = !filtering() || !rows.length;
  $("unfilter").querySelector("span").textContent = $("more-filter").querySelector("span").textContent = filterText();
  $("unfilter").setAttribute("aria-label", `Shown: ${filterText()}. Show all`);
  for (const button of document.querySelectorAll(".sort")) {
    button.querySelector("span").textContent = ORDERS[order][1];
    button.setAttribute("aria-label", `Sorted by ${ORDERS[order][1].replace("↑", "ascending").replace("↓", "descending")}. Change`);
  }
  if (bannersFor !== set.backdrop) forgetBanners();
  bannersFor = set.backdrop;
  nearRows.disconnect();
  const items = found.map((one) => {
    const group = inGroups() ? sharing(one, all) : [one], several = group.length > 1, open = several && unfolded === shareKey(one);
    const looks = open ? "" : looksOf(one, group.length), drawn = drawnRows.get(one);
    const item = looks && drawn?.looks === looks && fitsBanner(drawn.item.firstChild, banners.get(one.of.id)) ? drawn.item : rowItem(one, group, open);
    drawnRows.set(one, { looks, item });
    const button = item.firstChild, url = banners.get(one.of.id);
    if (typeof url === "string") button.querySelector("img") || putBanner(button, url);
    else if (url !== null && (Object.keys(one.of.pictures || {}).length || wantsStill(one.of))) nearRows.observe(Object.assign(button, { of: one.of }));
    return item;
  });
  const old = [...list.children];
  let same = old.length === items.length, changed = 0;
  for (let i = 0; same && i < items.length; i++) if (old[i] !== items[i] && (items[i].parentNode || (changed += 1) > 20)) same = false;
  if (same) items.forEach((item, i) => item === old[i] || old[i].replaceWith(item)); // most often two: the row chosen before and the new one
  else list.replaceChildren(...items);
  list.scrollTop = place;
}

// A row is drawn again only when it looks different, because 1000 of them take long.
const drawnRows = new WeakMap(); // a row: its item in the list, and what that shows
function looksOf(one, count) {
  const record = recordOf(one.of, one.each);
  return [count, one === row, favorites.has(one.of.id), record ? [gradeIn(record), record.clear, record.full, isPerfect(record)] : "-"].join("|");
}
const fitsBanner = (button, url) => {
  const image = button.querySelector("img");
  return !image || image.getAttribute("src") === url;
};

function rowItem(one, group, open) {
  const { of, each } = one, several = group.length > 1, item = element("li"), button = element("button"), names = element("span", "names");
  const title = original("b", "", titleOf(of));
  if (favorites.has(of.id)) {
    const heart = icon("heart");
    heart.setAttribute("aria-label", "favorite");
    title.append(heart);
  }
  if (several) {
    const count = element("i", "count", String(group.length));
    count.setAttribute("aria-label", `${group.length} charts`);
    count.append(icon("down"));
    title.append(count);
    button.setAttribute("aria-expanded", String(open));
  } else if (one.shared) title.append(element("i", "", one.name));
  names.append(title, original("small", "", artistOf(of, each)));
  button.type = "button";
  if (one === row) button.setAttribute("aria-current", "true");
  button.append(element("span", `level ${one.tone}`, String(each.level ?? "?")), names, gradeText(recordOf(of, each)));
  button.addEventListener("click", () => {
    picked = of;
    if (one !== row) return openRow(one);
    if (!several) return;
    unfolded = open ? "" : shareKey(one);
    showList();
  });
  item.append(button);
  if (open) {
    item.className = "open";
    item.append(...group.map((each) => chartRow(each)));
  }
  return item;
}

// A picture of a song as a URL. Songs from before 0.28 have one picture of unknown kind.
const picturesOf = (of, each) => ({ ...(of.pictures || { any: of.picture }), ...each?.pictures }); // `each` can be rolled
async function pictureUrlOf(of, kind, each) {
  const path = picturesOf(of, each)[kind];
  let url = null;
  try {
    const pack = path && await packOf(of.id), picture = pack && filesOf(pack).get(path), blob = picture && await blobOf(picture); // it can be deleted meanwhile
    if (!blob) return null;
    url = URL.createObjectURL(blob);
    const image = Object.assign(new Image(), { src: url });
    await image.decode(); // so that it does not blink
    return { url, size: image.naturalWidth * image.naturalHeight, shape: image.naturalWidth / image.naturalHeight };
  } catch (error) {
    console.warn(error); // it is only a decoration
    if (url) URL.revokeObjectURL(url);
    return null;
  }
}

// #STAGEFILE, the picture of the song. #BACKBMP is for the lanes (`loadLaneArt`), but goes here when the other is missing or a
// smaller logo. Sizes in pixels, 0 for none.
const stageFirst = (stage, back) => stage > 0 && (stage >= LOGO || stage >= back);
async function largePictureOf(of, each) {
  const [back, stage] = await Promise.all([pictureUrlOf(of, "back", each), pictureUrlOf(of, "stage", each)]);
  const [best, other] = stageFirst(stage?.size || 0, back?.size || 0) ? [stage, back] : [back, stage];
  if (other) URL.revokeObjectURL(other.url);
  return best;
}
const stripOf = async (of) => await pictureUrlOf(of, "banner") || await pictureUrlOf(of, "any");
const cssUrl = (url) => (url ? `url("${url}")` : "none");

// The picture of the chosen song, behind its title: a strip upright, a tall panel sideways.
const lying = matchMedia("(orientation: landscape) and (min-width: 48rem)"); // the same as in play.css
const FRAME = 4 / 3; // a large picture fills it when no more than about a quarter is cut off, as of 16:9; others are shown whole
let pictureOf = "", pictureUrl = null, pictureShape = 0; // the shape of one that fills the frame, else 0
let pictureReady = Promise.resolve();
const showPicture = (of) => pictureReady = drawPicture(of);
const placePicture = (of) => $("banner").style.setProperty("--place", `${partShown(of) * 100}%`);
async function drawPicture(of) {
  const mine = `${of.id} ${lying.matches} ${!!of.pictures} ${set.backdrop} ${frameTimes[of.id]}`;
  if (pictureOf === mine) return;
  pictureOf = mine;
  const found = lying.matches ? await largePictureOf(of) || await stripOf(of) : await stripOf(of) || await largePictureOf(of);
  let url = found?.url;
  const still = !url && pictureOf === mine && await stillFor(of);
  if (still) url = URL.createObjectURL(still);
  const image = still ? await createImageBitmap(still).catch(() => null) : null, shape = image ? image.width / image.height : found?.shape;
  image?.close();
  if (pictureOf !== mine) return url && URL.revokeObjectURL(url); // another song was chosen meanwhile
  const banner = $("banner"), old = pictureUrl;
  if (set.effects && (old || url)) { // the old one fades away on top of the new one
    const before = element("div", "before");
    before.style.setProperty("--picture", cssUrl(old));
    before.style.setProperty("--place", banner.style.getPropertyValue("--place"));
    before.classList.toggle("filled", banner.classList.contains("filled"));
    banner.prepend(before);
    setTimeout(() => before.remove(), 250);
  }
  if (old) setTimeout(() => URL.revokeObjectURL(old), 300);
  pictureUrl = url;
  const filled = !!still || (found?.size >= LOGO && Math.min(shape / FRAME, FRAME / shape) > .7);
  pictureShape = filled ? shape || 0 : 0;
  banner.classList.toggle("filled", filled);
  placePicture(of);
  $("cover").replaceChildren(...(url ? [] : [original("span", "", titleOf(of))])); // no picture: its title is one
  banner.style.setProperty("--picture", cssUrl(url));
}
lying.addEventListener("change", () => row && showPicture(row.of));

// The picture on the waiting screen and the result: whole upright, over the whole screen and dark sideways.
const LOGO = 150000; // pixels; a smaller picture is a logo, which is always shown whole
let artOf = null, artUrl = null, artBackdrop = "", artRoll = 0;
async function showArt(of, each) {
  for (const id of ["loading", "results"]) $(id).style.setProperty("--tint", `var(--${chartLabel(each, of).difficulty || "ink"})`);
  if (artOf === of && artBackdrop === set.backdrop && artRoll === each.roll) return;
  [artOf, artBackdrop, artRoll] = [of, set.backdrop, each.roll];
  const put = (url, large, plain) => {
    for (const id of ["loading", "results"]) {
      const screen = $(id), node = $(`${id}-art`);
      node.hidden = !url;
      if (url) node.src = url; else node.removeAttribute("src");
      screen.classList.toggle("backed", !!large);
      screen.classList.toggle("tinted", !!plain);
      screen.style.setProperty("--picture", cssUrl(url));
    }
  };
  put(null);
  if (artUrl) URL.revokeObjectURL(artUrl);
  artUrl = null;
  const at = frameTimes[of.id]; // chosen by the player: it goes before the song's own picture
  let art = at === undefined ? await largePictureOf(of, each) : null;
  if (!art && artOf === of && artRoll === each.roll) {
    const still = await stillFor(of);
    if (artOf !== of || artRoll !== each.roll) return;
    if (still === undefined) { // no time before the song: again at the result
      artOf = null;
      return;
    }
    if (!still) return put(null, false, set.backdrop !== "plain");
    art = { url: URL.createObjectURL(still), size: LOGO };
  }
  if (!art) return;
  if (artOf !== of || artRoll !== each.roll) return URL.revokeObjectURL(art.url);
  artUrl = art.url;
  put(art.url, art.size >= LOGO);
}

// The chosen chart, above the list. The length is known once its notes are here.
function showChosen() {
  $("play").disabled = !ready;
  $("play").firstChild.textContent = choosing ? "Choose" : "Play";
  $("best").hidden = !row;
  showListen();
  if (!row) return;
  const { of, each } = row, record = recordOf(of, each);
  showPicture(of);
  $("title").replaceChildren(original("span", "", titleOf(of)));
  $("artist").replaceChildren(original("span", "", [artistOf(of, each), of.genre || each.genre].filter(Boolean).join(" · ")));
  $("best-grade").replaceChildren(gradeText(record));
  $("best-rate").textContent = `${set.open ? "Compact · " : ""}${record ? scoreIn(record) : "Not played"}`;
  $("bpm").textContent = `BPM ${formatRange(each.bpmMin, each.bpmMax)}`;
  $("notes").textContent = `${each.notes} notes · ${ready ? clock(chart.last) : "–:––"}${each.random ? " · #RANDOM" : ""}`;
}

/* The menu in the corner */

function setMore(open) {
  if (open) {
    const insane = tab === "insane";
    $("more-insane").querySelector("span").textContent = insane ? "Leave Insane" : "Insane";
    $("more-insane").disabled = !insane && !hasCharts("insane");
    for (const id of ["favorite", "practice"]) $(`more-${id}`).disabled = !row;
    $("more-chill").disabled = !row?.each.audio;
    $("more-putting").disabled = !row;
    $("more-favorite").classList.toggle("on", !!row && favorites.has(row.of.id));
    $("more-favorite").firstChild.textContent = row && favorites.has(row.of.id) ? "Remove from favorites" : "Add to favorites";
  }
  $("more").hidden = $("shade").hidden = !open;
  $("more-button").setAttribute("aria-expanded", String(open));
  $("more-button").replaceChildren(icon(open ? "close" : "menu"));
}

function closeSearch() {
  $("search").value = "";
  $("finder").hidden = true;
  showList();
}

// Three buttons for four difficulties: the first changes between two at each tap. Holding the
// last one opens Insane, a view of its own without these buttons. The menu opens it too.
const LOW = ["normal", "beginner"];
let low = "normal"; // the one of the two that was open last
const hasCharts = (name) => rows.some((one) => one.difficulty === name && inKeys(one));
const SHORT = { beginner: "BEG", normal: "NML", hyper: "HYP", another: "ANR" };
const capital = (name) => name[0].toUpperCase() + name.slice(1);

function showTabs() {
  if (LOW.includes(tab)) low = tab;
  $("tabs").hidden = tab === "insane";
  $("compact").setAttribute("aria-pressed", String(set.open));
  $("leave-insane").hidden = tab !== "insane";
  for (const button of $("tabs").children) {
    const name = button.value === "low" ? low : button.value, other = LOW.find((each) => each !== name);
    const swap = button.value === "low" && hasCharts(other);
    // The level that the chosen song has there.
    const there = rows.find((each) => each.of === row?.of && each.difficulty === name && inKeys(each));
    const one = row?.difficulty === name && inKeys(row) ? row : there && shownOf(there);
    const level = one ? String(one.each.level ?? "?") : "–", text = element("span", "", SHORT[name]);
    if (swap) text.append(icon("swap"));
    button.className = name;
    button.replaceChildren(element("b", "", level), text);
    button.setAttribute("aria-pressed", String(name === tab));
    button.setAttribute("aria-label", capital(name) + (one ? `, level ${level}` : ", not in this song")
      + (swap && name === tab ? `, tap for ${capital(other)}` : name === "another" && hasCharts("insane") ? ", hold for Insane" : ""));
    button.disabled = !hasCharts(name) && !swap && !(name === "another" && hasCharts("insane"));
  }
}

function tapTab(which) {
  if (which !== "low") return openTab(which);
  const other = LOW.find((name) => name !== low);
  openTab((LOW.includes(tab) && hasCharts(other)) || !hasCharts(low) ? other : low);
}

// Out of Insane; false when there is nothing else to go to.
function leaveInsane() {
  const to = ["another", "hyper", ...LOW].find(hasCharts);
  if (to) openTab(to);
  return !!to;
}

function openTab(name) {
  if (starting || name === tab || !hasCharts(name)) return;
  tab = name;
  $("list").scrollTop = 0;
  showList();
  // Stay on the song that was picked by hand when it has a chart here.
  const found = visibleRows();
  const next = found.find((one) => one.of === picked) || found[0];
  if (!next) return;
  picked ||= next.of;
  openRow(next, true);
}

function openRow(one, bring) {
  if (starting) return;
  ready = false; // until its notes are read
  if (listening && listening.of !== one.of) stopListening();
  if (row?.of !== one.of && !chill.on && !tour) buffer = sounds = musicOf = null; // the sounds of the song before: a long one takes 200 MB
  row = one;
  unfolded = shareKey(one); // any other row folds
  if (one.shared) shownLast.set(unfolded, one.each);
  tab = one.difficulty;
  showKeys(one.each.keys);
  song = one.of;
  say("");
  try {
    choose(song.charts.indexOf(one.each));
    ready = true;
  } catch (error) {
    console.error(error);
    song = saved = chart = null;
    say("The notes of this chart could not be read.");
  }
  showList();
  autoListen();
  if (bring) $("list").children[visibleRows().indexOf(one)]?.scrollIntoView({ block: "center" });
}

function choose(index) {
  saved = song.charts[index];
  chart = decode(saved);
  lanes = lanesFor(saved.keys);
  down.length = glow.length = flash.length = 0;
  lanes.forEach(() => down.push(0));
  const amounts = new Map(); // the tempo with the most notes sets how fast they fall
  for (const time of chart.times) {
    const { shown: bpm } = chart.pointAt(time + 1e-6);
    amounts.set(bpm, (amounts.get(bpm) || 0) + 1);
  }
  mainBpm = [...amounts].sort((a, b) => b[1] - a[1])[0][0];
  run = null;
  try { localStorage.setItem(LAST, JSON.stringify({ id: song.id, title: saved.title, subtitle: saved.subtitle, notes: saved.notes })); } catch { /* not kept */ }
  layOut();
}

// What was kept for songs under IDs that were wrong, {old ID: new ID}. What is there for the new one stays, and of results the better.
async function followIds(moved) {
  const ids = Object.keys(moved);
  if (!ids.length) return;
  const results = {};
  for (const [key, record] of Object.entries(records)) {
    const old = key.slice(0, 16);
    if (!moved[old]) continue;
    results[moved[old] + key.slice(16)] = record;
    delete records[key];
  }
  for (const id of ids) {
    const right = moved[id];
    for (const [name, all] of [[CUTS, cuts], [PLACES, places], [FRAMES, frameTimes], [PREVIEWS, previewTimes]]) {
      if (id in all && !(right in all)) all[right] = all[id];
      delete all[id];
      keepAs(name, all);
    }
    for (const songs of [favorites, ...collections.map((one) => one.songs)]) if (songs.delete(id)) songs.add(right);
    for (const { charts } of courses) for (const chart of charts) if (chart.id === id) chart.id = right;
  }
  keepAs(FAVORITES, [...favorites]);
  keepCollections();
  keepCourses();
  takeResults(Object.entries(results));
}

let loaded = false; // the songs of this device are read
async function readSongs() {
  forgetBanners();
  rows = readLibrary(await importedSongs());
}

// Before 0.88.3 some texts in Korean files could not be read. The artist and genre that a song lacks are looked up again, once.
const TEXTS = 1; // raise it when more can be read
async function mendTexts() {
  const lacking = (each) => each.notes && !(each.artist && each.genre);
  for (const of of new Set(rows.map((one) => one.of))) {
    if (of.texts === TEXTS || !of.charts.some(lacking)) continue;
    try {
      const found = new Map();
      for (const each of of.charts.filter(lacking)) {
        const { lines, utf8 } = splitLines(await chartFile(of, each)), { artist, genre } = readFacts(lines, utf8, each.file);
        found.set(each.file, { artist: each.artist || artist, genre: each.genre || genre });
      }
      const mend = (song) => {
        song.texts = TEXTS;
        for (const each of song.charts) Object.assign(each, found.get(each.file));
      };
      await inStores("readwrite", (songs) => {
        const request = songs.get(of.id); // it can be deleted meanwhile
        request.onsuccess = () => {
          if (!request.result) return;
          mend(request.result);
          songs.put(request.result);
        };
      });
      const before = `${of.artist}|${of.genre}`;
      mend(of);
      const mine = rows.filter((one) => one.of === of), again = readLibrary([of]);
      if (before === `${of.artist}|${of.genre}`) continue;
      for (const one of mine) {
        one.text = again[0].text;
        drawnRows.delete(one);
      }
      if (screen === "menu") showList();
    } catch (error) {
      console.warn(error); // it is tried again at the next start
    }
  }
}

async function load() {
  audio ||= new AudioContext({ latencyHint: "interactive" });
  // A call or another app may take the sound away.
  audio.onstatechange = () => {
    if (audio.state === "running") return;
    pause();
    if (resting) stopMusic();
    if (listening?.node) stopListening();
  };
  // A browser gives no sound before the first tap. A preview that waits for it begins then.
  addEventListener("click", () => audio.resume(), { once: true, capture: true });
  document.fonts.load('700 17px "Google Sans"').then(layOut, () => {}); // the keys are drawn with it
  try {
    if (canKeep()) await followIds(await mendIds()).catch((error) => console.warn(error));
    await readSongs();
  } catch (error) {
    console.error(error);
    tellStarted();
    return say("This browser does not let the game keep songs. Try outside a private window.");
  }
  loaded = true;
  let last = null;
  try { last = JSON.parse(localStorage.getItem(LAST)); } catch { /* storage is off or empty */ }
  openFirst(rows.find((one) => last?.id === one.of.id && sameChart(last, one.each)));
  tellStarted();
  filesGiven();
  mendTexts();
}

function openFirst(first, added) { // `added`: they were just imported
  say("");
  if (!rows.length) {
    row = picked = song = saved = chart = null;
    ready = false;
    stopListening();
    return showList();
  }
  if (shownCollection && !(first && inCollection(first.of))) {
    if (!added && openInside()) return;
    shownCollection = "";
    keepCollections();
  }
  picked = first?.of;
  if (first) return openRow(first, true);
  if (!rows.some(inKeys)) showKeys(12 - keysShown);
  tab = "";
  openTab(["hyper", ...DIFFICULTIES].find(hasCharts));
}

/* Importing and deleting songs */

let importing = 0, imports = 0; // which import is under way; 0 when none is

function openImport() {
  if (screen !== "archives") importFrom = screen;
  $("import-scan").hidden = !canScan();
  $("import-text").textContent = canScan()
    ? `Put BMS songs into ${AndroidApp.folder() || COPIES} and press Scan, or choose ${canUnpack() ? "ZIP, 7z or RAR" : "ZIP"} files or a folder. ${canKeep() ? `Archives are extracted to ${COPIES}.` : "The game keeps its own copy."}`
    : "Choose BMS songs as ZIP files, or a folder with extracted songs. They stay on this device.";
  $("import-notes").hidden = true;
  $("import-zip").textContent = canUnpack() ? "Archives" : "ZIP files";
  $("import-tools").hidden = !canPack();
  show("import");
}

function closeImport() {
  if (!importing) {
    show(importFrom);
    if (importFrom === "options") showSettings();
    return;
  }
  importing = 0; // songs that are in already stay
  $("import-text").textContent = "Stopping…";
}

function showImporting(on) {
  $("import-scan").hidden = on || !canScan();
  $("import-zip").hidden = $("import-folder").hidden = $("import-film").hidden = on;
  $("import-tools").hidden = on || !canPack();
  $("import-bar").hidden = !on;
  $("import-bar").value = 0;
  $("import-close").textContent = on ? "Stop" : "Close";
}

const canScan = () => !!window.AndroidApp?.scan;
// `folder`: see chooseFiles(). A scan leaves out what an earlier one has read, even when the song was deleted since. The
// first one also restores the backups that it finds, because the app may have been installed again.
async function runImport(folder) {
  if (importing || $("import-zip").hidden) return;
  let chosen;
  const scan = folder === "scan" || folder === "other", made = scan && canKeep() ? await madeFolders() : [];
  try {
    if (scan && canKeep()) AndroidApp.songsKnown(made.join("\n"));
    chosen = await chooseFiles(folder);
  } catch (error) {
    console.error(error);
    $("import-text").textContent = error instanceof ImportError ? error.message : "Those files could not be opened.";
    return;
  }
  const seen = scan ? kept(SCANNED, { files: [] }) : null, before = new Set(seen?.files);
  if (!chosen.length) {
    if (scan && AndroidApp.folder()) $("import-text").textContent = made.length ? "There are no new songs in the folder." : `${AndroidApp.folder()} is empty.`;
    return;
  }
  const mine = importing = ++imports, stopped = () => importing !== mine;
  const problems = [], added = [], here = rows.map((one) => one.of);
  const known = new Map(here.map((of) => [of.id, of])), olds = new Set(known.keys());
  let updated = 0, restored = "", fresh = 0;
  if (!listening?.node) stopListening(); // what plays goes on, but nothing is mixed meanwhile
  showImporting(true);
  $("import-notes").hidden = true;
  $("import-text").textContent = "Looking for songs…";
  navigator.storage?.persist?.().catch(() => {}); // ask the browser not to clear them
  try {
    if (scan && !seen.restored) {
      const backups = chosen.filter((file) => /^[^/]*\.json$/i.test(file.path) && file.size <= MOST_BACKUP);
      if (backups.length) restored = await restoreFrom(backups, true);
      seen.restored = true;
      keepAs(SCANNED, seen);
    }
    const isNew = (key) => !before.has(key);
    const taken = scan && canKeep() ? await madeFrom(chosen) : new Set();
    const isTaken = (part) => part.length === 1 && isArchive(part[0].path) && taken.has(archiveKey(part[0]));
    seen?.files.push(...importParts(chosen).filter(isTaken).map((part) => scanKey(part[0].path, part))); // the next scan does not see their songs
    const read = importParts(chosen).filter((part) => !(scan && part.length === 1 && isArchive(part[0].path))
      || (isNew(scanKey(part[0].path, part)) && !isTaken(part)));
    let number = 0, count = read.length, full = false;
    for (const part of read) {
      if (stopped() || full) break;
      const zip = part.length === 1 && isArchive(part[0].path), troubles = problems.length;
      const tell = (text) => { $("import-text").textContent = `${count > 1 ? `${number + 1} of ${count}: ` : ""}${text}`; };
      if (zip) tell(part[0].path.split("/").pop());
      const how = { film: set.keepFilm, problems, stopped, show: (name, done) => tell(`${name}, unpacking, ${done}%`) };
      const songs = [...songFolders(await openArchives(part, how))].filter(([path, list]) => zip || !scan || isNew(scanKey(path, list)));
      let whole = songs.length > 0 || problems.length === troubles; // nothing went wrong, so it need not be read again
      count += songs.length - 1;
      fresh += songs.length;
      for (const [path, list] of songs) {
        if (stopped() || full) break;
        number += 1;
        const name = path.split("/").filter(Boolean).pop() || "Song";
        const progress = (title, part) => {
          if (stopped()) return;
          $("import-text").textContent = `${count > 1 ? `${number} of ${count}: ` : ""}${title}`;
          $("import-bar").value = (number - 1 + part) / count;
        };
        progress(name, 0);
        let done = false;
        try {
          const result = await importSong(list, { had: (id) => known.get(id), progress, stopped, film: set.keepFilm, from: zip && { archive: archiveKey(part[0]), songs: songs.length } });
          if (!result) break;
          done = true;
          if (result.song) {
            known.set(result.id, result.song);
            if (!added.includes(result.id)) {
              if (olds.has(result.id)) updated += 1;
              added.push(result.id);
            }
          }
          problems.push(...result.problems.map((text) => `${result.title}: ${text}`));
        } catch (error) {
          problems.push(`${name}: ${reason(error)}`);
          full = error?.name === "QuotaExceededError";
        }
        whole &&= done;
        if (scan && !zip && done) seen.files.push(scanKey(path, list));
      }
      if (scan && zip && whole && !stopped() && !full) seen.files.push(scanKey(part[0].path, part));
      if (scan) keepAs(SCANNED, seen);
      if (canUnpack()) AndroidApp.unpackClear();
    }
    if (!fresh && !problems.length && !scan) problems.push("No BMS charts were found.");
  } catch (error) {
    problems.push(`Import: ${reason(error)}`);
  }
  if (canUnpack()) AndroidApp.unpackClear();
  if (seen) keepAs(SCANNED, seen);
  importing = 0;
  if (added.length) {
    await readSongs();
    const here = rows.filter((one) => added.includes(one.of.id));
    importFrom = "menu"; // closing shows the new songs
    openFirst(here.find((one) => one.difficulty === tab && inKeys(one)) || here.find(inKeys) || here[0] || rows.find((one) => one.of.id === row?.of.id), true);
  }
  showImporting(false);
  $("import-text").textContent = added.length ? [[added.length - updated, "Added"], [updated, "Updated"]]
    .filter(([count]) => count).map(([count, what]) => `${what} ${count} ${count === 1 ? "song" : "songs"}.`).join(" ") : scan && !fresh ? "There are no new songs in the folder." : "No songs were added.";
  if (restored) $("import-text").textContent += ` ${restored}`;
  $("import-notes").replaceChildren(...problems.map((text) => original("li", "", text)));
  $("import-notes").hidden = !problems.length;
  autoListen();
}

// Another app opened archives with this one, or shared them. They wait while a song is played or an import is under way.
window.filesGiven = () => {
  if (!loaded || importing || !window.AndroidApp?.hasGiven?.() || !["home", "menu", "import"].includes(screen)) return;
  if (screen !== "import") openImport();
  runImport("given");
};

async function removeSong() {
  const { of } = row;
  stopListening();
  try {
    await deleteSong(of.id);
    forgetSong(of.id);
  } catch (error) {
    console.error(error);
    $("delete-text").textContent = "The song could not be deleted.";
    return;
  }
  musicOf = buffer = sounds = null;
  await readSongs();
  show("menu");
  openFirst(rows.find((one) => one.of.id === of.id && one.difficulty === tab) || rows.find((one) => one.difficulty === tab && inKeys(one)));
}

for (const button of $("tabs").children) button.addEventListener("click", () => tapTab(button.value));

$("leave-insane").addEventListener("click", leaveInsane);
$("compact").addEventListener("click", () => { // other results belong to it, and the filter goes by them
  change("open", !set.open);
  showList();
});
$("keys").addEventListener("click", () => { // the same song when it has a chart there
  showKeys(12 - keysShown);
  $("list").scrollTop = 0;
  const there = rows.filter((one) => inKeys(one) && inCollection(one.of)), same = there.filter((one) => one.of === row?.of);
  const next = same.find((one) => one.difficulty === tab) || same[0];
  if (next) openRow(next, true);
  else if (!there.length || !openInside()) showList();
});
$("play").addEventListener("click", () => (choosing ? chosenFor() : begin(true)));
$("home-play").addEventListener("click", () => show("menu"));
$("more-home").addEventListener("click", () => show("home"));
$("more-button").addEventListener("click", () => setMore($("more").hidden));
$("shade").addEventListener("click", () => setMore(false));
$("more-insane").addEventListener("click", () => {
  setMore(false);
  if (tab === "insane") leaveInsane();
  else openTab("insane");
});
$("more-search").addEventListener("click", () => {
  setMore(false);
  $("finder").hidden = false;
  $("search").focus();
});
$("search-done").addEventListener("click", closeSearch);
for (const button of [$("home-import"), $("more-import"), $("empty-import")]) button.addEventListener("click", openImport);
$("import-scan").addEventListener("click", () => runImport("scan"));
$("import-zip").addEventListener("click", () => runImport(false));
$("import-folder").addEventListener("click", () => runImport(true));
$("import-close").addEventListener("click", closeImport);
$("delete-yes").addEventListener("click", removeSong);
$("delete-no").addEventListener("click", goBack);

const HOLD = 400; // milliseconds
{
  const button = $("tabs").lastElementChild;
  let timer = 0;
  const stop = () => clearTimeout(timer);
  // Letting go after holding is not a tap, neither here nor on the button that then lies under the finger.
  const letGo = (event) => {
    if (!event.detail) return; // from a keyboard
    event.stopPropagation();
    event.preventDefault();
  };
  const open = () => {
    stop();
    window.addEventListener("click", letGo, true);
    window.addEventListener("pointerdown", () => window.removeEventListener("click", letGo, true), { once: true, capture: true });
    openTab("insane");
  };
  button.addEventListener("pointerdown", (event) => {
    stop();
    if (!event.button) timer = setTimeout(open, HOLD);
  });
  for (const name of ["pointerup", "pointercancel", "pointerleave"]) button.addEventListener(name, stop);
  // Also from a right click or the menu key; and a long touch must not open the browser's menu.
  button.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    if (tab !== "insane") open();
  });
}
$("search").addEventListener("input", showList);
$("search").addEventListener("keydown", (event) => event.key === "Enter" && event.target.blur()); // puts the keyboard away
for (const button of document.querySelectorAll(".sort")) button.addEventListener("click", () => {
  order = (order + 1) % ORDERS.length;
  $("list").scrollTop = 0;
  showList();
});
$("cancel").addEventListener("click", goBack);
$("resume").addEventListener("click", () => begin(false));
$("done").addEventListener("click", goBack);
for (const [name, act] of [["again", () => (tour ? startCourse(tour.course) : begin(true))], ["options", openSettings], ["leave", leave]]) {
  for (const node of document.querySelectorAll(`.${name}`)) node.addEventListener("click", act);
}
$("pause").addEventListener("click", pause);
// While other fingers are on the keys the browser makes no click, so these act on the touch.
for (const [id, ...change] of [["faster", "visible", -1], ["slower", "visible", 1], ["cover-less", "cover", -1], ["cover-more", "cover", 1]]) {
  $(id).addEventListener("pointerdown", () => tune(...change));
  $(id).addEventListener("click", (event) => event.detail || tune(...change)); // from a keyboard
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) return autoListen();
  pause();
  if (resting) stopMusic();
  stopListening();
  keepCopy();
});
$("listen").addEventListener("click", switchPreview);
new ResizeObserver(() => {
  const before = sideways;
  layOut();
  if (sideways !== before) showSettings(); // each form has settings of its own
}).observe(canvas);
showSettings();
setMore(false);
addEventListener("DOMContentLoaded", load); // when the other scripts are here
