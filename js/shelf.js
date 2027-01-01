"use strict";

// What the player adds to the list of songs: favorites, filters, and the place of a banner that is cut from a picture.
function kept(name, usual) {
  try { return JSON.parse(localStorage.getItem(name)) || usual; } catch { return usual; }
}
function keepAs(name, value) {
  try { localStorage.setItem(name, JSON.stringify(value)); } catch { /* not kept */ }
}

/* Favorites */

const FAVORITES = "bms-play-favorites", CUTS = "bms-play-banners";
const favorites = new Set([kept(FAVORITES, [])].flat()); // song IDs

function setFavorite(of, on = !favorites.has(of.id)) {
  if (on) favorites.add(of.id); else favorites.delete(of.id);
  keepAs(FAVORITES, [...favorites]);
}

// Forget what belongs to a song that is deleted.
function forgetSong(id) {
  favorites.delete(id);
  forgetInCollections(id);
  keepAs(FAVORITES, [...favorites]);
  delete cuts[id];
  keepAs(CUTS, cuts);
  delete places[id];
  keepAs(PLACES, places);
  delete frameTimes[id];
  keepAs(FRAMES, frameTimes);
  delete previewTimes[id];
  keepAs(PREVIEWS, previewTimes);
  forgetStill(id);
  forgetPreview(id);
}

/* Filters */

const FILTERS = {
  show: [["all", "All"], ["favorites", "Favorites"], ["new", "Not played"], ["failed", "Not cleared"]],
  get grade() { // of the score that is chosen in the settings
    return [["any", "Any"], ...(byEx() ? [] : ["SSS", "SS", "S"]).concat("AAA", "AA", "A").map((one) => [one, one]), ["low", "B or less"]];
  },
};
const filter = { show: "all", grade: "any" };
const filtering = () => {
  if (!FILTERS.grade.some(([one]) => one === filter.grade)) filter.grade = "any"; // the other score was chosen
  return filter.show !== "all" || filter.grade !== "any";
};
const filterText = () => Object.entries(filter).filter(([, value]) => value !== "all" && value !== "any")
  .map(([kind, value]) => FILTERS[kind].find(([id]) => id === value)[1]).join(", ") || "All";

function fitsFilter({ of, each }) {
  if (!filtering()) return true;
  const record = recordOf(of, each), grade = record && gradeIn(record);
  const shown = { all: true, favorites: favorites.has(of.id), new: !record, failed: !!record && !record.clear }[filter.show];
  return shown && (filter.grade === "any" || (!!grade && (grade === filter.grade || (filter.grade === "low" && !/^[SA]/.test(grade)))));
}

function showFilter() {
  for (const [kind, choices] of Object.entries(FILTERS)) {
    $(`filter-${kind}`).replaceChildren(...choices.map(([value, name]) => {
      const button = element("button", "", name);
      button.type = "button";
      button.setAttribute("aria-pressed", String(filter[kind] === value));
      button.addEventListener("click", () => {
        filter[kind] = value;
        showFilter();
      });
      return button;
    }));
  }
}

function clearFilter() {
  Object.assign(filter, { show: "all", grade: "any" });
  showFilter();
}

$("more-filter").addEventListener("click", () => {
  showFilter();
  show("filter");
});
$("filter-done").addEventListener("click", () => show("menu"));
$("filter-clear").addEventListener("click", clearFilter);
$("unfilter").addEventListener("click", () => {
  clearFilter();
  showList();
});
$("more-favorite").addEventListener("click", () => {
  setFavorite(row.of);
  setMore(false);
  showList();
});

/* A banner for a song without one: a strip over the full width of its large picture */

const STRIP = 3.75; // width by height, as 300 x 80
const cuts = kept(CUTS, {}); // song ID: how far down the strip is, from 0 to 1; half without one
const cutOf = (of) => (cuts[of.id] >= 0 && cuts[of.id] <= 1 ? cuts[of.id] : .5);
const canCut = (of) => !of.pictures?.banner && !!(of.pictures?.back || of.pictures?.stage || wantsStill(of));

