"use strict";

// Songs added by the player: read from ZIP files or a folder, kept in this browser or app, never sent anywhere.
// Each song is one record in "songs" (facts and notes) and one in "packs" (an index of its original charts, sounds and
// pictures, and the files joined in one Blob; in the Android app they are plain files in a folder instead, see below).
const MAX_PREVIEW = 12e6, MAX_CHART = 20e6, MAX_FILE = 300e6, MAX_MINUTES = 20;
class ImportError extends Error {} // the message is shown to the player
class UnusualZip extends ImportError {} // one that only the app's own program can read

/* Storage */

let opened = null;
function database() {
  return opened ||= new Promise((resolve, reject) => {
    const request = indexedDB.open("bms-songs", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("songs", { keyPath: "id" });
      request.result.createObjectStore("packs", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function inStores(mode, act) {
  const work = (await database()).transaction(["songs", "packs"], mode);
  const request = act(work.objectStore("songs"), work.objectStore("packs"));
  return new Promise((resolve, reject) => {
    work.oncomplete = () => resolve(request?.result);
    work.onerror = work.onabort = () => reject(work.error);
  });
}
const importedSongs = () => inStores("readonly", (songs) => songs.getAll());
const packOf = (id) => inStores("readonly", (_, packs) => packs.get(id));
async function deleteSong(id) {
  const pack = await packOf(id);
  await inStores("readwrite", (songs, packs) => { songs.delete(id); packs.delete(id); });
  dropFiles(id, pack, null);
}
const saveSong = (song, pack) => inStores("readwrite", (songs, packs) => { songs.put(song); packs.put(pack); });

// {lower-case path: Blob or SongFile} of a saved song. Both have `size` and arrayBuffer(); see blobOf() for the rest.
const filesOf = ({ blob, index, folder }) => new Map(index.map(([path, start, size, name]) =>
  [path, folder ? new SongFile(`${folder}/${name}`, size) : blob.slice(start, start + size)]));

/* Songs as plain files. The Android app keeps them in Documents/Nanoki (Songs.java), where they stay when it is uninstalled. A pack
   then has `folder` in place of `blob`, and the fourth value in its index is the path in that folder. `own`: the game made the folder,
   and may delete what it put there. Else it is the player's, found by a scan and read where it is. */

const canKeep = () => !!window.AndroidApp?.canKeep?.();
const MARK = "nanoki-song.json", BANNER = "nanoki-banner.png"; // what the game adds to the folder of a song

class SongFile {
  constructor(place, size) {
    Object.assign(this, { place, size, group: null });
  }
  async blob() {
    if (!this.group) return readPlaces([this]);
    const start = this.at;
    return (await this.group()).slice(start, start + this.size);
  }
  async arrayBuffer() {
    return (await this.blob()).arrayBuffer();
  }
}
const blobOf = async (file) => (file instanceof SongFile ? file.blob() : file);

async function readPlaces(files) {
  const number = AndroidApp.songBatch(files.map(({ size, place }) => `${size}\t${place}`).join("\n"));
  const response = await fetch(`songs/${number}`, { cache: "no-store" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.blob();
}

// Files that are read soon and in this order come in groups, because a request for each of a thousand sounds would be slow.
function readTogether(files) {
  const MOST = 64, BYTES = 8e6, groups = [];
  let size = Infinity;
  for (const file of files) {
    if (!(file instanceof SongFile)) return;
    if (size + file.size > BYTES || groups[groups.length - 1].length >= MOST) {
      groups.push([]);
      size = 0;
    }
    file.at = size;
    size += file.size;
    groups[groups.length - 1].push(file);
  }
  const loads = [];
  const load = (i) => (groups[i] ? loads[i] ||= readPlaces(groups[i]) : null);
  groups.forEach((group, i) => {
    if (group.length === 1) return; // it comes by itself, and tells when it is missing
    let left = group.length;
    const read = () => {
      const blob = load(i);
      if (groups[i + 1]?.length > 1) load(i + 1).catch(() => {}); // it is told when that one is read
      if (!--left) loads[i] = null; // the memory is free again
      return blob;
    };
    for (const file of group) file.group = read;
  });
}

// Delete `paths` of a song (all: null) from its folder, when the game put them there.
function dropFiles(id, pack, paths) {
  if (!pack?.folder || !pack.own) return;
  const names = pack.index.filter(([path]) => !paths || paths.includes(path)).map(([, , , name]) => name);
  AndroidApp.songDrop(pack.folder, id, [...names, ...paths ? [] : [BANNER]].join("\n"), !paths);
}

let copyingSong = null;
function copiedSong(done) { // called by the Android app: how much is copied, 0 to 100, or -1 when it failed
  copyingSong?.(done);
}

// Copy files, [{size, source, name}], into the folder of a song. Whether all of them are there.
async function copyInto(folder, files, show) {
  if (!files.length) return true;
  const whole = await new Promise((resolve) => {
    copyingSong = (done) => (done >= 0 && done < 100 ? show(done / 100) : resolve(done === 100));
    AndroidApp.songCopy(folder, files.map(({ size, source, name }) => `${size}\t${source}\t${name}`).join("\n"));
  });
  copyingSong = null;
  return whole;
}

async function putInto(folder, name, blob) {
  const text = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(",") + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  return AndroidApp.songPut(`${folder}/${name}`, text);
}

/* ZIP files */

async function inflate(blob, size) {
  const reader = blob.stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader(), parts = [];
  for (let total = 0; ;) {
    const { done, value } = await reader.read();
    if (done) return new Blob(parts);
    total += value.length;
    if (total > size) { // more than the archive says: damaged, or made to fill the memory
      reader.cancel().catch(() => {});
      throw new ImportError("a file in the ZIP is damaged");
    }
    parts.push(value);
  }
}

// Only the list of files is read here; each file is read when it is needed.
async function readZip(blob) {
  const view = async (start, end) => new DataView(await blob.slice(start, end).arrayBuffer());
  const magic = toBinary(new Uint8Array(await blob.slice(0, 6).arrayBuffer()));
  if (magic.startsWith("Rar!") || magic.startsWith("7z\xbc\xaf")) throw new UnusualZip("RAR and 7z cannot be read. Extract it first, then choose the folder");
  const start = Math.max(0, blob.size - 65557), tail = await view(start, blob.size);
  let at = tail.byteLength - 22;
  while (at >= 0 && tail.getUint32(at, true) !== 0x06054b50) at -= 1;
  if (at < 0) throw new ImportError("not a ZIP file, or not completely downloaded");
  const count = tail.getUint16(at + 10, true), size = tail.getUint32(at + 12, true), offset = tail.getUint32(at + 16, true);
  if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff) throw new UnusualZip("too large to read. Extract it first, then choose the folder");
  const listAt = start + at - size, shift = listAt - offset; // some files have other data before the ZIP
  if (listAt < 0) throw new ImportError("the ZIP is damaged");
  const list = await view(listAt, listAt + size), files = [];
  for (let i = 0, p = 0; i < count; i += 1) {
    if (p + 46 > size || list.getUint32(p, true) !== 0x02014b50) throw new ImportError("the ZIP is damaged");
    const flags = list.getUint16(p + 8, true), method = list.getUint16(p + 10, true);
    const packed = list.getUint32(p + 20, true), full = list.getUint32(p + 24, true), local = list.getUint32(p + 42, true) + shift;
    const name = new Uint8Array(list.buffer, p + 46, Math.min(list.getUint16(p + 28, true), size - p - 46));
    p += 46 + list.getUint16(p + 28, true) + list.getUint16(p + 30, true) + list.getUint16(p + 32, true);
    const path = ((flags & 0x800 ? decodeAs(name, "utf-8") : decodeText(name)) ?? toBinary(name)).replace(/\\/g, "/");
    if (path.endsWith("/")) continue;
    if (method !== 0 && method !== 8 && canUnpack()) throw new UnusualZip("the ZIP uses an unusual compression");
    files.push({
      path, size: full, read: async () => {
        if (flags & 1) throw new ImportError("the ZIP needs a password");
        if (method !== 0 && method !== 8) throw new ImportError("the ZIP uses an unusual compression. Extract it first, then choose the folder");
        const head = await view(local, local + 30);
        const from = local + 30 + head.getUint16(26, true) + head.getUint16(28, true), data = blob.slice(from, from + packed);
        return method ? inflate(data, full) : data;
      },
    });
  }
  return files;
}

/* 7z and RAR files, and ZIP files that are packed in other ways. The Android app has a program that takes them apart into its own
   folder; `unpackClear` deletes what is there. */

const canUnpack = () => !!window.AndroidApp?.canUnpack?.();
const isArchive = (path) => /\.zip$/i.test(path) || (canUnpack() && /\.(7z|rar)$/i.test(path));

let unpacking = null;
function unpacked(done, problem) { // called by the Android app: how much is done, 0 to 100, or -1 and why it failed
  unpacking?.(done, problem);
}

// The files in an archive; null when it was stopped.
async function unpack(file, { film, problems, stopped, show }) {
  if (!file.place && !await putInParts(await file.read(), (text) => AndroidApp.unpackPut(text), stopped)) {
    if (stopped()) return null;
    throw new ImportError("there is not enough free space");
  }
  let look = 0;
  const problem = await new Promise((resolve) => {
    look = setInterval(() => stopped() && resolve(""), 200);
    unpacking = (done, why) => {
      if (done >= 0 && done < 100) return show(done);
      resolve(why);
    };
    AndroidApp.unpack(file.place || "put", film);
  }).finally(() => clearInterval(look));
  unpacking = null;
  if (stopped()) return null;
  if (problem) throw new ImportError(problem);
  const { id, files, problem: part } = await (await fetch("unpacked/list", { cache: "no-store" })).json();
  if (part) problems.push(`${file.path.split("/").pop()}: ${part}`);
  return files.map(({ path, size }, i) => ofApp(path, size, `unpacked/${id}/${i}`));
}

async function openArchive(file, how) {
  if (!(canKeep() && canUnpack() && file.place) && /\.zip$/i.test(file.path)) {
    try {
      return await readZip(await file.read());
    } catch (error) {
      if (!(error instanceof UnusualZip) || !canUnpack()) throw error;
    }
  }
  return unpack(file, how);
}

// All files, with those inside archives, which may hold more of them. `how`: {film: whether videos are wanted,
// problems, stopped(), show(name, percent)}.
async function openArchives(files, how, depth = 0) {
  const out = [];
  for (const file of files) {
    if (/(^|\/)(__MACOSX\/|\._)/.test(file.path)) continue;
    const packed = isArchive(file.path), name = file.path.split("/").pop();
    if (!packed && depth === 0 && /\.(rar|7z|lzh|lha)$/i.test(name)) {
      how.problems.push(`${name}: only ${canUnpack() ? "ZIP, 7z and RAR" : "ZIP"} can be read. Extract it first, then choose the folder`);
    }
    if (!packed || depth > 2) {
      out.push(file);
      continue;
    }
    try {
      const inside = await openArchive(file, { ...how, show: (done) => how.show(name, done) });
      if (!inside) return out; // stopped
      const folder = file.path.replace(/\.[^./]*$/, "");
      out.push(...await openArchives(inside.map((one) => ({ ...one, path: `${folder}/${one.path}` })), how, depth + 1));
    } catch (error) {
      how.problems.push(`${name}: ${reason(error)}`);
    }
  }
  return out;
}

function reason(error) {
  if (error instanceof ImportError) return error.message;
  console.error(error);
  return error?.name === "QuotaExceededError" ? "there is not enough free space" : "it could not be read";
}

/* Songs */

// A folder with charts is a song, together with everything below it.
function songFolders(files) {
  const folderOf = (path) => path.slice(0, path.lastIndexOf("/") + 1);
  const folders = [...new Set(files.filter((file) => CHART_FILE.test(file.path)).map((file) => folderOf(file.path)))].sort();
  const tops = folders.filter((folder) => !folders.some((other) => other !== folder && folder.startsWith(other)));
  const songs = new Map(tops.map((folder) => [folder, []]));
  for (const file of files) {
    for (let folder = folderOf(file.path); ; folder = folderOf(folder.slice(0, -1))) {
      if (songs.has(folder)) songs.get(folder).push({ ...file, path: file.path.slice(folder.length) });
      if (songs.has(folder) || !folder) break;
    }
  }
  return songs;
}

// What is read in one go: each archive by itself, so that only one is in memory, and everything else together. An
// archive inside the folder of an extracted song belongs to that song.
function importParts(files) {
  const folders = [...songFolders(files.filter((file) => !isArchive(file.path))).keys()];
  const alone = (file) => isArchive(file.path) && !folders.some((folder) => file.path.startsWith(folder));
  const rest = files.filter((file) => !alone(file));
  return [...rest.length ? [rest] : [], ...files.filter(alone).map((file) => [file])];
}

// Until 0.92 a scan gave songs with such charts another ID, and their results were not found. Each is looked at once. Gives
// {old ID: new ID}.
async function mendIds() {
  const found = [], moved = {};
  await inStores("readonly", (_, packs) => {
    const request = packs.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const { id, folder, own, looked } = cursor.value;
      if (folder && !own && !looked) found.push({ id, folder });
      cursor.continue();
    };
  });
  for (const { id, folder } of found) {
    let mark = null;
    const place = `${folder}/${MARK}`;
    try {
      if (AndroidApp.songThere(place)) mark = JSON.parse(await (await readPlaces([{ size: 1000, place }])).text());
    } catch (error) {
      console.warn(error); // not one of the game
    }
    const right = mark?.complete === true && isSongId(mark.id) ? mark.id : null;
    await inStores("readwrite", (songs, packs) => {
      const song = songs.get(id), pack = packs.get(id), there = songs.getKey(right || id);
      there.onsuccess = () => {
        if (!song.result || !pack.result) return;
        if (!right) return packs.put({ ...pack.result, looked: true });
        if (right !== id) {
          songs.delete(id);
          packs.delete(id);
          moved[id] = right;
          if (there.result) return; // it was imported from its archive as well
        }
        songs.put({ ...song.result, id: right });
        packs.put({ ...pack.result, id: right, own: true });
      };
    });
  }
  return moved;
}

// What was imported from the folder that is scanned, so that a scan reads only what is new.
const NO_VIDEO = 2; // `film` of a song whose video the player deleted; 1: with videos, 0: without
const SCANNED = "bms-play-scanned";
const scanKey = (path, files) => `${path}|${files.length}|${files.reduce((sum, file) => sum + file.size, 0)}`;

// The folders that the game made, which a scan need not look into.
async function madeFolders() {
  const found = [];
  await inStores("readonly", (_, packs) => {
    const request = packs.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (cursor.value.own) found.push(cursor.value.folder);
      cursor.continue();
    };
  });
  return found;
}

// The archives whose songs are all in folders that the game made from them, before it was installed anew.
const archiveKey = (file) => `${file.path.split("/").pop()}|${file.size}`;
async function madeFrom(files) {
  const songs = new Map(); // archive: how many of its songs are still missing
  for (const file of files) {
    if (!file.path.endsWith(`/${MARK}`)) continue;
    const mark = await markIn([{ ...file, path: MARK }]);
    if (mark?.complete === true && mark.archive) songs.set(mark.archive, (songs.get(mark.archive) ?? mark.songs) - 1);
  }
  return new Set([...songs].filter(([, left]) => left <= 0).map(([archive]) => archive));
}

// The folder that all these files are in, when a scan found them as plain files, and what the game wrote there. That tells the
// ID of the song too: charts that the game cannot read, such as bmson, are not copied, and without them the ID would be another.
async function foundIn(files) {
  if (!canKeep() || !files[0]?.at) return null;
  const folder = files[0].at.slice(0, -files[0].path.length - 1);
  if (!files.every((file) => file.at === `${folder}/${file.path}`)) return null;
  const mark = await markIn(files), own = isSongId(mark?.id);
  return { folder, own, id: own ? mark.id : null, complete: own ? mark.complete === true : undefined };
}
async function markIn(files) {
  try {
    return JSON.parse(await (await files.find((file) => file.path === MARK).read()).text());
  } catch {
    return null; // it is the player's own folder
  }
}

const hex = (buffer) => [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
const sha256 = async (bytes) => hex(await crypto.subtle.digest("SHA-256", bytes));

// Whether this device can show a video; null when it does not tell in time.
function canShow(blob) {
  const url = URL.createObjectURL(blob), video = document.createElement("video");
  return new Promise((resolve) => {
    video.muted = true;
    video.preload = "auto";
    video.onloadeddata = () => resolve(video.videoWidth > 0);
    video.onerror = () => resolve(false);
    setTimeout(resolve, 8000, null);
    video.src = url;
  }).finally(() => {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  });
}

/* Old videos. The Android app has a program that turns them into WebM. */

const canConvert = () => !!window.AndroidApp?.canConvert?.();
let converting = null;
function converted(done) { // called by the Android app: how much is done, 0 to 100, or -1 when it failed
  converting?.(done);
}

// Give a file to the app in parts, as Base64; an empty text begins a new file. false when it did not fit or `stopped()`.
async function putInParts(blob, put, stopped) {
  const PART = 3 * 2 ** 20; // divisible by 3, so that the parts of the text join
  put("");
  for (let at = 0; at < blob.size; at += PART) {
    if (stopped()) return false;
    const text = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(",") + 1));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob.slice(at, at + PART));
    });
    if (!put(text)) return false;
  }
  return true;
}

