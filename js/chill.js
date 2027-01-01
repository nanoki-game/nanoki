"use strict";

// Chill Mode: watching and listening, one song after another. It starts only at a tap and keeps no results.
// Three views that change while the song goes on: its video, the notes played by themselves, and the whole chart.
const CHILL = "bms-play-chill", CHILL_HIDE = 4000, CHILL_VIEWS = ["video", "notes", "chart"];
const chill = {
  on: false, playing: false, time: 0, end: 0, job: 0, came: "home",
  one: null, queue: [], next: null, sheet: null, wave: null, touched: 0, hide: 0, drag: null, loading: false,
  ...{ view: "video", shuffle: false, repeat: false, favorites: false, difficulty: "hyper" }, ...kept(CHILL, {}),
};
if (!CHILL_VIEWS.includes(chill.view)) chill.view = "video";
const keepChill = () => keepAs(CHILL, Object.fromEntries(["view", "shuffle", "repeat", "favorites", "difficulty"].map((name) => [name, chill[name]])));

/* Which songs, and which chart of each */

const chartsOf = (of) => rows.filter((one) => one.of === of && one.each.audio)
  .sort((a, b) => DIFFICULTIES.indexOf(a.difficulty) - DIFFICULTIES.indexOf(b.difficulty) || (a.each.level ?? 0) - (b.each.level ?? 0));
function chartFor(of) {
  const every = chartsOf(of), seven = every.filter((one) => one.each.keys === 7), all = seven.length ? seven : every;
  return [chill.difficulty, "another", "hyper", "normal"].map((name) => all.find((one) => one.difficulty === name)).find(Boolean) || all[0];
}

function fillQueue() {
  const songs = [...new Set(rows.filter((one) => one.each.audio).map((one) => one.of))]
    .filter((of) => !chill.favorites || favorites.has(of.id)).sort((a, b) => collator.compare(titleOf(a), titleOf(b)));
  chill.songs = songs;
  chill.queue = [...songs];
  if (chill.shuffle) {
    for (let i = songs.length - 1; i > 0; i -= 1) {
      const other = Math.floor(Math.random() * (i + 1));
      [chill.queue[i], chill.queue[other]] = [chill.queue[other], chill.queue[i]];
    }
    const here = chill.queue.indexOf(chill.one?.of);
    if (here > 0) chill.queue.unshift(...chill.queue.splice(here, 1));
  }
}
const songAfter = (way = 1) => {
  const { queue } = chill, at = queue.indexOf(chill.one?.of);
  return queue.length ? queue[(at + way + queue.length) % queue.length] : null;
};

/* Opening and closing */

function openChill(one) {
  chill.came = screen;
  chill.on = true;
  chill.one = null;
  const first = one || (row?.each.audio ? row : null);
  fillQueue();
  show("chill");
  openChillList(!one);
  setChillView(chill.view);
  if (one) {
    chill.difficulty = one.difficulty;
    playInChill(one);
  } else if (first || chill.queue.length) setInChill(first || chartFor(chill.queue[0]));
  showChill();
}

function closeChill() {
  chillPause();
  chill.job += 1;
  clearTimeout(chill.hide);
  Object.assign(chill, { on: false, one: null, next: null, sheet: null, loading: false });
  sheetWatcher?.disconnect();
  sheetWatcher = null;
  $("chill-sheet").replaceChildren();
  buffer = sounds = musicOf = run = null;
  canvas.style.visibility = "";
  closeFilm();
  layOut();
}

function backFromChill() {
  if (!$("chill-list").hidden && chill.playing) openChillList(false);
  else {
    const { came } = chill;
    closeChill();
    show(came);
  }
  return true;
}

/* A song */

// Choose a song without starting it. False when its notes cannot be read.
function setInChill(one) {
  chillPause();
  chill.job += 1;
  picked = one.of;
  openRow(one);
  if (!chart) return false;
  buffer = sounds = musicOf = null;
  chill.loading = chill.looked = false;
  chill.one = one;
  chill.time = 0;
  chill.end = chart.last + 1;
  chillChart();
  showChill();
  const mine = chill.job;
  loadFilm(one.of, one.each, true, true).then(() => {
    if (chill.job !== mine) return;
    chill.looked = true; // now it is known whether there is a picture
    film?.at(chill.time, false);
    setChillView(chill.view);
    film?.trim(chill.end, () => chill.job !== mine);
  });
  return true;
}

