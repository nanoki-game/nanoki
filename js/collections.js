"use strict";

/* Collections: songs that the player puts together under a name. One is open at a time, and song select shows only its songs.
   A backup keeps them, and songs of one that are not on this device yet. */

const COLLECTIONS = "bms-play-collections", MOST_NAME = 40;
const isSongId = (id) => typeof id === "string" && /^[0-9a-f]{16}$/.test(id);
const soundCollection = (one) => (typeof one?.id === "string" && one.id.length <= 40 && typeof one.name === "string" && Array.isArray(one.songs)
  ? { id: one.id, name: one.name.slice(0, MOST_NAME), songs: new Set(one.songs.filter(isSongId)) } : null);
let collections = [], shownCollection = ""; // the ID of the open one, "favorites", or "" for all songs
{
  const saved = kept(COLLECTIONS, {});
  collections = (Array.isArray(saved.list) ? saved.list : []).map(soundCollection).filter(Boolean);
  shownCollection = saved.open === "favorites" || collections.some((one) => one.id === saved.open) ? saved.open : "";
}
const collectionBackup = () => collections.map(({ id, name, songs }) => ({ id, name, songs: [...songs] }));
const keepCollections = () => keepAs(COLLECTIONS, { list: collectionBackup(), open: shownCollection });

const songsIn = (id) => (id === "favorites" ? favorites : collections.find((one) => one.id === id)?.songs);
const inCollection = (of) => !shownCollection || !!songsIn(shownCollection)?.has(of.id);
const nameOf = (id) => (!id ? "All songs" : id === "favorites" ? "Favorites" : collections.find((one) => one.id === id)?.name || "Unnamed");

// All songs in the list, by title.
const librarySongs = () => [...new Set(rows.map((one) => one.of))].sort((a, b) => collator.compare(titleOf(a), titleOf(b)));
const songCount = (count) => `${count} ${count === 1 ? "song" : "songs"}`;

function setInCollection(one, id, on) {
  if (on) one.songs.add(id); else one.songs.delete(id);
  keepCollections();
}

function forgetInCollections(id) {
  for (const one of collections) one.songs.delete(id);
  keepCollections();
}

// Those of a backup that are not here. Returns how many there were.
function restoreCollections(list) {
  const fresh = (Array.isArray(list) ? list : []).map(soundCollection).filter((one) => one && !collections.some((mine) => mine.id === one.id)).slice(0, 1000);
  collections.push(...fresh);
  if (fresh.length) keepCollections();
  return fresh.length;
}

/* The screen to choose one */

function openCollections() {
  setMore(false);
  show("collections");
  drawCollections();
}

function collectionCard(id, songs) {
  const item = element("li"), button = element("button", "card-of"), picture = element("span", "strip"), names = element("span", "names");
  names.append(original("b", "", nameOf(id)), element("small", "", songs.length ? songCount(songs.length) : "Empty"));
  button.type = "button";
  if (id === shownCollection) button.setAttribute("aria-current", "true");
  button.append(picture, names);
  button.addEventListener("click", () => (songs.length || !id ? chooseCollection(id) : id === "favorites" ? null : editCollection(id)));
  button.disabled = id === "favorites" && !songs.length;
  item.append(button);
  if (id && id !== "favorites") {
    const edit = element("button", "round");
    edit.type = "button";
    edit.setAttribute("aria-label", `Edit ${nameOf(id)}`);
    edit.append(icon("edit"));
    edit.addEventListener("click", () => editCollection(id));
    item.append(edit);
  }
  firstBanner(songs).then((url) => {
    if (url && picture.isConnected) picture.style.backgroundImage = `url("${url}")`;
  });
  return item;
}

// The banner of the first song that has one.
async function firstBanner(songs) {
  for (const of of songs.slice(0, 8)) {
    const url = await stripFor(of);
    if (url) return url;
  }
  return null;
}

function drawCollections() {
  const all = librarySongs(), add = element("li"), button = element("button", "card-of new");
  button.type = "button";
  button.append(icon("plus"), element("span", "", "New collection"));
  button.addEventListener("click", newCollection);
  add.append(button);
  $("collection-list").replaceChildren(collectionCard("", all), ...["favorites", ...collections.map((one) => one.id)]
    .map((id) => collectionCard(id, all.filter((of) => songsIn(id).has(of.id)))), add);
}

function chooseCollection(id) {
  shownCollection = id;
  keepCollections();
  if (screen !== "menu") show("menu");
  $("list").scrollTop = 0;
  if (row && inCollection(row.of)) openRow(row, true);
  else if (!openInside()) showList();
}