// Hand the new video to `save`, before the app deletes it. Whether it was saved; not when `stopped()`.
async function convertVideo(blob, percent, stopped, save) {
  let look = 0;
  try {
    if (!await putInParts(blob, (text) => AndroidApp.convertPut(text), stopped)) return false;
    const whole = await new Promise((resolve) => {
      look = setInterval(() => stopped() && resolve(false), 200);
      converting = (done) => {
        if (done >= 0 && done < 100) return percent(done);
        resolve(done === 100);
      };
      AndroidApp.convertRun();
    });
    if (!whole || stopped()) return false;
    const response = await fetch("converted", { cache: "no-store" });
    if (!response.ok) return false;
    return !!await save(new Blob([await response.arrayBuffer()])); // a copy, because the app deletes the file
  } finally {
    clearInterval(look);
    converting = null;
    AndroidApp.convertStop();
  }
}

const oldVideo = (path) => `the video ${path.split("/").pop()} cannot be shown on Android, only MP4 and WebM can`;

// The part of the song that its maker chose for listening: named by #PREVIEW, or a file whose name begins with "preview".
function previewIn(read, byPath) {
  for (const { bytes } of read) {
    const line = splitLines(bytes).lines.find((one) => /^#PREVIEW\s+\S/i.test(one));
    const path = line && findFile(line.replace(/^\S+\s+/, "").trim(), byPath, SOUND_ENDINGS);
    if (path && byPath.get(path).size < MAX_PREVIEW) return path;
  }
  return [...byPath].find(([path, file]) => /^preview[^/]*\.(ogg|mp3|wav|flac)$/.test(path) && file.size < MAX_PREVIEW)?.[0];
}

// Read one song and save it. `film`: with its videos and pictures behind the notes. `had(id)`: the song as it is in the
// list, or nothing; it is saved again only when these files have more to show, and keeps what they lack.
// Returns {id, title, song when it was saved, problems}. `from`: {archive, songs}, which archive it came out of and how many
// songs that has, to know it again after the app was installed anew.
async function importSong(files, { had, progress, stopped, film, from }) {
  const byPath = new Map(files.map((file) => [file.path.toLowerCase(), file]));
  const read = [], charts = [], problems = [], wanted = new Set();
  const pictures = {}; // banner: a wide strip; stage: shown while loading; back: a background
  let heard = 0;
  const missing = new Set(), shown = new Set(), old = new Set(); // for the film; old: videos that Android cannot show
  for (const file of files.filter((one) => CHART_FILE.test(one.path)).sort((a, b) => (a.path < b.path ? -1 : 1))) {
    if (file.size > MAX_CHART) throw new ImportError("a chart file is too large");
    const bytes = new Uint8Array(await (await file.read()).arrayBuffer());
    read.push({ file, bytes, hash: await sha256(bytes) });
  }
  const hashes = new Set(read.map((one) => one.hash));
  const here = await foundIn(files), id = here?.id || (await sha256(new TextEncoder().encode([...hashes].sort().join("\n")))).slice(0, 16);
  let before = had(id), pack = before && await packOf(id);
  if (pack?.folder && !AndroidApp.songThere(`${pack.folder}/${pack.index.find(([path]) => CHART_FILE.test(path))[3]}`)) before = pack = null; // deleted outside the game
  if (here?.complete === false) return { id, title: here.folder.split("/").pop(), problems: ["was not copied completely. Import its archive again"] };
  const inPlace = here && (!pack || pack.folder === here.folder) ? here : null;
  const saved = new Map(pack ? filesOf(pack) : []), names = new Map(pack?.folder ? pack.index.map(([path, , , name]) => [path, name]) : []);
  for (const [path, one] of saved) {
    if (!byPath.has(path)) byPath.set(path, { path: names.get(path) || path, size: one.size, place: one.place && `at/${one.place}`, read: () => blobOf(one) });
  }
  film ||= before?.film === 1 || !!inPlace; // undefined in a song from before 0.50; where they are, videos take no more space
  const showable = new Map([...byPath].filter(([path]) => FILM_ENDINGS.some((ending) => path.endsWith(ending))));
  for (const { file, bytes } of read) {
    const { picture: named = {}, ...chart } = readChart(bytes, file.path);
    charts.push(chart);
    if (!chart.notes) continue;
    wanted.add(file.path.toLowerCase());
    for (const [kind, name] of Object.entries(named)) {
      const path = name && !pictures[kind] && findFile(name, byPath, PICTURE_ENDINGS);
      if (path && /\.(png|jpe?g|bmp|gif)$/.test(path)) pictures[kind] = path;
    }
    // Each time that a chart with #RANDOM is played, other files can be needed.
    const branches = isRandom(bytes) ? filesInBranches(bytes) : null;
    if (branches) chart.random = true;
    for (const name of branches?.WAV || []) {
      const path = findFile(name, byPath, SOUND_ENDINGS);
      if (path) wanted.add(path);
    }
    for (const name of branches?.PICTURE || []) {
      const path = findFile(name, byPath, PICTURE_ENDINGS);
      if (path && /\.(png|jpe?g|bmp|gif)$/.test(path)) wanted.add(path);
    }
    for (const [, name] of soundsOf(bytes)) {
      const path = findFile(name, byPath, SOUND_ENDINGS);
      if (path) wanted.add(path); else missing.add(name);
      if (path) chart.audio = true;
    }
    heard += chart.audio ? 1 : 0;
    for (const name of film ? new Set([...filmOf(bytes).map(([, one]) => one), ...branches?.BMP || []]) : []) {
      const path = name && findFile(name, showable, FILM_ENDINGS), other = name && !MOVIE.test(path || "") && findFile(name, byPath, OLD_ENDINGS);
      const last = other && OLD_ENDINGS.some((ending) => other.endsWith(ending));
      if (last && (!path || (canConvert() && path !== other.replace(/\.[^./]*$/, ".webm")))) old.add(other); // else it is converted already
      else if (path) shown.add(path);
    }
  }
  const preview = previewIn(read, byPath);
  if (preview) wanted.add(preview);
  const song = { version: 1, id, ...songFacts(charts), events: [], charts, pictures, film: film ? 1 : 0, ...preview && { preview } };
  const title = titleOf(song), playable = charts.filter((chart) => chart.notes && (chart.keys === 7 || chart.keys === 5));
  if (!playable.length) {
    const why = charts.map((chart) => chart.problem).find(Boolean);
    return { id, title, problems: [charts.some((chart) => chart.notes) ? "no charts for 5 or 7 keys" : why || "no charts"] };
  }
  const more = (path) => saved.get(path)?.size !== byPath.get(path).size;
  const newBranches = charts.some((chart) => chart.random) && !before?.charts.some((chart) => chart.random); // saved before 0.71
  if (before && before.pictures && !newBranches && (before.film || !film) && !(old.size && canConvert())
    && ![...shown, ...Object.values(pictures), ...preview ? [preview] : []].some(more)) {
    return { id, title, problems: ["is in the list already", ...[...old].map(oldVideo)] };
  }
  if (missing.size) problems.push(missing.size === 1 ? "1 sound is missing" : `${missing.size} sounds are missing`);
  if (!heard) problems.push("has no music");
  for (const path of Object.values(pictures)) wanted.add(path);
  if (!canConvert()) problems.push(...[...old].map(oldVideo));
  const turned = canConvert() ? [...old] : [], reading = turned.length ? .2 : 1; // the part of the bar for reading files
  for (const path of shown) {
    const large = byPath.get(path).size > MAX_FILE;
    if (large) problems.push(`the video ${path.split("/").pop()} is too large`);
    else wanted.add(path);
  }

  const paths = [...wanted], blobs = [], index = [], own = canKeep() && !inPlace && paths.every((path) => byPath.get(path).place);
  if (own || inPlace) {
    // Plain files: copied by the app into the folder of the song, or left where they are.
    for (const path of paths) {
      const file = byPath.get(path);
      if (file.size > MAX_FILE) throw new ImportError("a sound file is too large");
      if (!MOVIE.test(path) || saved.has(path) || here?.complete) continue;
      if (await canShow(await file.read()) === false) {
        problems.push(`the video ${path.split("/").pop()} cannot be shown on this device`);
        wanted.delete(path);
      }
    }
    const folder = inPlace ? inPlace.folder : pack?.own ? pack.folder : AndroidApp.songPlace(title, id);
    if (folder) {
      const mine = inPlace ? inPlace.own : true, copies = [];
      for (const path of wanted) {
        const { path: name, size, place } = byPath.get(path);
        index.push([path, 0, size, name]);
        if (!inPlace && place !== `at/${folder}/${name}`) copies.push({ size, source: place, name });
      }
      let whole = !stopped() && await copyInto(folder, copies, (part) => progress(title, part * reading));
      if (whole) {
        await convertAll(async (path, film) => {
          const name = byPath.get(path).path.replace(/\.[^./]*$/, ".webm");
          if (!await copyInto(folder, [{ size: film.size, source: "converted", name }], () => {})) return false;
          index.push([name.toLowerCase(), 0, film.size, name]);
          return true;
        });
      }
      if (stopped() || !whole) {
        if (!pack && !inPlace) dropFiles(id, { folder, own: true, index }, null);
        if (stopped()) return null;
        throw new ImportError("its files could not be written. There may not be enough free space");
      }
      if (mine && !inPlace) await putInto(folder, MARK, new Blob([JSON.stringify({ id, complete: true, title, ...from })]));
      await saveSong(song, { id, folder, own: mine, index });
      if (canCut(song) && (pictures.back || pictures.stage)) await cutStrip(song).then((url) => url && URL.revokeObjectURL(url), () => {});
      return await finished();
    }
    index.length = 0; // no folder can be made: in the storage of the page, as in a browser
  }

  // The files, joined. A few are read at a time.
  const list = [...wanted];
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < list.length) {
      const i = next++, file = byPath.get(list[i]);
      if (file.size > MAX_FILE) throw new ImportError("a sound file is too large");
      if (stopped()) return;
      blobs[i] = await file.read();
      if (MOVIE.test(list[i]) && await canShow(blobs[i]) === false) {
        problems.push(`the video ${list[i].split("/").pop()} cannot be shown on this device`);
        blobs[i] = null;
      }
      progress(title, ++done / list.length * reading);
    }
  }));
  await convertAll(async (path, film) => blobs[list.push(path.replace(/\.[^./]*$/, ".webm")) - 1] = film);
  if (stopped()) return null;
  blobs.reduce((start, blob, i) => {
    if (!blob) return start;
    index.push([list[i], start, blob.size]);
    return start + blob.size;
  }, 0);
  await saveSong(song, { id, blob: new Blob(blobs.filter(Boolean)), index });
  return await finished();

  async function convertAll(save) {
    for (const [i, path] of turned.entries()) {
      if (stopped()) return;
      const file = byPath.get(path), name = path.split("/").pop(), each = (1 - reading) / turned.length;
      const show = (part) => progress(`${title}, converting its video, ${part}%`, reading + each * (i + part / 100));
      show(0);
      const done = file.size <= MAX_FILE && await convertVideo(await file.read(), show, stopped, (film) => save(path, film));
      if (!done && !stopped()) problems.push(`the video ${name} ${file.size > MAX_FILE ? "is too large" : "could not be converted"}`);
    }
  }
  async function finished() {
    await Promise.all([forgetStill(id), forgetPreview(id)]); // there may be a video now
    return { id, title, song, problems };
  }
}