// What depends on the chart: the notes, the columns and the wave.
function chillChart() {
  run = null;
  chill.sheet = chill.wave = null;
  setChillView(chill.view);
}

const chillKey = (one) => `${one.of.id} ${one.of.charts.indexOf(one.each)}`;
const wholeSong = (one, progress, stopped) => loadSounds(audio, one.of, one.each, lanesFor(one.each.keys).map(() => false), progress, stopped);

async function playInChill(one) {
  if (!one || !setInChill(one)) return;
  const mine = chill.job, over = () => chill.job !== mine;
  chill.loading = "0%";
  showChill();
  try {
    await audio.resume();
    const ready = chill.next?.key === chillKey(one) ? await chill.next.disc : null;
    if (over()) return;
    chill.next = null;
    const disc = ready || await wholeSong(one, (part) => {
      if (over()) return;
      chill.loading = `${Math.floor(100 * part)}%`;
      $("chill-play").firstChild.textContent = chill.loading;
    }, over);
    if (over()) return;
    if (!disc) throw new Error("none of the sounds can be read");
    sounds = disc;
    buffer = disc.music;
    chill.end = Math.max(buffer.duration, chart.last + 1);
    chill.wave = null;
    chill.loading = false;
    chillGo();
  } catch (error) {
    console.error(error);
    if (over()) return;
    chill.loading = false;
    showChill();
    $("chill-artist").textContent = "This song could not be played.";
  }
}

// Load the song that comes next while this one plays.
function prepareNext() {
  const of = chill.repeat ? null : songAfter(), one = of && of !== chill.one.of && chartFor(of), key = one && chillKey(one);
  if (!one || chill.next?.key === key) return;
  const next = chill.next = { key };
  next.disc = wholeSong(one, () => {}, () => chill.next !== next).catch(() => null);
}

/* Playing */

function chillGo() {
  if (chill.playing || document.hidden) return showChill();
  if (!buffer) return playInChill(chill.one);
  if (chill.time >= chill.end - .1) chill.time = 0;
  audio.resume();
  startMusic(chill.time);
  readClock();
  chill.playing = true;
  skipTo(chill.time);
  showChill();
  wake();
  requestAnimationFrame(chillStep);
}

function chillPause() {
  if (!chill.playing) return;
  chill.playing = false;
  stopMusic();
  film?.stop();
  clearTimeout(chill.hide);
  showControls(true);
  showChill();
}

function chillStep() {
  if (!chill.playing) return;
  readClock();
  const time = songTime(performance.now());
  chill.time = Math.max(0, time);
  if (time >= chill.end) return chillEnded();
  if (chill.view !== "chart") film?.at(time);
  if (chill.view === "notes") {
    run.time = time;
    passNotes(time);
    draw();
  }
  if (chill.view === "chart") moveLine();
  if ($("chill").classList.contains("shown")) drawWave();
  if (time > 8 && !chill.next) prepareNext();
  requestAnimationFrame(chillStep);
}

function chillEnded() {
  chillPause();
  chill.time = 0;
  const of = chill.repeat ? chill.one.of : songAfter();
  if (of === chill.one.of) chillGo();
  else playInChill(chartFor(of));
}

function chillSeek(time) {
  chill.time = Math.max(0, Math.min(chill.end - .2, time));
  if (chill.playing) {
    startMusic(chill.time);
    readClock();
  }
  if (film) {
    film.time = null; // a jump
    if (chill.view !== "chart") film.at(chill.time, false);
  }
  skipTo(chill.time);
  draw();
  moveLine(true);
  drawWave();
}

