"use strict";

/* Which songs take the most space on this device. A touch opens a song, to delete it or only its video. */

let taking = []; // [{id, of, theirs, total, sound, video, picture}], the heaviest first; `of` is missing when nothing of it is shown; `theirs`: the files are the player's own
let opening = ""; // the ID of the open song
let spaceTurn = 0;

const inMB = (bytes) => (!bytes ? "0 MB" : bytes < 1e5 ? "< 0.1 MB" : bytes < 1e9 ? `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB` : `${(bytes / 1e9).toFixed(2)} GB`);
const kindOf = (path) => (MOVIE.test(path) ? "video" : SOUND_ENDINGS.some((ending) => path.endsWith(ending)) ? "sound"
  : /\.(png|jpe?g|bmp|gif)$/.test(path) ? "picture" : "chart");

function sizesOf({ index }) {
  const sizes = { total: 0, sound: 0, video: 0, picture: 0, chart: 0 };
  for (const [path, , size] of index) {
    sizes.total += size;
    sizes[kindOf(path)] += size;
  }
  return sizes;
}

// Only the index of each pack is read, not its files.
async function readSpace() {
  const songs = new Map(rows.map((one) => [one.of.id, one.of])), found = [];
  await inStores("readonly", (_, packs) => {
    const request = packs.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      found.push({ id: cursor.value.id, of: songs.get(cursor.value.id), theirs: !!cursor.value.folder && !cursor.value.own, ...sizesOf(cursor.value) });
      cursor.continue();
    };
  });
  return found.sort((a, b) => b.total - a.total);
}

async function openSpace() {
  const turn = ++spaceTurn;
  [taking, opening] = [[], ""];
  $("space-total").textContent = "Reading…";
  $("space-list").replaceChildren();
  show("space");
  await showSpace(turn);
}

async function showSpace(turn = spaceTurn) {
  try {
    const found = await readSpace();
    if (turn !== spaceTurn) return;
    taking = found;
    drawSpace();
  } catch (error) {
    console.error(error);
    if (turn === spaceTurn) $("space-total").textContent = "The songs could not be read.";
  }
}

function drawSpace() {
  const sum = (kind) => taking.reduce((all, one) => all + one[kind], 0), most = taking[0]?.total || 1;
  const parts = (read) => [["Sounds", "sound"], ["Video", "video"], ["Pictures", "picture"]].map(([name, kind]) => [name, read(kind)])
    .filter(([, bytes]) => bytes).map(([name, bytes]) => `${name} ${inMB(bytes)}`).join(" · ");
  $("space-total").replaceChildren(element("b", "", inMB(sum("total"))),
    `${taking.length} ${taking.length === 1 ? "song" : "songs"}${taking.length ? ` · ${parts(sum)}` : ""}`);
  $("space-list").replaceChildren(...taking.map((one) => {
    const item = element("li"), button = element("button"), names = element("span", "names"), bar = element("i");
    const title = one.of ? titleOf(one.of) : "A song that is not shown";
    names.append(original("b", "", title), element("small", "", parts((kind) => one[kind])), bar);
    bar.style.width = `${Math.max(.5, 100 * one.total / most)}%`;
    button.type = "button";
    button.append(names, element("output", "", inMB(one.total)));
    button.setAttribute("aria-expanded", String(opening === one.id));
    button.addEventListener("click", () => {
      opening = opening === one.id ? "" : one.id;
      drawSpace();
    });
    item.append(button);
    if (opening === one.id) {
      const acts = element("div", "pair"), news = element("p");
      news.setAttribute("role", "status");
      if (one.video && one.of && !one.theirs) acts.append(sureButton(`Delete video, ${inMB(one.video)}`, () => changeSpace(one, news, dropVideo)));
      acts.append(sureButton(one.theirs ? "Take off the list" : `Delete song, ${inMB(one.total)}`, () => changeSpace(one, news, dropSong)));
      item.append(acts, news);
    }
    return item;
  }));
}

// It takes a second tap, so that a slip deletes nothing.
function sureButton(label, act, what = () => null) { // `what` it is for: another one needs two taps again
  let first = null, back = 0;
  const node = element("button", "", label);
  node.type = "button";
  node.calm = () => {
    clearTimeout(back);
    node.classList.remove("sure");
    node.textContent = label;
  };
  node.addEventListener("click", () => {
    if (node.classList.contains("sure") && first === what()) {
      node.calm();
      return act();
    }
    first = what();
    node.classList.add("sure");
    node.textContent = "Tap again to delete";
    clearTimeout(back);
    back = setTimeout(node.calm, 3000);
  });
  return node;
}

// After files were deleted: the songs from the storage, with the same one open when it is still there.
async function readAgain() {
  const last = row;
  musicOf = buffer = sounds = null;
  await readSongs();
  openFirst(rows.find((each) => last?.of.id === each.of.id && sameChart(last.each, each.each)) || rows.find((each) => each.difficulty === tab && inKeys(each)));
}

async function changeSpace(one, news, act) {
  for (const button of $("space-list").querySelectorAll("button")) button.disabled = true;
  news.textContent = "Deleting…";
  let problem = "";
  try {
    await act(one.id, one.of);
    await readAgain();
  } catch (error) {
    console.error(error);
    problem = "That could not be deleted.";
  }
  await showSpace();
  if (problem) $("space-list").querySelector("[role=status]")?.replaceChildren(problem);
}

async function dropSong(id) {
  if (row?.of.id === id) stopListening();
  await deleteSong(id);
  forgetSong(id);
}

// The frame that stands for the video in the list, the waiting screen and the result stays.
async function dropVideo(id, of) {
  if (wantsStill(of)) await stillFor(of);
  const pack = await packOf(id), index = [], blobs = [];
  const saved = await inStores("readonly", (songs) => songs.get(id)); // not `of`: that has more in it than was saved
  if (pack.folder) {
    await saveSong({ ...saved, film: NO_VIDEO }, { ...pack, index: pack.index.filter(([path]) => !MOVIE.test(path)) });
    return dropFiles(id, pack, pack.index.map(([path]) => path).filter((path) => MOVIE.test(path)));
  }
  let start = 0;
  for (const [path, blob] of filesOf(pack)) {
    if (MOVIE.test(path)) continue;
    index.push([path, start, blob.size]);
    blobs.push(blob);
    start += blob.size;
  }
  await saveSong({ ...saved, film: NO_VIDEO }, { id, blob: new Blob(blobs), index });
}

$("space-back").addEventListener("click", goBack);