const chartFile = async (song, chart) => chart.bytes || new Uint8Array( // `bytes`: as rolled for this play
  await filesOf(await packOf(song.id)).get(chart.file.toLowerCase()).arrayBuffer());

/* The sounds of a chart, decoded each time it is loaded */

const MOST_KEY_SOUND = 400e6; // bytes in memory; sounds beyond that are heard with the music

// Mix the music of a chart. The notes in the lanes in `live` are left out, and come back in
// `keys[lane][note]` to be heard when the key is pressed. Everything is meant to be played at `gain`.
async function loadSounds(context, song, chart, live, progress, stopped) {
  const pack = await packOf(song.id), files = filesOf(pack), rate = context.sampleRate, limit = MAX_MINUTES * 60 * rate;
  const bytes = await chartFile(song, chart);
  const notes = live.map(() => []), keys = live.map(() => []);
  for (const { lane, time } of decode(chart).notes) notes[lane].push(time);
  const times = new Map(); // for each file: when it is heard, and which note it belongs to
  let latest = 0;
  for (const [seconds, name, lane] of soundsOf(bytes, chart.keys)) {
    const path = findFile(name, files, SOUND_ENDINGS), start = Math.round(seconds * rate);
    if (!path || start >= limit) continue;
    let note = null;
    if (live[lane]) {
      const at = after(notes[lane], seconds + .001) - 1;
      if (at >= 0 && Math.abs(notes[lane][at] - seconds) < .001) note = { lane, at };
    }
    if (!times.has(path)) times.set(path, new Map());
    const heard = times.get(path);
    if (note) heard.set(start, [...heard.get(start) || [], note]);
    else if (!heard.has(start)) heard.set(start, null);
    latest = Math.max(latest, start);
  }
  // `music` is what plays by itself; `pressed` only serves to measure how loud the whole is.
  const mix = () => [0, 1].map(() => new Float32Array(latest + 10 * rate));
  let music = mix(), pressed = live.some(Boolean) ? mix() : null, end = 0, memory = 0, done = 0;
  const longer = (sides, length) => sides.map((old) => {
    const side = new Float32Array(length);
    side.set(old);
    return side;
  });
  const fade = 240;
  const add = (sound, heard) => {
    const starts = [...heard.keys()].sort((a, b) => a - b);
    const length = Math.min(limit, starts[starts.length - 1] + sound.length);
    if (length > music[0].length) {
      music = longer(music, length);
      pressed &&= longer(pressed, length);
    }
    end = Math.max(end, length);
    let own = null;
    if ([...heard.values()].some(Boolean)) {
      own = trimmed(context, sound);
      memory += own.length * own.numberOfChannels * 4;
      if (memory > MOST_KEY_SOUND) {
        memory -= own.length * own.numberOfChannels * 4;
        own = null;
      }
    }
    for (const start of starts) for (const { lane, at } of (own && heard.get(start)) || []) keys[lane][at] = own;
    for (const i of [0, 1]) {
      const data = sound.getChannelData(Math.min(i, sound.numberOfChannels - 1));
      starts.forEach((start, n) => {
        const side = (own && heard.get(start) ? pressed : music)[i];
        // Playing a sound again cuts off its previous one, with a short fade.
        const size = Math.min(data.length, (starts[n + 1] ?? side.length) - start), cut = size < data.length && size > fade;
        const loud = cut ? size - fade : size;
        for (let k = 0; k < loud; k += 1) side[start + k] += data[k];
        for (let k = loud; k < size; k += 1) side[start + k] += data[k] * (size - k) / fade;
      });
    }
  };
  const waiting = [...times].sort(([a], [b]) => files.get(b).size - files.get(a).size), total = waiting.length;
  readTogether(waiting.map(([path]) => files.get(path)).reverse());
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (waiting.length && !stopped()) {
      const [path, heard] = waiting.pop(); // small ones first, so that long ones go to the music when memory is short
      try {
        add(await context.decodeAudioData(await files.get(path).arrayBuffer()), heard);
      } catch (error) {
        console.warn(path, error); // a sound that cannot be read is left out
      }
      progress(++done / total);
    }
  }));
  if (stopped() || !end) return null;
  music = music.map((side) => side.subarray(0, end));
  let gain = evenGain(music, pressed, rate);
  if (!pressed) {
    limitPeaks(music, gain);
    gain = 1;
  }
  const buffer = context.createBuffer(2, end, rate);
  music.forEach((side, i) => buffer.copyToChannel(side, i));
  return { music: buffer, keys, gain, live: !!pressed };
}