// The notes from a time on; those before it count as played.
function skipTo(time) {
  if (!chart) return;
  run = newRun();
  run.time = time;
  run.queues.forEach((queue, lane) => {
    const passed = after(queue, time, (note) => note.time);
    run.next[lane] = passed;
    const last = queue[passed - 1];
    if (last?.hold && last.hold.endTime > time) run.held[lane] = last;
  });
}

/* The three views */

function setChillView(view) {
  chill.view = view;
  const sheet = view === "chart";
  canvas.style.visibility = view === "notes" ? "" : "hidden";
  showFilm(!sheet, view === "video");
  if (sheet) film?.stop();
  else if (film) {
    film.time = null;
    film.at(chill.time, chill.playing);
  }
  $("chill-sheet").hidden = !sheet;
  $("chill-cover").hidden = view !== "video" || !!film || !chill.looked;
  if (chill.one) $("chill-cover").replaceChildren(original("span", "", titleOf(chill.one.of)));
  for (const button of $("chill-views").children) button.setAttribute("aria-pressed", String(button.value === view));
  layOut();
  if (chart && chill.one) {
    skipTo(chill.time);
    if (sheet) drawSheet();
    draw();
    drawWave();
  }
  wake();
}

/* The whole chart in columns from left to right, each read upwards */

const SHEET = { beat: 24, left: 40, right: 30, bar: 20, foot: 24, top: 12, scale: 2 };
let sheetWatcher = null;

function drawSheet() {
  const frame = $("chill-sheet");
  if (!frame.clientHeight || chill.sheet?.chart === chart) return;
  const beats = Math.max(8, Math.floor((frame.clientHeight - SHEET.top - SHEET.foot) / SHEET.beat / 4) * 4), columns = [];
  chart.bars.forEach((bar, i) => {
    let column = columns[columns.length - 1];
    if (!column || column.beats + bar.length > beats + 1e-7) columns.push(column = { first: i, from: bar.beat, beats: 0 });
    column.last = i;
    column.beats += bar.length;
  });
  const wide = lanes.reduce((sum, lane) => sum + lane.width, SHEET.left + SHEET.right);
  const most = Math.max(...columns.map((column) => column.beats)), beat = Math.min(SHEET.beat, (frame.clientHeight - SHEET.top - SHEET.foot) / most);
  const tall = SHEET.top + most * beat + SHEET.foot, base = SHEET.top + most * beat;
  chill.sheet = { chart, columns, wide, beat, base, at: -1 };
  sheetWatcher?.disconnect();
  // Only the columns near the screen are drawn: all of them would need too much memory.
  sheetWatcher = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting) drawColumn(columns[target.dataset.column], painter(target, wide, tall, SHEET.scale));
      else target.width = target.height = 0;
    }
  }, { root: frame, rootMargin: "0px 300px" });
  const line = element("i");
  line.style.width = `${wide - SHEET.left - SHEET.right + 12}px`;
  frame.replaceChildren(...columns.map((_, i) => {
    const node = element("canvas");
    node.width = node.height = 0;
    node.dataset.column = i;
    Object.assign(node.style, { width: `${wide}px`, height: `${tall}px` });
    sheetWatcher.observe(node);
    return node;
  }), line);
  chill.touched = 0;
  moveLine(true);
}