// One at a time, so that a list that is moving stays smooth.
let cutting = Promise.resolve();
const cutStrip = (of) => cutting = cutting.catch(() => {}).then(() => cutNow(of));
async function cutNow(of) {
  const pack = await packOf(of.id), files = filesOf(pack);
  const [stage, back] = await Promise.all([of.pictures?.stage, of.pictures?.back].map((path) => (
    files.has(path) ? blobOf(files.get(path)).then(createImageBitmap).catch(() => null) : null)));
  const sizeOf = (one) => (one ? one.width * one.height : 0), first = stageFirst(sizeOf(stage), sizeOf(back)); // as in largePictureOf()
  let image = first ? stage : back;
  (first ? back : stage)?.close();
  if (!image) {
    const still = await stillFor(of);
    if (still === undefined) return undefined; // a song is played: again when the list is shown
    if (still) image = await createImageBitmap(still);
  }
  if (!image) return null;
  const { width: w, height: h } = image, wide = Math.min(w, h * STRIP), tall = wide / STRIP, canvas = element("canvas");
  [canvas.width, canvas.height] = [600, 160];
  canvas.getContext("2d").drawImage(image, (w - wide) * cutOf(of), (h - tall) * cutOf(of), wide, tall, 0, 0, 600, 160);
  image.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, pack.folder ? "image/png" : "image/jpeg", .85));
  if (blob && pack.folder && await putInto(pack.folder, BANNER, blob)) {
    recut.delete(of.id);
    if (!restripped[of.id] && twoArts(of)) {
      restripped[of.id] = 1;
      localStorage.setItem(RESTRIPPED, JSON.stringify(restripped));
    }
  }
  return blob && URL.createObjectURL(blob);
}

// In the Android app the strip is also a PNG file in the folder of the song, and is cut only once.
const recut = new Set(); // songs whose file is no longer right
// Until 0.89 a strip could be of #BACKBMP although there is a #STAGEFILE: those are cut again, once.
const RESTRIPPED = "bms-play-restripped";
const restripped = kept(RESTRIPPED, {}); // song ID: 1
const twoArts = (of) => !!(of.pictures?.back && of.pictures.stage);
async function savedStrip(of) {
  if (recut.has(of.id) || !canCut(of) || (twoArts(of) && !restripped[of.id])) return null;
  const { folder } = await packOf(of.id);
  const blob = folder && await readPlaces([{ size: 0, place: `${folder}/${BANNER}` }]).catch(() => null);
  if (!blob?.size) return null;
  await createImageBitmap(blob).then((image) => image.close()); // or it is damaged, and cut again
  return URL.createObjectURL(blob);
}

async function hasPicture(of) {
  const art = await largePictureOf(of);
  if (art) URL.revokeObjectURL(art.url);
  return !!art;
}

/* The part of the large picture that song select shows in its frame, when some of it is cut off */

const PLACES = "bms-play-places";
const places = kept(PLACES, {}); // song ID: from 0, the left or the top, to 1; half without one
const partShown = (of) => (places[of.id] >= 0 && places[of.id] <= 1 ? places[of.id] : .5);
const isCutOff = () => pictureShape > 0 && Math.abs(pictureShape / FRAME - 1) > .01; // of the chosen song

/* The screen for both: a frame on the picture, which the player moves */

let adjusting = null; // {of, url, at, shape, own}: `shape` is width by height of the frame; `own`: the URL belongs to this screen
async function openAdjust() {
  const { of } = row, still = !await hasPicture(of) && await stillFor(of);
  const art = still ? { url: URL.createObjectURL(still) } : await largePictureOf(of);
  if (!art) return void ($("info-news").textContent = "This song has no picture to cut.");
  return adjust({ of, url: art.url, at: cutOf(of), shape: STRIP, own: true }, "Adjust banner", "Drag the frame to the part that you want to see in the list.");
}