// Where the part of `length` seconds begins in which most sounds start; `all`: their times in order.
function busyPart(all, length) {
  let from = all[0], most = 0;
  all.forEach((start, i) => {
    const count = after(all, start + length) - i;
    if (count > most && (start + length <= all[all.length - 1] || !most)) [most, from] = [count, start];
  });
  return from;
}

// A part of the music of a chart, all notes included, mixed without reading the rest: `length` seconds from where the
// most sounds start, or from `from`. null when nothing can be heard or it was stopped.
async function loadPreview(context, song, chart, length, progress, stopped, from = null) {
  const pack = await packOf(song.id);
  if (!pack) return null; // it was deleted meanwhile
  const files = filesOf(pack), rate = context.sampleRate;
  const bytes = await chartFile(song, chart), heard = new Map(), all = [];
  for (const [seconds, name] of soundsOf(bytes, chart.keys)) {
    const path = findFile(name, files, SOUND_ENDINGS);
    if (!path || seconds >= MAX_MINUTES * 60) continue;
    if (!heard.has(path)) heard.set(path, new Set());
    heard.get(path).add(seconds);
    all.push(seconds);
  }
  if (!all.length || stopped()) return null;
  all.sort((a, b) => a - b);
  from ??= busyPart(all, length);
  // A sound from before counts when it may still ring: a second of sound is hardly ever less than 4 kB.
  const waiting = [...heard].map(([path, set]) => [path, [...set].sort((a, b) => a - b)]).filter(([path, starts]) =>
    starts.some((start, i) => start < from + length && Math.min(start + files.get(path).size / 4000, starts[i + 1] ?? Infinity) > from));
  const sides = [0, 1].map(() => new Float32Array(Math.round(length * rate))), total = waiting.length;
  readTogether(waiting.map(([path]) => files.get(path)).reverse());
  let done = 0, any = false;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (waiting.length && !stopped()) {
      const [path, starts] = waiting.pop();
      try {
        const sound = await context.decodeAudioData(await files.get(path).arrayBuffer());
        sides.forEach((side, i) => {
          const data = sound.getChannelData(Math.min(i, sound.numberOfChannels - 1));
          starts.forEach((start, n) => { // playing a sound again cuts off its previous one
            const at = Math.round((start - from) * rate), next = Math.round(((starts[n + 1] ?? Infinity) - from) * rate);
            const stop = Math.min(data.length, next - at, side.length - at), fade = stop === next - at && stop < data.length ? 240 : 0;
            for (let k = Math.max(0, -at); k < stop; k += 1) side[at + k] += data[k] * (fade ? Math.min(1, (stop - k) / fade) : 1);
          });
        });
        any = true;
      } catch (error) {
        console.warn(path, error); // a sound that cannot be read is left out
      }
      progress(++done / total);
    }
  }));
  if (stopped() || !any) return null;
  await new Promise((done) => setTimeout(done)); // the list must stay smooth
  limitPeaks(sides, evenGain(sides, null, rate));
  const buffer = context.createBuffer(2, sides[0].length, rate);
  sides.forEach((side, i) => buffer.copyToChannel(side, i));
  return buffer;
}