function drawColumn(column, g) {
  const { beat: size, base } = chill.sheet, from = column.from, to = from + column.beats;
  const y = (beat) => base - (beat - from) * size, top = y(to), left = SHEET.left;
  const inside = (one) => one.beat >= from - 1e-7 && one.beat < to - 1e-7;
  let right = left;
  const x = lanes.map((lane) => (right += lane.width) - lane.width), wide = right - left;
  box(g, left, top, wide, base - top, INK.field);
  lanes.forEach((lane, i) => lane.scratch && box(g, x[i], top, lane.width, base - top, INK.scratch));
  for (const edge of [...x, right]) box(g, edge - .25, top, .5, base - top, "#fff", .16);
  for (let i = column.first; i <= column.last; i += 1) {
    const bar = chart.bars[i];
    for (let half = 1; half / 2 < bar.length - 1e-7; half += 1) box(g, left, y(bar.beat + half / 2) - .25, wide, .5, "#fff", half % 2 ? .08 : .22);
    box(g, left, y(bar.beat) - .5, wide, 1, "#fff", .62);
    label(g, left - 6, y(bar.beat) - 2, String(i).padStart(3, "0"), 11, COLORS.dim, "right");
    if (bar.count) box(g, right + 3, y(bar.beat + bar.length) + .5, Math.max(bar.heat * SHEET.bar, 1), bar.length * size - 1, COLORS.dim, .5);
  }
  box(g, left, top - .5, wide, 1, "#fff", .62);
  for (const { beat, bpm } of chart.changes.filter(inside)) {
    box(g, left - 34, y(beat) - .75, wide + 34, 1.5, COLORS.amber);
    label(g, left - 6, y(beat) - 14, String(bpm), 11, COLORS.amber, "right", true);
  }
  for (const { beat } of chart.stops.filter(inside)) box(g, left - 8, y(beat) - .75, wide + 8, 1.5, COLORS.green);
  for (const hold of chart.holds.filter((one) => one.end >= from - 1e-7 && one.beat < to - 1e-7)) {
    const lane = lanes[hold.lane], end = y(Math.min(hold.end, to));
    box(g, x[hold.lane] + 2, end, lane.width - 4, y(Math.max(hold.beat, from)) - end, lane.color, .5);
    if (hold.end <= to + 1e-7) box(g, x[hold.lane] + 1, end, lane.width - 2, 2, lane.color);
  }
  for (const note of chart.notes.filter(inside)) box(g, x[note.lane] + 1, y(note.beat) - 5, lanes[note.lane].width - 2, 5, lanes[note.lane].color);
  label(g, left + wide / 2, base + 17, clock(chart.bars[column.first].time), 12, COLORS.dim, "center");
}

// The line that shows where the song is. The columns follow it, unless a finger has just moved them.
function moveLine(jump) {
  const { sheet } = chill, frame = $("chill-sheet");
  if (!sheet || frame.hidden) return;
  const beat = chart.beatAt(chill.time), at = Math.max(0, after(sheet.columns, beat, (column) => column.from) - 1);
  const x = at * sheet.wide + SHEET.left - 6, y = sheet.base - Math.min(beat - sheet.columns[at].from, sheet.columns[at].beats) * sheet.beat;
  frame.lastChild.style.transform = `translate(${x}px, ${y}px)`;
  if ((at === sheet.at && !jump) || performance.now() - chill.touched < CHILL_HIDE) return;
  sheet.at = at;
  const left = at * sheet.wide - frame.clientWidth * .4;
  if (jump && x > frame.scrollLeft && x + sheet.wide < frame.scrollLeft + frame.clientWidth) return;
  frame.scrollTo({ left, behavior: jump || !set.effects ? "auto" : "smooth" });
}

$("chill-sheet").addEventListener("click", ({ target, offsetY }) => { // hear the song from the touched place
  if (target.dataset.column === undefined) return;
  const { sheet } = chill, column = sheet.columns[target.dataset.column];
  const beat = column.from + Math.max(0, Math.min(column.beats - .01, (sheet.base - offsetY) / sheet.beat));
  chillSeek(chart.secondsAt(beat));
  if (!chill.playing && !chill.loading) chillGo();
});
for (const name of ["pointerdown", "wheel"]) $("chill-sheet").addEventListener(name, () => { chill.touched = performance.now(); }, { passive: true });
$("chill-sheet").addEventListener("scroll", () => { if (performance.now() - chill.touched < 1500) chill.touched = performance.now(); });

/* The bar with the wave: the more notes in a stretch of time, the taller */

function waveOf(chart, end, count) {
  const part = end / count, amounts = Array.from({ length: count }, (_, i) => after(chart.times, (i + 1) * part) - (i ? after(chart.times, i * part) : 0));
  const most = Math.max(...amounts, 1);
  return amounts.map((amount) => amount / most);
}