// The first chart in the open collection, in this difficulty when it has one. False when the list has none.
function openInside() {
  const inside = rows.filter((one) => inCollection(one.of)), has = (name) => inside.some((one) => one.difficulty === name && inKeys(one));
  if (inside.length && !inside.some(inKeys)) showKeys(12 - keysShown);
  if (!has(tab)) tab = ["hyper", ...DIFFICULTIES].find(has) || tab;
  const first = visibleRows()[0];
  if (!first) return false;
  picked = first.of;
  openRow(first, true);
  return true;
}

// Back to song select. The open collection can have lost the chosen song, or all of its songs.
function backToSongs() {
  if (!row || inCollection(row.of)) return show("menu");
  chooseCollection(librarySongs().some(inCollection) ? shownCollection : "");
}

/* The screen to change one: its name, and a mark for each of its songs */

let editing = null, editingFrom = "collections";
function newCollection() {
  let n = 1;
  while (collections.some((one) => one.name === `Collection ${n}`)) n += 1;
  editing = { id: `c${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`, name: `Collection ${n}`, songs: new Set() };
  collections.push(editing);
  keepCollections();
  editingFrom = screen;
  editing.fresh = true; // deleted again when nothing is put in
  showEditing();
}

function editCollection(id) {
  editing = collections.find((one) => one.id === id);
  editingFrom = screen;
  showEditing();
}

function showEditing() {
  $("collection-delete").calm();
  $("collection-name").value = editing.name;
  $("collection-search").value = "";
  show("collection");
  drawSongs();
  $("collection-songs").scrollTop = 0;
}

function countSongs() {
  $("collection-count").textContent = songCount(librarySongs().filter((of) => editing.songs.has(of.id)).length);
}

function drawSongs() {
  const words = plain($("collection-search").value).split(/\s+/).filter(Boolean), texts = new Map(rows.map((one) => [one.of, one.text]));
  const songs = librarySongs().filter((of) => words.every((word) => texts.get(of).includes(word)));
  $("collection-none").hidden = songs.length > 0;
  $("collection-none").textContent = rows.length ? "No songs match." : "Import songs first.";
  $("collection-songs").replaceChildren(...songs.map((of) => {
    const item = element("li"), button = element("button"), names = element("span", "names");
    names.append(original("b", "", titleOf(of)), original("small", "", of.artist || ""));
    button.type = "button";
    button.setAttribute("role", "checkbox");
    button.setAttribute("aria-checked", String(editing.songs.has(of.id)));
    button.append(names, icon("check"));
    button.addEventListener("click", () => {
      const on = !editing.songs.has(of.id);
      setInCollection(editing, of.id, on);
      button.setAttribute("aria-checked", String(on));
      countSongs();
    });
    item.append(button);
    return item;
  }));
  countSongs();
}

function closeEditing() {
  const one = editing;
  $("collection-name").blur();
  editing = null;
  if (one.fresh && !one.songs.size && /^Collection \d+$/.test(one.name)) dropCollection(one);
  delete one.fresh;
  afterEditing();
}

const afterEditing = () => (editingFrom === "putting" ? openPutting() : openCollections());

function dropCollection(one) {
  collections = collections.filter((each) => each !== one);
  if (shownCollection === one.id) shownCollection = "";
  keepCollections();
}

/* The collections of the chosen song, from the menu */

function openPutting() {
  setMore(false);
  show("putting");
  drawPutting();
}

function drawPutting() {
  const { of } = row, choices = collections.map((one) => {
    const button = element("button", "", nameOf(one.id));
    button.type = "button";
    button.setAttribute("aria-pressed", String(one.songs.has(of.id)));
    button.addEventListener("click", () => {
      setInCollection(one, of.id, !one.songs.has(of.id));
      drawPutting();
    });
    return button;
  });
  $("putting-name").textContent = titleOf(of);
  $("putting-list").replaceChildren(...choices);
  $("putting-list").hidden = !choices.length;
}

$("collection-open").addEventListener("click", openCollections);
$("collections-back").addEventListener("click", goBack);
$("collection-back").addEventListener("click", goBack);
$("collection-search").addEventListener("input", drawSongs);
$("collection-name").addEventListener("input", () => {
  editing.name = $("collection-name").value.trim().slice(0, MOST_NAME);
  keepCollections();
});
$("collection-name").addEventListener("keydown", (event) => { if (event.key === "Enter") event.target.blur(); });
$("collection-delete").replaceWith(Object.assign(sureButton("Delete collection", () => {
  const one = editing;
  editing = null;
  dropCollection(one);
  afterEditing();
}, () => editing), { id: "collection-delete" }));
$("more-putting").addEventListener("click", openPutting);
$("putting-new").addEventListener("click", () => {
  const { of } = row;
  newCollection();
  setInCollection(editing, of.id, true);
  drawSongs();
});
$("putting-done").addEventListener("click", goBack);