// A sound without its silent end, and with one channel when both are the same.
function trimmed(context, sound) {
  const sides = Array.from({ length: Math.min(sound.numberOfChannels, 2) }, (_, i) => sound.getChannelData(i));
  let length = sound.length;
  while (length > 1 && sides.every((side) => Math.abs(side[length - 1]) < 3e-4)) length -= 1;
  const mono = sides.length === 1 || sides[0].every((value, k) => value === sides[1][k]);
  const out = context.createBuffer(mono ? 1 : 2, length, sound.sampleRate);
  for (let i = 0; i < out.numberOfChannels; i += 1) out.copyToChannel(sides[i].subarray(0, length), i);
  return out;
}

// How much to raise or lower a mix, in one or two parts, for a usual loudness of about -14 dB.
function evenGain(music, pressed, rate) {
  const step = Math.round(rate / 10), powers = [], [left, right] = music, [more, most] = pressed || [];
  for (let i = 0; i + step <= left.length; i += step) {
    let sum = 0;
    for (let k = i; k < i + step; k += 1) {
      const l = left[k] + (more ? more[k] : 0), r = right[k] + (most ? most[k] : 0);
      sum += l * l + r * r;
    }
    powers.push(sum / step);
  }
  const mean = (list) => list.reduce((sum, one) => sum + one, 0) / Math.max(list.length, 1);
  const heard = powers.filter((power) => power > 1e-7), loud = mean(heard.filter((power) => power > mean(heard) / 10));
  return loud ? Math.min(4, Math.sqrt(10 ** (-1.4) / loud)) : 1;
}