function drawWave() {
  const node = $("chill-wave"), wide = node.clientWidth, tall = node.clientHeight;
  if (!wide || !chart) return;
  const time = chill.drag ?? chill.time, bars = Math.max(1, Math.floor(wide / 5));
  const place = Math.round(time / chill.end * wide), second = Math.floor(time);
  if (!chill.wave || chill.wave.wide !== wide) chill.wave = { wide, heights: waveOf(chart, chill.end, bars), g: painter(node, wide, tall, Math.min(devicePixelRatio || 1, 2)) };
  const { wave } = chill;
  if (wave.place === place && wave.second === second) return;
  Object.assign(wave, { place, second });
  wave.g.clearRect(0, 0, wide, tall);
  wave.heights.forEach((height, i) => {
    const x = (i + .5) * wide / bars, high = Math.max(2, height * (tall - 8));
    box(wave.g, x - 1.5, (tall - high) / 2, 3, high, "#fff", x <= place ? 1 : .3);
  });
  box(wave.g, place - 1, 0, 2, tall, "#fff");
  $("chill-time").textContent = clock(time);
  $("chill-length").textContent = clock(chill.end);
  node.setAttribute("aria-valuemax", String(Math.round(chill.end)));
  node.setAttribute("aria-valuenow", String(second));
  node.setAttribute("aria-valuetext", `${clock(time)} of ${clock(chill.end)}`);
}

{
  const wave = $("chill-wave");
  const drag = (event) => {
    const { left, width } = wave.getBoundingClientRect();
    chill.drag = Math.max(0, Math.min(1, (event.clientX - left) / width)) * chill.end;
    drawWave();
    wake();
  };
  wave.addEventListener("pointerdown", (event) => {
    if (!chill.one) return;
    wave.setPointerCapture(event.pointerId);
    drag(event);
  });
  wave.addEventListener("pointermove", (event) => chill.drag !== null && drag(event));
  for (const name of ["pointerup", "pointercancel"]) wave.addEventListener(name, () => {
    const to = chill.drag;
    chill.drag = null;
    chill.touched = 0;
    if (to !== null) chillSeek(to);
  });
  wave.addEventListener("keydown", (event) => {
    const way = { ArrowLeft: -5, ArrowRight: 5 }[event.key];
    if (way) chillSeek(chill.time + way);
  });
  new ResizeObserver(drawWave).observe(wave);
  new ResizeObserver(() => { // the columns have the height that is left
    if (!chill.on || chill.view !== "chart") return;
    chill.sheet = null;
    drawSheet();
  }).observe($("chill-sheet"));
}

/* Buttons. While a song plays they go away after a moment, and come back at a touch. */

function showControls(on) {
  $("chill").classList.toggle("shown", on);
}

function wake() {
  showControls(true);
  clearTimeout(chill.hide);
  chill.hide = setTimeout(() => {
    if (chill.on && chill.playing && chill.view !== "chart" && $("chill-list").hidden && chill.drag === null) showControls(false);
  }, CHILL_HIDE);
}

function showChill() {
  const { one } = chill, play = $("chill-play");
  for (const button of $("chill-bar").querySelectorAll("button")) button.disabled = !one;
  $("chill-this").disabled = !one;
  $("chill-open").disabled = $("chill-shuffle").disabled = $("chill-repeat").disabled = false;
  play.replaceChildren(chill.loading ? element("span", "", chill.loading) : icon(chill.playing ? "pause" : "play"));
  play.setAttribute("aria-label", chill.playing ? "Pause" : "Play");
  for (const [name, on, label] of [["shuffle", chill.shuffle, "Shuffle"], ["repeat", chill.repeat, "Repeat this song"]]) {
    $(`chill-${name}`).setAttribute("aria-pressed", String(on));
    $(`chill-${name}`).setAttribute("aria-label", label);
  }
  $("chill-heart").setAttribute("aria-pressed", String(!!one && favorites.has(one.of.id)));
  $("chill-title").replaceChildren(original("span", "", one ? titleOf(one.of) : "No songs with music yet"));
  $("chill-artist").replaceChildren(original("span", "", one ? artistOf(one.of, one.each) : "Add songs from the home screen."));
  $("chill-level").textContent = one ? `${SHORT[one.difficulty] || "INS"} ${one.each.level ?? "?"}${one.each.keys === 5 ? " · 5K" : ""}` : "–";
  $("chill-level").className = one?.tone || "";
  $("chill-level").disabled = !one || chartsOf(one.of).length < 2;
  drawWave();
  if (!$("chill-list").hidden) showChillList();
}

