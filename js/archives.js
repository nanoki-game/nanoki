"use strict";

/* The archive tools: take the chosen kinds of files out of ZIP, 7z and RAR files, into ZIP files, song folders, or both.
   The Android app does the work (Desk.java) and calls the functions in `archives`. The archives are never changed. */

const canPack = () => canUnpack() && canCopy();
const TAKES = [["takeCharts", "chart"], ["takeSounds", "sound"], ["takePictures", "picture"], ["takeVideos", "video"], ["takeOthers", "other file"]];
const MAKES = ["makeZips", "makeOne", "makeFolders"], NESTED = TAKES.length; // the last count is of archives in the archive

let held = []; // the archives: {id, name, size, counts, sizes, ready, problem}
let packed = null; // what became of each, by its id
let packing = 0; // the id of the archive that is read, or -1 before the first

const countOf = (count, one) => `${count.toLocaleString("en")} ${one}${count === 1 ? "" : "s"}`;
const sentence = (text) => `${text[0].toUpperCase()}${text.slice(1)}`;

function insideOf({ counts, size }) {
  const parts = TAKES.map(([, one], i) => counts[i] && countOf(counts[i], one)).filter(Boolean);
  if (counts[NESTED]) parts.push(`${countOf(counts[NESTED], "archive")} inside, left out`);
  return [size > 0 && inMB(size), parts.join(", ") || "nothing inside"].filter(Boolean).join(" · ");
}

function archiveRow(one) {
  const row = element("li"), names = element("div", "names"), done = packed?.get(one.id), problem = one.problem || done?.problem;
  const text = problem ? `${sentence(problem)}.${done?.taken ? ` ${countOf(done.taken, "file")} saved.` : ""}`
    : done ? `${countOf(done.taken, "file")} saved` : one.ready ? insideOf(one) : "Looking inside…";
  names.append(original("b", "", one.name), element("small", problem ? "bad" : "", text));
  row.append(names);
  if (!packing) {
    const button = element("button", "round");
    button.type = "button";
    button.append(icon("close"));
    button.setAttribute("aria-label", `Take ${one.name} off the list`);
    button.addEventListener("click", () => AndroidApp.deskRemove(one.id));
    row.append(button);
  }
  return row;
}

function tellPacking(text, bad = false) {
  $("archives-news").textContent = text;
  $("archives-news").classList.toggle("bad", bad);
}

function drawArchives() {
  const sum = (key, i) => held.reduce((all, one) => all + (one.ready ? one[key][i] : 0), 0);
  $("archives-list").replaceChildren(...held.map(archiveRow));
  $("archives-empty").hidden = held.length > 0;
  $("archives-clear").hidden = !held.length || !!packing;
  $("archives-add").disabled = !!packing;
  $("archives-take").replaceChildren(...TAKES.map(([id], i) => {
    const button = element("button", "", SETTINGS.find((s) => s.id === id).name), count = sum("counts", i);
    button.type = "button";
    if (count) button.append(element("small", "", count.toLocaleString("en")));
    button.setAttribute("aria-pressed", String(set[id]));
    button.disabled = !!packing;
    button.addEventListener("click", () => choosePacking(id));
    return button;
  }));
  $("archives-make").replaceChildren(...MAKES.filter((id) => id !== "makeOne" || set.makeZips).map((id) => {
    const row = settingRow(SETTINGS.find((s) => s.id === id)), old = row.lastElementChild, node = old.cloneNode(true);
    node.disabled = !!packing;
    node.addEventListener("click", () => choosePacking(id));
    old.replaceWith(node); // the other one would only change the setting
    return row;
  }));
  const chosen = TAKES.map(([id], i) => (set[id] ? i : -1)).filter((i) => i >= 0), all = (key) => chosen.reduce((total, i) => total + sum(key, i), 0);
  const bytes = all("sizes") * (set.makeZips + set.makeFolders);
  $("archives-bar").hidden = !packing;
  $("archives-go").classList.toggle("primary", !packing);
  $("archives-go").textContent = packing ? "Stop" : bytes ? `Start, up to ${inMB(bytes)}` : "Start";
  $("archives-go").disabled = !packing && (!all("counts") || held.some((one) => !one.ready && !one.problem) || !(set.makeZips || set.makeFolders));
}

function choosePacking(id) {
  keep(id, !set[id]);
  packed = null;
  tellPacking(set.makeZips || set.makeFolders ? "" : "Turn on at least one place.");
  drawArchives();
}

function openTools() {
  drawArchives();
  show("archives");
}

function closeTools() { // the work goes on
  openImport();
}

function startPacking() {
  if (packing) {
    $("archives-go").disabled = true;
    return AndroidApp.deskStop();
  }
  packing = -1;
  packed = null;
  tellPacking("Reading…");
  $("archives-bar").value = 0;
  drawArchives();
  const now = new Date(), two = (value) => String(value).padStart(2, "0");
  const name = `Nanoki ${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}`;
  AndroidApp.deskMake(TAKES.map(([id]) => Number(set[id])).join(""), set.makeZips, set.makeOne ? name : "", set.makeFolders);
}

const archives = { // called by the Android app
  showItems(list) {
    if (list.length !== held.length || list.some((one, i) => one.id !== held[i].id)) {
      packed = null;
      if (!packing) tellPacking("");
    }
    held = list;
    drawArchives();
  },
  showProgress(id, done, total) {
    if (!packing) return;
    packing = id;
    $("archives-bar").value = total ? Math.min(1, done / total) : 0;
    tellPacking(`${total ? Math.min(100, Math.floor(done / total * 100)) : 0}%, ${held.find((one) => one.id === id)?.name ?? ""}`);
  },
  showDone({ problem, results, made }) {
    packing = 0;
    packed = problem ? null : new Map(results.map((one) => [one.id, one]));
    const folders = made.filter((one) => one.startsWith("folder ")).length, zips = made.length - folders;
    const saved = [zips && `${countOf(zips, "ZIP file")} in Documents/Nanozi`, folders && `${countOf(folders, "folder")} in ${COPIES}`].filter(Boolean).join(" and ");
    if (problem === "stopped") tellPacking(saved ? `Stopped. Saved before that: ${saved}.` : "Stopped. Nothing was saved.");
    else if (problem) tellPacking(`${sentence(problem)}.${saved ? ` Saved before that: ${saved}.` : ""}`, true);
    else tellPacking(saved ? `Saved ${saved}.${folders ? " Now press Scan in Import songs." : ""}` : "Nothing was saved.", !saved);
    drawArchives();
  },
};

$("archives-back").addEventListener("click", goBack);
$("archives-clear").addEventListener("click", () => AndroidApp.deskRemove(0));
$("archives-add").addEventListener("click", () => AndroidApp.deskPick());
$("archives-go").addEventListener("click", startPacking);
$("import-tools").addEventListener("click", openTools);