// Apply the gain and hold back the peaks, so that nothing is distorted.
function limitPeaks([left, right], gain) {
  const size = 128, top = .89, blocks = Math.ceil(left.length / size), need = new Float32Array(blocks + 1).fill(1);
  for (let b = 0; b < blocks; b += 1) {
    let peak = 0;
    for (let k = b * size, stop = Math.min(k + size, left.length); k < stop; k += 1) peak = Math.max(peak, Math.abs(left[k]), Math.abs(right[k]));
    if (peak * gain > top) need[b] = top / (peak * gain);
  }
  // Points between blocks: down a little before a peak, slowly up after it.
  const hold = need.map((one, b) => Math.min(one, need[Math.max(b - 1, 0)]));
  for (let b = 1; b <= blocks; b += 1) hold[b] = Math.min(hold[b], hold[b - 1] + (1 - hold[b - 1]) * .04 + 1e-4);
  for (let b = blocks - 1; b >= 0; b -= 1) hold[b] = Math.min(hold[b], hold[b + 1] + .2);
  for (let b = 0; b < blocks; b += 1) {
    const from = hold[b], change = (hold[b + 1] - from) / size;
    for (let k = 0, i = b * size; k < size && i < left.length; k += 1, i += 1) {
      const now = gain * (from + change * k);
      left[i] *= now;
      right[i] *= now;
    }
  }
}