const openPlace = () => isCutOff() && adjust({ of: row.of, url: pictureUrl, at: partShown(row.of), shape: FRAME }, "Adjust picture", "Drag the frame to the part that you want to see above the title.");

async function adjust(what, name, text) {
  adjusting = what;
  $("adjust-picture").src = what.url;
  $("adjust").setAttribute("aria-label", name);
  $("adjust-text").textContent = text;
  show("adjust");
  const picture = $("adjust-picture");
  await picture.decode().catch(() => {});
  const { naturalWidth: w, naturalHeight: h } = picture;
  if (!adjusting) return;
  const wide = Math.floor(Math.min(innerWidth - 48, (innerHeight - 136) * w / h, 768 * w / h, w * 2));
  Object.assign(picture.style, { width: `${wide}px`, height: `${Math.round(wide * h / w)}px` });
  placeFrame();
}

function placeFrame() {
  if (!adjusting) return;
  const { clientWidth: w, clientHeight: h } = $("adjust-picture"), { shape, at } = adjusting;
  const wide = Math.min(w, h * shape), tall = Math.min(h, w / shape);
  Object.assign($("adjust-frame").style, { width: `${wide}px`, height: `${tall}px`, transform: `translate(${(w - wide) * at}px, ${(h - tall) * at}px)` });
  $("adjust-frame").setAttribute("aria-orientation", w - wide > h - tall ? "horizontal" : "vertical");
  $("adjust-frame").setAttribute("aria-valuenow", String(Math.round(adjusting.at * 100)));
}

function closeAdjust(keep) {
  const { of, url, at, shape, own } = adjusting;
  adjusting = null;
  $("adjust-picture").removeAttribute("src");
  if (own) URL.revokeObjectURL(url);
  if (keep && shape === FRAME) {
    if (Math.abs(at - .5) < .005) delete places[of.id]; else places[of.id] = Math.round(at * 1000) / 1000;
    keepAs(PLACES, places);
    placePicture(of);
  } else if (keep) {
    if (Math.abs(at - .5) < .005) delete cuts[of.id]; else cuts[of.id] = Math.round(at * 1000) / 1000;
    keepAs(CUTS, cuts);
    recut.add(of.id);
    forgetBanner(of.id);
  }
  openInfo();
}

{
  let last = null;
  const area = $("adjust-area"), picture = $("adjust-picture"), frame = $("adjust-frame");
  const move = (x, y) => { // it has room in one direction only
    const across = picture.clientWidth - frame.offsetWidth, down = picture.clientHeight - frame.offsetHeight, room = Math.max(across, down);
    if (room > 0) adjusting.at = Math.max(0, Math.min(1, adjusting.at + (across > down ? x : y) / room));
    placeFrame();
  };
  area.addEventListener("pointerdown", (event) => {
    const { clientX: x, clientY: y } = event, { left, right, top, bottom } = frame.getBoundingClientRect();
    last = [x, y];
    area.setPointerCapture(event.pointerId);
    if (x < left || x > right || y < top || y > bottom) move(x - (left + right) / 2, y - (top + bottom) / 2); // it comes to the finger
  });
  area.addEventListener("pointermove", ({ clientX: x, clientY: y }) => {
    if (!last) return;
    move(x - last[0], y - last[1]);
    last = [x, y];
  });
  for (const name of ["pointerup", "pointercancel"]) area.addEventListener(name, () => { last = null; });
  $("adjust-frame").addEventListener("keydown", (event) => {
    const way = { ArrowUp: -5, ArrowLeft: -5, ArrowDown: 5, ArrowRight: 5 }[event.key];
    if (way) move(way, way);
  });
  new ResizeObserver(placeFrame).observe($("adjust-picture"));
}
$("info-adjust").addEventListener("click", openAdjust);
$("info-place").addEventListener("click", openPlace);
$("adjust-done").addEventListener("click", () => closeAdjust(true));
$("adjust-reset").addEventListener("click", () => {
  adjusting.at = .5;
  placeFrame();
});

