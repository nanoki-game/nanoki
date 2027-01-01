"use strict";

// The videos and pictures behind the notes ("BGA"). They follow the clock of the music; notes never wait for them.
const FILM_AHEAD = 3; // seconds before it is shown that a picture or video is made ready
const FILM_PIXELS = 30e6; // about 120 MB of pictures ready at once
const FILM_TYPES = { mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm" };

// When each video or picture of a chart is shown, and its files.
async function eventsOf(of, each) {
  const files = filesOf(await packOf(of.id)), bytes = await chartFile(of, each);
  const showable = new Map([...files].filter(([path]) => FILM_ENDINGS.some((ending) => path.endsWith(ending))));
  return [filmOf(bytes).map(([time, name, layer]) => ({ time, layer, path: (name && findFile(name, showable, FILM_ENDINGS)) || null })), files, bytes];
}

// The film of a chart, or null when it has none that can be shown. `orPicture`: then its large picture, if it has one.
async function openFilm(of, each, orPicture) {
  const [events, files] = await eventsOf(of, each);
  if (events.some((one) => one.path)) {
    // A video plays from memory, as a file of the app would come in one long request that cannot be moved in.
    for (const path of new Set(events.map((one) => one.path))) if (path && MOVIE.test(path)) files.set(path, await blobOf(files.get(path)));
    return new Film(events, files);
  }
  if (!orPicture) return null;
  const { stage, back } = picturesOf(of, each), sizes = [];
  for (const path of [stage, back]) {
    const image = files.has(path) && await blobOf(files.get(path)).then(createImageBitmap).catch(() => null);
    sizes.push(image ? image.width * image.height : 0);
    if (image) image.close();
  }
  const best = stageFirst(...sizes) ? stage : sizes[1] ? back : null; // as in largePictureOf()
  return best && new Film([{ time: -1e6, layer: 0, path: best }], files);
}

class Film {
  constructor(events, files) {
    Object.assign(this, { events, files, time: null, next: 0, soon: 0, checked: 0, pictures: new Map(), videos: new Map() });
    this.layers = [0, 1, 2].map(() => {
      const node = element("div"), canvas = element("canvas");
      canvas.hidden = true;
      node.append(canvas);
      return { node, canvas, now: null };
    });
    $("film").replaceChildren(...this.layers.map((layer) => layer.node));
  }

  get moves() { return this.events.some(({ path }) => path && MOVIE.test(path)); }

  // Show what belongs at a time of the song. Called for every frame, so it does little when nothing changes.
  at(time, moving = true, pace = 1) {
    const { events } = this;
    if (this.time === null || time < this.time - .02 || time > this.time + 1) { // a jump: what each layer shows there
      this.next = this.soon = after(events, time, (one) => one.time);
      this.layers.forEach((layer, i) => this.show(events.slice(0, this.next).findLast((one) => one.layer === i) || { time, layer: i, path: null }, time));
      this.checked = 0;
    }
    this.time = time;
    while (events[this.next]?.time <= time) this.show(events[this.next++], time);
    while (events[this.soon]?.time <= time + FILM_AHEAD) this.prepare(events[this.soon++]);
    const now = performance.now();
    if (moving && now - this.checked > 250) {
      this.checked = now;
      this.follow(time, pace);
      if (this.inside && (this.looks = (this.looks + 1) % 4) === 0) this.widen();
    }
  }

  // Find the black edges around the whole film, which can make it tiny, and leave them out: the film grows until what is
  // inside them fills the screen. For Chill Mode only: it reads the file a second time.
  async trim(length, stopped) {
    const key = filmFor;
    if (!insides.has(key)) {
      const found = await blackAround(this.events, this.files, length, stopped).catch(() => null);
      if (!found) return;
      insides.set(key, found);
    }
    if (stopped()) return;
    this.inside = insides.get(key);
    this.looks = 0;
    this.fit();
  }

  // Something comes up nearer to the edge than anything seen before: the film shrinks so that it is not cut off.
  widen() {
    if (!this.inside.edges.some((edge) => edge)) return;
    const before = String(this.inside.edges);
    for (const { now, canvas } of this.layers) {
      if (!now?.path) continue;
      const image = MOVIE.test(now.path) ? this.video(now.path, now.layer) : canvas, wide = image.videoWidth || image.width;
      if (image === canvas ? canvas.hidden : image.readyState < 2) continue;
      join(this.inside, image, wide, image.videoHeight || image.height);
    }
    if (String(this.inside.edges) !== before) this.fit();
  }

  fit() {
    let zoom = 1;
    if (this.inside) {
      const { shape, edges: [x, y] } = this.inside, pick = $("film").classList.contains("whole") ? Math.min : Math.max;
      const wide = pick(innerWidth, innerHeight * shape), tall = wide / shape; // as it is without this
      zoom = Math.max(1, Math.min(3, pick(innerWidth / wide / (1 - 2 * x), innerHeight / tall / (1 - 2 * y))));
    }
    for (const { node } of this.layers) node.style.transform = zoom > 1.03 ? `scale(${zoom})` : "";
  }

  prepare({ path, layer }) {
    if (!path) return null;
    return MOVIE.test(path) ? this.video(path, layer) : this.picture(path, layer);
  }

  video(path, layer) {
    const key = `${layer} ${path}`;
    if (!this.videos.has(key)) {
      const blob = this.files.get(path), video = element("video"), type = FILM_TYPES[path.split(".").pop()];
      Object.assign(video, { muted: true, playsInline: true, preload: "auto", src: URL.createObjectURL(blob.slice(0, blob.size, type)) });
      video.style.visibility = "hidden";
      video.sought = 0;
      this.layers[layer].node.append(video);
      this.videos.set(key, video);
    }
    return this.videos.get(key);
  }

  picture(path, layer) {
    const key = `${layer} ${path}`;
    if (!this.pictures.has(key)) {
      const one = { size: 0, image: null };
      one.ready = blobOf(this.files.get(path)).then((blob) => readPicture(blob, layer > 0 && !path.endsWith(".png"))).then((image) => {
        Object.assign(one, { image, size: image.width * image.height });
        this.tidy();
      }).catch((error) => console.warn(path, error)); // it is only a decoration
      this.pictures.set(key, one);
    }
    const one = this.pictures.get(key);
    this.pictures.delete(key); // the last used go to the end
    this.pictures.set(key, one);
    return one;
  }

  // Let go of the pictures that were used longest ago.
  tidy() {
    let all = [...this.pictures.values()].reduce((sum, one) => sum + one.size, 0);
    for (const [key, one] of this.pictures) {
      if (all <= FILM_PIXELS || this.pictures.size < 8) break;
      if (!one.image) continue;
      all -= one.size;
      one.image.close?.();
      this.pictures.delete(key);
    }
  }

  show(event, time) {
    const layer = this.layers[event.layer], old = layer.now;
    layer.now = event;
    const ready = this.prepare(event);
    const hide = () => old?.path && MOVIE.test(old.path) && (old.path !== event.path) && this.rest(this.video(old.path, event.layer));
    if (ready instanceof HTMLVideoElement) {
      hide();
      layer.canvas.hidden = true;
      ready.style.visibility = "";
      const place = Math.max(0, time - event.time);
      if (Math.abs(ready.currentTime - place) > .1) ready.currentTime = place;
      this.checked = 0;
      return;
    }
    if (!ready) {
      hide();
      layer.canvas.hidden = true;
      return;
    }
    const put = () => {
      if (layer.now !== event || !ready.image) return;
      hide();
      const { canvas } = layer, { image } = ready;
      if (canvas.width !== image.width || canvas.height !== image.height) [canvas.width, canvas.height] = [image.width, image.height];
      const p = canvas.getContext("2d");
      p.clearRect(0, 0, canvas.width, canvas.height);
      p.drawImage(image, 0, 0);
      canvas.hidden = false;
    };
    if (ready.image) put(); else ready.ready.then(put);
  }

  rest(video) {
    video.pause();
    video.style.visibility = "hidden";
  }

  // Keep the videos with the music: a little faster or slower for a small distance, a jump for a large one.
  follow(time, pace) {
    for (const { now } of this.layers) {
      if (!now?.path || !MOVIE.test(now.path)) continue;
      const video = this.video(now.path, now.layer), place = time - now.time;
      if (video.error || place < 0 || place >= (video.duration || Infinity)) continue;
      if (video.paused) video.play().catch(() => {});
      if (video.seeking || video.readyState < 2) continue;
      const late = place - video.currentTime;
      let rate = pace;
      if (Math.abs(late) > .4 && performance.now() - video.sought > 1500) {
        video.currentTime = place + .08 * pace; // what the jump itself takes
        video.sought = performance.now();
      } else if (Math.abs(late) > .03) rate = pace * (late > 0 ? 1.06 : .94);
      if (Math.abs(video.playbackRate - rate) > .001) video.playbackRate = rate;
    }
  }

  stop() {
    for (const video of this.videos.values()) video.pause();
  }

  close() {
    for (const video of this.videos.values()) {
      const url = video.src;
      video.pause();
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
    }
    for (const { image } of this.pictures.values()) image?.close?.();
    this.videos.clear();
    this.pictures.clear();
    for (const { node } of this.layers) node.remove();
  }
}

/* How much black there is around a film */

const insides = new Map(); // filmFor: {shape, edges}
const INSIDE_AT = [.08, .22, .36, .5, .64, .78, .92];

// The black at the left or right and at the top or bottom, whichever side has less, as parts of the size. Null when all is black.
function edgesOf(image) {
  const canvas = element("canvas");
  [canvas.width, canvas.height] = [BAR_W, BAR_H];
  const p = canvas.getContext("2d", { willReadFrequently: true });
  p.drawImage(image, 0, 0, BAR_W, BAR_H);
  const dots = p.getImageData(0, 0, BAR_W, BAR_H).data;
  let x = BAR_W, y = BAR_H;
  for (let i = 0; i < dots.length; i += 4) {
    if (Math.max(dots[i], dots[i + 1], dots[i + 2]) <= BAR) continue;
    const at = i / 4, across = at % BAR_W, down = Math.floor(at / BAR_W);
    x = Math.min(x, across, BAR_W - 1 - across);
    y = Math.min(y, down, BAR_H - 1 - down);
  }
  return x === BAR_W ? null : [Math.max(0, x - 1) / BAR_W, Math.max(0, y - 1) / BAR_H]; // a dot more, for a soft edge
}

// Take one more picture into account. Pictures of several shapes are left as they are.
function join(inside, image, w, h) {
  const edges = edgesOf(image);
  if (!edges) return;
  inside.shape ||= w / h;
  if (Math.abs(w / h / inside.shape - 1) > .02) inside.edges = [0, 0];
  else inside.edges = inside.edges ? inside.edges.map((edge, i) => Math.min(edge, edges[i])) : edges;
}

async function blackAround(events, files, length, stopped) {
  const inside = { shape: 0, edges: null };
  const all = [0, 1, 2].map((layer) => events.filter((one) => one.path && one.layer === layer)).filter((some) => some.length)
    .map((some) => new Frames(some.map((one) => ({ ...one, layer: 0 })), files));
  try {
    for (const part of INSIDE_AT) {
      for (const frames of all) {
        const one = await frames.at(part * length);
        if (stopped()) return null;
        if (one) join(inside, one.image, one.w, one.h);
        one?.image.close?.();
      }
      if (inside.edges && !inside.edges.some((edge) => edge)) break;
    }
  } finally {
    for (const frames of all) frames.close();
  }
  return inside.edges && inside;
}

// A picture that is ready to draw. In a layer over another one, black is clear.
async function readPicture(blob, clear) {
  const image = await createImageBitmap(blob);
  if (!clear) return image;
  const canvas = element("canvas");
  [canvas.width, canvas.height] = [image.width, image.height];
  const p = canvas.getContext("2d", { willReadFrequently: true });
  p.drawImage(image, 0, 0);
  image.close();
  const dots = p.getImageData(0, 0, canvas.width, canvas.height), all = new Uint32Array(dots.data.buffer);
  for (let i = 0; i < all.length; i += 1) if (!(all[i] & 0xffffff)) all[i] = 0;
  p.putImageData(dots, 0, 0);
  return createImageBitmap(canvas);
}

/* The film of the chart that is open */

let film = null, filmFor = ""; // filmFor: which song and chart it belongs to
async function loadFilm(of, each, wanted, orPicture = false) {
  const key = wanted && (of.film || orPicture) ? `${of.id} ${of.charts.indexOf(each.base || each)} ${each.roll || 0} ${orPicture}` : "";
  if (key === filmFor && (film || !key)) return;
  closeFilm();
  filmFor = key;
  if (!key) return;
  try {
    const found = await openFilm(of, each, orPicture);
    if (filmFor !== key) return found?.close();
    film = found;
  } catch (error) {
    console.warn(error); // the song goes on without it
  }
}

function closeFilm() {
  film?.close();
  film = null;
  filmFor = "";
  showFilm(false);
}

// `bright`: whole, and as bright as it is; else dark, and whole or over the whole screen, as the player likes.
function showFilm(on, bright = false) {
  const node = $("film");
  node.hidden = !on || !film;
  node.classList.toggle("whole", bright || set.filmSize === "whole");
  node.style.setProperty("--dim", bright ? 0 : set.dim / 100);
  film?.fit();
}
addEventListener("resize", () => film?.fit());

// Single pictures out of the film of a chart, at any time of the song.
const STILL_WAIT = 2500;
class Frames {
  constructor(events, files) {
    Object.assign(this, { events: events.filter((one) => one.path && !one.layer), files, video: null, broken: new Set() });
  }

  // {image, w, h, moves} or null. Only until the next call: a video holds one picture at a time.
  async at(time) {
    const event = this.events.findLast((one) => one.time <= time);
    if (!event || this.broken.has(event.path)) return null;
    if (!MOVIE.test(event.path)) {
      const image = await blobOf(this.files.get(event.path)).then(createImageBitmap).catch(() => null);
      return image && { image, w: image.width, h: image.height };
    }
    if (this.video?.path !== event.path) {
      this.close();
      this.video = await blobOf(this.files.get(event.path)).then((blob) => openStill(blob, event.path)).catch(() => null);
      if (!this.video) this.broken.add(event.path);
    }
    const { video } = this, place = time - event.time;
    if (!video || place > video.duration - .1 || !await seekStill(video, place)) return null;
    return { image: video, w: video.videoWidth, h: video.videoHeight };
  }

  close() {
    if (this.video) freeVideo(this.video);
    this.video = null;
  }
}

// Without the black bars that some videos have at two sides, so that it can fill what it is shown in.
function drawStill({ image, w, h }, canvas) {
  const [x, y, wide, tall] = insideBars(image, w, h), scale = Math.min(1, STILL_WIDTH / wide);
  [canvas.width, canvas.height] = [Math.round(wide * scale), Math.round(tall * scale)];
  canvas.getContext("2d").drawImage(image, x, y, wide, tall, 0, 0, canvas.width, canvas.height);
}

// Bars are black over the whole side and about as wide on both; anything else is a dark picture.
const BAR = 14, BAR_W = 160, BAR_H = 120;
function insideBars(image, w, h) {
  const canvas = element("canvas");
  [canvas.width, canvas.height] = [BAR_W, BAR_H];
  const p = canvas.getContext("2d", { willReadFrequently: true });
  p.drawImage(image, 0, 0, BAR_W, BAR_H);
  const dots = p.getImageData(0, 0, BAR_W, BAR_H).data;
  const lit = (x, y) => Math.max(dots[4 * (y * BAR_W + x)], dots[4 * (y * BAR_W + x) + 1], dots[4 * (y * BAR_W + x) + 2]) > BAR;
  const barOf = (size, across, at) => {
    const plain = (i) => { for (let j = 0; j < across; j += 1) if (at(i, j)) return false; return true; };
    let first = 0, last = 0;
    while (first < size && plain(first)) first += 1;
    while (last < size && plain(size - 1 - last)) last += 1;
    const most = Math.max(first, last);
    return Math.min(first, last) < 2 || Math.abs(first - last) > 3 || most > size * .3 ? 0 : (most + 1) / size; // a line more, for a soft edge
  };
  const top = barOf(BAR_H, BAR_W, (y, x) => lit(x, y)) * h, side = barOf(BAR_W, BAR_H, (x, y) => lit(x, y)) * w;
  return [side, top, w - 2 * side, h - 2 * top];
}

// A picture for a song: the one at the time that the player chose (`at`), or else from the middle, or from near it when
// the middle is plain. Null when there is none; undefined when a song started meanwhile, which must not wait.
const STILL_AT = [.5, .38, .65, .8, .22], STILL_WIDTH = 1280;
const BUSY = 18, PLAIN = 5; // how much the brightness differs over the picture, of 255
async function stillOf(of, each, at) {
  const [events, files, bytes] = await eventsOf(of, each), sounds = readSounds(readObjects(splitLines(bytes).lines), each.keys);
  const length = sounds.reduce((most, [time]) => Math.max(most, time), 0);
  const frames = new Frames(events, files), small = element("canvas"), large = element("canvas");
  [small.width, small.height] = [32, 18];
  const s = small.getContext("2d", { willReadFrequently: true });
  let most = PLAIN, found = false;
  try {
    for (const time of at === undefined ? STILL_AT.map((part) => part * length) : [at]) {
      if (playing) return undefined;
      const one = await frames.at(time);
      if (!one) continue;
      let spread = 255;
      if (at === undefined) {
        if (one.w * one.h < LOGO) { // it looks broken over the whole screen
          one.image.close?.();
          continue;
        }
        s.drawImage(one.image, 0, 0, 32, 18);
        spread = spreadOf(s.getImageData(0, 0, 32, 18).data);
      }
      if (spread > most) {
        drawStill(one, large);
        [most, found] = [spread, true];
      }
      one.image.close?.();
      if (most >= BUSY) break;
    }
  } finally {
    frames.close();
  }
  return found ? new Promise((resolve) => large.toBlob(resolve, "image/jpeg", .85)) : null;
}

function spreadOf(dots) {
  let sum = 0, squares = 0;
  for (let i = 0; i < dots.length; i += 4) {
    const light = .3 * dots[i] + .59 * dots[i + 1] + .11 * dots[i + 2];
    sum += light;
    squares += light * light;
  }
  const n = dots.length / 4;
  return Math.sqrt(Math.max(0, squares / n - (sum / n) ** 2));
}

// Whether an event comes in time, and no error before it.
const comes = (video, name) => new Promise((resolve) => {
  const wait = setTimeout(() => resolve(false), STILL_WAIT);
  for (const [event, good] of [[name, true], ["error", false]]) {
    video.addEventListener(event, () => {
      clearTimeout(wait);
      resolve(good);
    }, { once: true });
  }
});

async function openStill(blob, path) {
  const video = element("video"), ready = comes(video, "loadeddata");
  Object.assign(video, { path, muted: true, playsInline: true, preload: "auto", src: URL.createObjectURL(blob.slice(0, blob.size, FILM_TYPES[path.split(".").pop()])) });
  if (await ready) return video;
  freeVideo(video);
  return null;
}

function seekStill(video, place) {
  const done = comes(video, "seeked");
  video.currentTime = place;
  return done;
}

function freeVideo(video) {
  URL.revokeObjectURL(video.src);
  video.removeAttribute("src");
  video.load();
}

/* The pictures out of the films are kept, so that each is looked for only once */

let stillsOpened = null;
const stillStore = () => stillsOpened ||= new Promise((resolve, reject) => {
  const request = indexedDB.open("bms-stills", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("stills", { keyPath: "id" });
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
async function inStills(mode, act) {
  try {
    const request = act((await stillStore()).transaction("stills", mode).objectStore("stills"));
    return await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } catch (error) {
    console.warn(error); // it is looked for again next time
    return null;
  }
}

const stills = new Map(); // song ID: a promise of the picture; null without one, undefined when there was no time
// Whether a song shows a picture out of its film where it has none of its own.
const wantsStill = (of) => !!of.film && (set.backdrop === "film" || frameTimes[of.id] !== undefined);

function stillFor(of) {
  if (!wantsStill(of)) return Promise.resolve(null);
  if (!stills.has(of.id)) {
    const at = frameTimes[of.id], each = of.charts.findLast((one) => one.notes), finding = (async () => {
      const kept = await inStills("readonly", (store) => store.get(of.id));
      if (kept && kept.at === at) return kept.blob;
      const blob = await stillOf(of, each, at).catch((error) => { console.warn(error); return null; }); // it is only a decoration
      if (blob === undefined) stills.delete(of.id);
      else if (stills.get(of.id) === finding) await inStills("readwrite", (store) => store.put({ id: of.id, at, blob }));
      return blob;
    })();
    stills.set(of.id, finding);
  }
  return stills.get(of.id);
}

function keepStill(id, at, blob) {
  stills.set(id, Promise.resolve(blob));
  return inStills("readwrite", (store) => store.put({ id, at, blob }));
}

// After a song is deleted or imported again.
function forgetStill(id) {
  stills.delete(id);
  return inStills("readwrite", (store) => store.delete(id));
}