/* Choosing files. The Android app has its own way, because its web view cannot choose folders. */

let answer = null;
function filesPicked(count) { // called by the Android app; count is -1 when it failed
  answer?.(count);
  answer = null;
}

// A file that the app keeps for the page.
const ofApp = (path, size, place, at) => ({ // `at`: see Songs.java
  path, size, place, at, read: async () => {
    const response = await fetch(place, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.blob();
  },
});

// `folder`: true for any folder, "scan" for the one that the app remembers, "other" to choose that one anew, "given" for
// what another app opened with this one.
async function chooseFiles(folder, accept = ".zip") {
  if (window.AndroidApp) {
    const count = await new Promise((resolve) => {
      answer = resolve;
      if (folder === "given") AndroidApp.takeGiven(); else if (typeof folder === "string") AndroidApp.scan(folder === "other"); else AndroidApp.pick(folder);
    });
    if (count < 0) throw new ImportError("Those files could not be opened.");
    if (!count) return [];
    const list = await (await fetch("picked/list", { cache: "no-store" })).json();
    return list.map(({ path, size, at }, i) => ofApp(path, size, `picked/${i}`, at));
  }
  const input = Object.assign(document.createElement("input"), { type: "file", multiple: true, webkitdirectory: folder });
  if (!folder) input.accept = accept;
  input.hidden = true;
  document.body.append(input); // else the browser may throw it away before the player has chosen
  await new Promise((resolve) => {
    input.addEventListener("change", resolve);
    input.addEventListener("cancel", resolve);
    input.click();
  });
  input.remove();
  return [...input.files].map((file) => ({ path: file.webkitRelativePath || file.name, size: file.size, read: async () => file }));
}

let savedAnswer = null;
function fileSaved(done) { // called by the Android app: 1 when saved, 0 when no place was chosen, -1 when it failed
  savedAnswer?.(done);
  savedAnswer = null;
}

// Give the player a text file to keep. The app asks where; a browser puts it with the downloads.
async function saveFile(name, text) {
  if (window.AndroidApp) {
    return new Promise((resolve) => {
      savedAnswer = resolve;
      AndroidApp.save(name, text);
    });
  }
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return 1;
}