/* The frame of its video that a song shows behind the waiting screen and the result, when the player wants another */

const FRAMES = "bms-play-frames";
const frameTimes = kept(FRAMES, {}); // song ID: seconds into the song
let framing = null; // {of, frames, at, busy}: the song, its pictures, the time shown, and whether one is being read

async function openFrame() {
  const { of, each } = row, length = Math.max(chart.last, 1);
  const frames = new Frames(...await eventsOf(of, each));
  if (screen !== "info" || row?.of !== of) return;
  if (!frames.events.length) return void ($("info-news").textContent = "This chart has no video.");
  framing = { of, frames, at: null, busy: false };
  Object.assign($("frame-time"), { max: length, value: frameTimes[of.id] ?? length / 2 });
  $("frame-picture").width = 0;
  show("frame");
  showFrame();
}

// Only the last place is read when the finger is faster than the video.
async function showFrame() {
  const mine = framing, at = Number($("frame-time").value);
  $("frame-text").textContent = clock(at);
  $("frame-time").setAttribute("aria-valuetext", clock(at));
  if (mine.busy) return;
  mine.busy = true;
  while (framing === mine && mine.at !== Number($("frame-time").value)) {
    mine.at = Number($("frame-time").value);
    const one = await mine.frames.at(mine.at).catch(() => null);
    if (framing === mine) {
      if (one) drawStill(one, $("frame-picture"));
      $("frame-picture").hidden = !one;
      $("frame-use").disabled = !one;
    }
    one?.image.close?.();
  }
  mine.busy = false;
  if (framing !== mine) mine.frames.close();
}

// `at`: the time to keep, or null for the usual picture.
async function closeFrame(at) {
  const { of, frames, busy } = framing;
  framing = null;
  if (!busy) frames.close();
  if (at !== undefined) {
    if (at === null) {
      delete frameTimes[of.id];
      forgetStill(of.id);
    } else {
      frameTimes[of.id] = Math.round(at * 100) / 100;
      const blob = new Promise((resolve) => $("frame-picture").toBlob(resolve, "image/jpeg", .85));
      stills.set(of.id, blob); // at once, for the list
      blob.then((it) => stills.get(of.id) === blob && keepStill(of.id, frameTimes[of.id], it));
    }
    keepAs(FRAMES, frameTimes);
    recut.add(of.id);
    forgetBanner(of.id);
    artOf = null;
  }
  showChosen();
  openInfo();
}

$("info-frame").addEventListener("click", openFrame);
$("frame-time").addEventListener("input", showFrame);
$("frame-cancel").addEventListener("click", () => closeFrame());
$("frame-usual").addEventListener("click", () => closeFrame(null));
$("frame-use").addEventListener("click", () => closeFrame(framing.at));

// The favorites, banners and frames in a backup, for what has none here. Returns how many there were.
function restoreChoices({ favorites: hearts, banners: strips, frames, previews, places: parts }) {
  const isId = (id) => typeof id === "string" && /^[0-9a-f]{16}$/.test(id);
  let added = 0;
  for (const id of Array.isArray(hearts) ? hearts : []) {
    if (!isId(id) || favorites.has(id)) continue;
    favorites.add(id);
    added += 1;
  }
  for (const [from, to, most] of [[strips, cuts, 1], [parts, places, 1], [frames, frameTimes, 36000], [previews, previewTimes, 36000]]) {
    for (const [id, value] of Object.entries(from && typeof from === "object" ? from : {})) {
      if (!isId(id) || to[id] !== undefined || typeof value !== "number" || !(value >= 0 && value <= most)) continue;
      to[id] = value;
      added += 1;
      if (to === frameTimes) forgetStill(id);
    }
  }
  keepAs(FAVORITES, [...favorites]);
  keepAs(CUTS, cuts);
  keepAs(PLACES, places);
  keepAs(FRAMES, frameTimes);
  keepAs(PREVIEWS, previewTimes);
  if (row) placePicture(row.of);
  return added;
}