function openChillList(open) {
  $("chill-list").hidden = !open;
  $("chill").classList.toggle("listing", open);
  $("chill-open").setAttribute("aria-expanded", String(open));
  if (open) {
    showChillList();
    $("chill-songs").querySelector("[aria-current]")?.scrollIntoView({ block: "center" });
  }
  wake();
}

function showChillList() {
  for (const button of $("chill-which").children) button.setAttribute("aria-pressed", String((button.value === "favorites") === chill.favorites));
  const list = $("chill-songs"), place = list.scrollTop;
  list.replaceChildren(...chill.songs.map((of) => {
    const item = element("li"), button = element("button"), title = original("b", "", titleOf(of));
    if (favorites.has(of.id)) title.append(icon("heart"));
    button.type = "button";
    if (of === chill.one?.of) button.setAttribute("aria-current", "true");
    button.append(title, original("small", "", artistOf(of, chartFor(of)?.each)));
    button.addEventListener("click", () => {
      if (of === chill.one?.of) return chill.playing ? chillPause() : chill.loading || chillGo();
      playInChill(chartFor(of));
    });
    item.append(button);
    return item;
  }));
  if (!chill.songs.length) list.append(element("li", "none", chill.favorites ? "No favorites yet. The heart adds a song." : "No songs with music yet."));
  list.scrollTop = place;
}

for (const button of $("chill-views").children) button.addEventListener("click", () => {
  setChillView(button.value);
  keepChill();
});
for (const button of $("chill-which").children) button.addEventListener("click", () => {
  chill.favorites = button.value === "favorites";
  chill.next = null;
  keepChill();
  fillQueue();
  $("chill-songs").scrollTop = 0;
  showChillList();
});
$("home-chill").addEventListener("click", () => openChill());
$("more-chill").addEventListener("click", () => openChill(row));
$("chill-back").addEventListener("click", () => backFromChill());
$("chill-open").addEventListener("click", () => openChillList($("chill-list").hidden));
$("chill-play").addEventListener("click", () => {
  if (chill.loading) return;
  if (chill.playing) chillPause(); else chillGo();
});
$("chill-next").addEventListener("click", () => playInChill(chartFor(songAfter() || chill.one.of)));
$("chill-previous").addEventListener("click", () => {
  if (chill.time > 5 && !chill.loading) chillSeek(0); else playInChill(chartFor(songAfter(-1) || chill.one.of));
});
$("chill-shuffle").addEventListener("click", () => {
  chill.shuffle = !chill.shuffle;
  chill.next = null;
  fillQueue();
  keepChill();
  showChill();
});
$("chill-repeat").addEventListener("click", () => {
  chill.repeat = !chill.repeat;
  keepChill();
  showChill();
});
$("chill-heart").addEventListener("click", () => {
  setFavorite(chill.one.of);
  if (chill.favorites) fillQueue();
  showChill();
});
$("chill-level").addEventListener("click", () => { // another chart of the song; the music goes on
  const all = chartsOf(chill.one.of), one = all[(all.indexOf(chill.one) + 1) % all.length];
  openRow(one);
  if (!chart) return;
  chill.one = one;
  chill.difficulty = one.difficulty;
  keepChill();
  chillChart();
  showChill();
});
$("chill-this").addEventListener("click", () => {
  const { one } = chill;
  closeChill();
  picked = one.of;
  show("menu");
  openRow(one, true);
  begin(true);
});
$("chill").addEventListener("click", (event) => {
  if (event.target.closest("button, #chill-sheet, #chill-list, #chill-bar")) return wake();
  if (!$("chill-list").hidden && chill.playing) return openChillList(false);
  if ($("chill").classList.contains("shown") && chill.playing) showControls(false); else wake();
});
