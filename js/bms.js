"use strict";

// Reads BMS charts in the way bms-archiver does (tools/bms_parser.py, bms_notes.py and render_audio.py),
// so that a song gets the same ID, notes and timing here. Files are untrusted: only text is taken from them.
const CHART_FILE = /\.(bms|bme|bml|pms|bmson)$/i;
const LAYOUTS = {
  5: "16 11 12 13 14 15", 7: "16 11 12 13 14 15 18 19", 9: "11 12 13 14 15 22 23 24 25",
  10: "16 11 12 13 14 15 21 22 23 24 25 26", 14: "16 11 12 13 14 15 18 19 21 22 23 24 25 28 29 26",
};
class Unreadable extends Error {} // the notes cannot be played without guessing

// Text is handled as one character per byte, because the encoding is only decided for each value.
function toBinary(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return text;
}
const toBytes = (binary) => Uint8Array.from(binary, (c) => c.charCodeAt(0));
const strip = (text) => text.replace(/^[ \t\n\v\f\r]+|[ \t\n\v\f\r]+$/g, "");

function decodeAs(bytes, encoding) {
  try { return new TextDecoder(encoding, { fatal: true }).decode(bytes); } catch { return null; }
}

// UTF-8 only counts when each wide character takes three bytes or more: short half-width kana
// in Shift-JIS can look like two-byte UTF-8.
function decodeText(bytes) {
  const utf8 = decodeAs(bytes, "utf-8");
  if (utf8 !== null && !/[\u0080-\u07ff]/.test(utf8)) return utf8;
  const japanese = decodeAs(bytes, "shift_jis");
  const korean = decodeAs(bytes, "euc-kr");
  // Hangul read as Shift-JIS turns into half-width kana.
  if (korean && /[\uac00-\ud7a3]/.test(korean) && !/[^\0-\x7f\uac00-\ud7a3]/.test(korean)
    && (japanese === null || /[\uff61-\uff9f]/.test(japanese))) return korean;
  return japanese ?? utf8 ?? korean; // Korean without Hangul too, such as "Love™"
}

function readNumber(text) {
  text = strip(text || "");
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? Number(value.toFixed(3)) : null;
}

function splitLines(bytes) {
  let utf8 = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  if (utf8) bytes = bytes.subarray(3);
  else if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) {
    bytes = new TextEncoder().encode(new TextDecoder(bytes[0] === 0xff ? "utf-16le" : "utf-16be").decode(bytes));
    utf8 = true;
  }
  return { lines: toBinary(bytes).split(/[\r\n]+/).map(strip), utf8 };
}

const words = (line) => { // the first word, and the rest of the line
  const found = /^([^ \t\v\f]*)[ \t\v\f]*([^]*)$/.exec(line);
  return [found[1], found[2]];
};
const pairsOf = (text) => text.match(/../g) || [];

// The lines of a chart that count. `pick` gives a number for each #RANDOM; it is 1 for all, so that the chart is the
// same wherever it is not played.
function firstBranch(lines, pick = () => 1) {
  const values = [], active = [], out = []; // active: [this branch is used, one was used already, the numbers before it]
  const top = () => active[active.length - 1];
  for (const line of lines) {
    const [first, argument] = words(line);
    const command = first[0] === "#" ? first.toUpperCase() : "";
    if (command === "#SWITCH" || command === "#SETSWITCH") throw new Unreadable("#SWITCH is not supported");
    if (["#RANDOM", "#SETRANDOM", "#IF", "#ELSEIF"].includes(command) && !/^\d+$/.test(argument)) {
      throw new Unreadable(`${command} without a number`);
    }
    const hit = () => values.length > 0 && values[values.length - 1] === Number(argument.slice(0, 9));
    const used = active.every(([one]) => one);
    if (["#RANDOM", "#SETRANDOM", "#ENDRANDOM"].includes(command)) { // one inside a branch that is not used changes nothing
      if (used && command === "#ENDRANDOM") values.pop();
      else if (used) values.push(command === "#RANDOM" ? pick(Number(argument.slice(0, 9))) : Number(argument.slice(0, 9)));
    }
    else if (command === "#IF") active.push([hit(), hit(), values.length]);
    else if (command === "#ELSEIF" && active.length) {
      const use = !top()[1] && hit();
      active[active.length - 1] = [use, top()[1] || use, top()[2]];
    } else if (command === "#ELSE" && active.length) active[active.length - 1] = [!top()[1], true, top()[2]];
    else if ((command === "#ENDIF" || command === "#END") && active.length) values.length = Math.min(values.length, active.pop()[2]); // a number of a #RANDOM in the branch ends with it
    else if (used) out.push(line);
  }
  return out;
}

const common = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
const share = (top, bottom) => { // a fraction as [top, bottom] in lowest terms
  const by = common(top, bottom);
  return [top / by, bottom / by];
};
const byPlace = (a, b) => a.measure - b.measure || a.at - b.at;
const samePlace = (a, b) => a.measure === b.measure && a.at === b.at;

// Everything that notes and sounds need: lengths of measures, objects by channel, headers and tables.
function readObjects(lines) {
  const lengths = new Map(), objects = new Map(), headers = new Map();
  for (const line of firstBranch(lines)) {
    const found = /^#(\d{3})([0-9A-Za-z]{2}):[ \t\v\f]*([^ \t\v\f]*)/.exec(line);
    if (!found) {
      if (line[0] !== "#") continue;
      const [name, value] = words(line.slice(1));
      if (name) headers.set(name, value);
      continue;
    }
    const measure = Number(found[1]), channel = found[2].toUpperCase(), body = found[3];
    if (channel === "02") {
      if (!/^\d{0,6}(\.\d{0,20})?$/.test(body) || !/[1-9]/.test(body)) {
        throw new Unreadable(`measure ${found[1]} has an unusable length`);
      }
      const [whole, part = ""] = body.split(".");
      lengths.set(measure, share(BigInt(whole + part) * 4n, 10n ** BigInt(part.length)));
    } else if (["01", "03", "04", "07", "08", "09", "0A"].includes(channel) || "1256".includes(channel[0])) {
      const values = pairsOf(/^[0-9A-Za-z]*/.exec(body)[0]);
      if (!objects.has(channel)) objects.set(channel, []);
      values.forEach((value, i) => {
        if (value !== "00") objects.get(channel).push({ measure, at: i / values.length, part: share(i, values.length), value });
      });
    }
  }
  const plain = new Map([...headers].map(([name, value]) => [name.toUpperCase(), value]));
  // Base-62 IDs are case-sensitive, base-36 IDs are not.
  const fold = plain.get("BASE") === "62" ? (id) => id : (id) => id.toUpperCase();
  const table = new Map();
  for (const [name, value] of headers) {
    const kind = /^(?:EX)?(BPM|STOP|WAV|BMP)(..)$/i.exec(name);
    if (kind) table.set(kind[1].toUpperCase() + fold(kind[2]), value);
  }
  return { lengths, objects, plain, fold, table };
}

// The last object at each place, in order.
function lastAtEach(list) {
  const places = new Map(list.map((one) => [`${one.measure} ${one.part}`, one]));
  return [...places.values()].sort(byPlace);
}

function tempoOf({ objects, table, fold }) {
  const read = (channel, value) => objects.has(channel) ? objects.get(channel).map((one) => ({ ...one, value: value(one.value) })) : [];
  return {
    tempo: [...read("03", (v) => /^[0-9A-F]{2}$/i.test(v) ? parseInt(v, 16) : null), ...read("08", (v) => readNumber(table.get("BPM" + fold(v))))],
    stops: read("09", (v) => readNumber(table.get("STOP" + fold(v)))),
  };
}

function readNotes(source, keys) {
  const { lengths, objects, plain, fold } = source;
  if (!LAYOUTS[keys]) throw new Unreadable("unknown number of keys");
  if (!["1", ""].includes(plain.get("LNTYPE") ?? "1")) throw new Unreadable("this #LNTYPE is not supported");
  const layout = LAYOUTS[keys].split(" "), taps = [], holds = [];
  const end = fold(plain.get("LNOBJ") || "");
  for (const channel of [...objects.keys()].sort()) {
    const lane = ({ 1: "1", 5: "1", 2: "2", 6: "2" }[channel[0]] || "") + channel[1];
    if (channel[0] === "0" || !objects.get(channel).length || ((lane === "17" || lane === "27") && keys !== 9)) continue;
    const index = layout.indexOf(lane), found = lastAtEach(objects.get(channel));
    if (index < 0) throw new Unreadable(`notes in channel ${channel} do not fit ${keys} keys`);
    if ("56".includes(channel[0])) {
      for (let i = 0; i + 1 < found.length; i += 2) holds.push({ lane: index, start: found[i], end: found[i + 1] });
      continue;
    }
    let previous = null;
    for (const one of found) {
      if (end && fold(one.value) === end) {
        if (previous) holds.push({ lane: index, start: previous, end: one });
        previous = null;
        continue;
      }
      if (previous) taps.push({ lane: index, ...previous });
      previous = one;
    }
    if (previous) taps.push({ lane: index, ...previous });
  }
  if (!taps.length && !holds.length) throw new Unreadable("no playable notes");
  holds.sort((a, b) => a.lane - b.lane || byPlace(a.start, b.start) || byPlace(a.end, b.end));
  holds.forEach((hold, i) => {
    const before = holds[i - 1];
    if (before?.lane === hold.lane && byPlace(hold.start, before.end) < 0) throw new Unreadable("long notes overlap");
  });
  const measures = [...taps, ...holds.map((hold) => hold.end)].reduce((most, one) => Math.max(most, one.measure), 0) + 1;

  const short = ([top, bottom]) => (Number(bottom) === 1 ? Number(top) : `${top}/${bottom}`);
  const { tempo, stops } = tempoOf(source);
  let base = readNumber(plain.get("BPM")), bpm = base > 0 ? base : null;
  const changes = [];
  for (const one of tempo.filter((each) => each.value > 0).sort((a, b) => byPlace(a, b) || a.value - b.value)) {
    if (bpm === null && !samePlace(one, { measure: 0, at: 0 })) break;
    if (one.value === bpm || one.measure >= measures) continue;
    if (bpm === null) base = one.value;
    else changes.push([one.measure, short(one.part), one.value]);
    bpm = one.value;
  }
  if (bpm === null) throw new Unreadable("no usable initial BPM");

  const beats = []; // [first measure, beats per measure], until the next entry
  for (let measure = 0, length = 4; measure < measures; measure += 1) {
    const here = short(lengths.get(measure) || [4, 1]);
    if (here !== length) beats.push([measure, length = here]);
  }
  const rests = stops.filter((one) => one.value > 0 && one.measure < measures)
    .sort((a, b) => byPlace(a, b) || a.value - b.value).map((one) => [one.measure, short(one.part), one.value]);
  const notes = { notes: taps.length + holds.length, bpm: base, taps: pack(taps, measures) };
  if (holds.length) notes.holds = pack(holds.flatMap(({ lane, start, end: stop }) => [{ lane, ...start }, { lane, ...stop }]), measures);
  if (beats.length) notes.beats = beats;
  if (changes.length) notes.changes = changes;
  if (rests.length) notes.stops = rests;
  return notes;
}

// Each measure as "lane:division:places", the form that decode() in js/notes.js reads.
function pack(events, measures) {
  const groups = Array.from({ length: measures }, () => new Map());
  for (const one of events.sort((a, b) => a.lane - b.lane || byPlace(a, b))) {
    const lanes = groups[one.measure];
    if (!lanes.has(one.lane)) lanes.set(one.lane, []);
    lanes.get(one.lane).push(one.part.map(BigInt));
  }
  return groups.map((lanes) => [...lanes].map(([lane, parts]) => {
    const division = parts.reduce((all, [, bottom]) => all / common(all, bottom) * bottom, 1n);
    const width = (division - 1n).toString(36).length;
    return `${lane}:${division}:${parts.map(([top, bottom]) => (top * division / bottom).toString(36).padStart(width, "0")).join("")}`;
  }).join(" "));
}

// The seconds at which each of `marks` ({measure, at, value}) comes, in order. At one place marks come first, then the
// BPM changes, then the chart stops.
function* inTime(source, marks) {
  const { lengths, objects, plain } = source;
  let count = 0;
  for (const list of objects.values()) for (const { measure } of list) count = Math.max(count, measure + 1);
  const bars = [];
  for (let measure = 0, beat = 0; measure < count; measure += 1) {
    const [top, bottom] = lengths.get(measure) || [4, 1], length = Number(top) / Number(bottom);
    bars.push({ beat, length });
    beat += length;
  }
  const beatOf = (one) => bars[one.measure].beat + bars[one.measure].length * one.at;
  const { tempo, stops } = tempoOf(source);
  const events = [
    ...marks.map((one) => ({ beat: beatOf(one), kind: 0, value: one.value, mark: one })),
    ...tempo.filter((one) => one.value > 0).map((one) => ({ beat: beatOf(one), kind: 1, value: one.value })),
    ...stops.filter((one) => one.value > 0).map((one) => ({ beat: beatOf(one), kind: 2, value: one.value })),
  ];
  events.sort((a, b) => a.beat - b.beat || a.kind - b.kind || (a.value < b.value ? -1 : Number(a.value > b.value)));
  let bpm = readNumber(plain.get("BPM")), seconds = 0, last = 0;
  for (const { beat, kind, value, mark } of events) {
    if (beat > last) {
      if (!(bpm > 0)) throw new Unreadable("no usable initial BPM");
      seconds += (beat - last) * 60 / bpm;
      last = beat;
    }
    if (kind === 0) yield [seconds, mark];
    else if (kind === 1) bpm = value;
    else if (bpm) seconds += value / 48 * 60 / bpm;
  }
}

// [seconds, file name as bytes, lane or -1] for everything heard when the chart is played.
function readSounds(source, keys) {
  const { objects, plain, fold, table } = source, end = fold(plain.get("LNOBJ") || "");
  const layout = (LAYOUTS[keys] || "").split(" "), marks = [], sounds = [];
  for (const [channel, list] of objects) {
    if (channel[0] === "0" && channel !== "01") continue;
    let heard = channel === "01" ? list : lastAtEach(list);
    if ("56".includes(channel[0])) heard = heard.filter((_, i) => i % 2 === 0); // a long note is heard at its start
    else if (channel !== "01") heard = heard.filter((one) => fold(one.value) !== end);
    const lane = layout.indexOf(({ 1: "1", 5: "1", 2: "2", 6: "2" }[channel[0]] || "") + channel[1]);
    for (const one of heard) marks.push({ ...one, value: fold(one.value), lane });
  }
  for (const [seconds, { value, lane }] of inTime(source, marks)) {
    const name = table.get("WAV" + value);
    if (name) sounds.push([seconds, name, lane]);
  }
  return sounds;
}

// [seconds, file name as bytes or null, layer] for the pictures and videos behind the notes. A layer lies over the
// others, and its black is clear. null: nothing is shown from there.
function readFilm(source) {
  const { objects, fold, table } = source, layers = { "04": 0, "07": 1, "0A": 2 };
  const marks = Object.keys(layers).flatMap((channel) => lastAtEach(objects.get(channel) || [])
    .map((one) => ({ ...one, value: fold(one.value), layer: layers[channel] })));
  return [...inTime(source, marks)].map(([seconds, { value, layer }]) => [seconds, table.get("BMP" + value) || null, layer]);
}

function keysOf(lanes, file) {
  if (!lanes.size) return null;
  if (/\.pms$/i.test(file)) return 9;
  const all = [...lanes];
  if (all.some((lane) => !/[1-9]/.test(lane[1]))) return null;
  const seven = all.some((lane) => /[89]/.test(lane[1]));
  return all.some((lane) => lane[0] === "2") ? (seven ? 14 : 10) : (seven ? 7 : 5);
}

// Title, level, keys and so on. All branches of #RANDOM count for the keys and BPM. A text that stands only in them is
// taken from branch 1.
function readFacts(lines, utf8, file) {
  const headers = new Map(), inBranch = new Map(), ids = new Map(), hex = [], used = [], lanes = new Set();
  let depth = 0, changesAtStart = false;
  for (const line of lines) {
    const object = /^#(\d{3})([0-9A-Za-z]{2}):[ \t\v\f]*([0-9A-Za-z]*)/.exec(line);
    if (object) {
      const channel = object[2].toUpperCase(), objects = pairsOf(object[3]), real = objects.filter((id) => id !== "00");
      if (!real.length) continue;
      if (channel === "03" || channel === "08") {
        (channel === "03" ? hex : used).push(...real);
        if (object[1] === "000" && objects[0] !== "00" && !depth) changesAtStart = true;
      } else if ("1256".includes(channel[0])) lanes.add({ 1: "1", 5: "1", 2: "2", 6: "2" }[channel[0]] + channel[1]);
      continue;
    }
    const head = /^#([A-Za-z][0-9A-Za-z]*)(?:[ \t\v\f]+([^]*))?$/.exec(line);
    if (!head) continue;
    const name = head[1].toUpperCase(), value = strip(head[2] || "");
    if (name === "IF" || name === "SWITCH") depth += 1;
    else if (name === "ENDIF" || name === "END" || name === "ENDSW") depth = Math.max(0, depth - 1);
    else if (/^(EX)?BPM[0-9A-Z]{2}$/.test(name)) ids.set(head[1].slice(-2), readNumber(value));
    else if (!depth) headers.set(name, value);
    else if (/^(TITLE|SUBTITLE|ARTIST|GENRE|PLAYLEVEL|DIFFICULTY|BANNER|STAGEFILE|BACKBMP)$/.test(name)) inBranch.set(name, null);
  }
  if ([...inBranch.keys()].some((name) => !headers.has(name))) {
    let first = [];
    try { first = firstBranch(lines); } catch (error) { if (!(error instanceof Unreadable)) throw error; } // told with the notes
    for (const line of first) {
      const [name, value] = words(line.slice(1)), head = name.toUpperCase();
      if (line[0] === "#" && inBranch.has(head) && inBranch.get(head) === null) inBranch.set(head, strip(value || ""));
    }
    for (const [name, value] of inBranch) if (value !== null && !headers.has(name)) headers.set(name, value);
  }
  const text = (name) => (headers.get(name) ? (utf8 ? decodeAs : decodeText)(toBytes(headers.get(name)), "utf-8") : null);
  const fold = headers.get("BASE") === "62" ? (id) => id : (id) => id.toUpperCase();
  const table = new Map([...ids].map(([id, value]) => [fold(id), value]));
  const base = readNumber(headers.get("BPM"));
  const changes = [...hex.filter((id) => /^[0-9A-F]{2}$/i.test(id)).map((id) => parseInt(id, 16)),
    ...new Set(used.map(fold))].map((one) => (typeof one === "string" ? table.get(one) : one)).filter((one) => one != null);
  const tempos = changes.filter((bpm) => bpm > 0);
  if (!(changesAtStart && changes.length)) tempos.push(base);
  const known = base > 0 && tempos.length > 0, difficulty = readNumber(headers.get("DIFFICULTY"));
  return {
    title: text("TITLE"), subtitle: text("SUBTITLE"), artist: text("ARTIST"), genre: text("GENRE"),
    bpmMin: known ? tempos.reduce((a, b) => Math.min(a, b)) : null, bpmMax: known ? tempos.reduce((a, b) => Math.max(a, b)) : null,
    keys: keysOf(lanes, file), level: readNumber(headers.get("PLAYLEVEL")),
    difficulty: [1, 2, 3, 4, 5].includes(difficulty) ? difficulty : null,
    picture: { banner: headers.get("BANNER"), stage: headers.get("STAGEFILE"), back: headers.get("BACKBMP") },
  };
}

// One chart: its facts, its notes, and why it has none.
function readChart(bytes, file) {
  if (/\.bmson$/i.test(file)) return { file, notes: null, problem: "bmson is not supported" };
  const { lines, utf8 } = splitLines(bytes);
  const { picture, ...facts } = readFacts(lines, utf8, file);
  try {
    return { file, ...facts, picture, ...readNotes(readObjects(lines), facts.keys) };
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
    return { file, ...facts, picture, notes: null, problem: error.message };
  }
}
const soundsOf = (bytes, keys) => readSounds(readObjects(splitLines(bytes).lines), keys);
const filmOf = (bytes) => readFilm(readObjects(splitLines(bytes).lines));
const isRandom = (bytes) => splitLines(bytes).lines.some((line) => /^#RANDOM\s+0*([2-9]|\d{2,})\s*$/i.test(line));
// The chart as it is played this time: what a new number for each #RANDOM leaves of its file.
const rollOf = (bytes) => toBytes(firstBranch(splitLines(bytes).lines, (most) => 1 + Math.floor(Math.random() * Math.max(most, 1))).join("\n"));
// The files that any branch names.
function filesInBranches(bytes) {
  const names = { WAV: new Set(), BMP: new Set(), PICTURE: new Set() };
  for (const line of splitLines(bytes).lines) {
    const found = /^#(?:(WAV|BMP)..|STAGEFILE|BANNER|BACKBMP)\s+(.*\S)/i.exec(line);
    if (found) names[found[1]?.toUpperCase() || "PICTURE"].add(found[2]);
  }
  return names;
}
// #TOTAL: how much all notes together fill the gauge, in percent; null when there is none. #RANK, how strict the timing
// is, is not used: the player chooses that.
function rulesOf(bytes) {
  const { plain } = readObjects(splitLines(bytes).lines);
  const total = readNumber(plain.get("TOTAL"));
  return { total: total > 0 ? total : null };
}

// What the charts of a song agree on, without the parts that name a chart or its author.
function songFacts(charts) {
  const ends = /\s*(\[[^\[\]]*\]|\([^()]*\)|<[^<>]*>|【[^【】]*】|［[^［］]*］|-[^-]+-)\s*$/;
  const agree = (field, clean) => {
    let values = [...new Set(charts.map((chart) => chart[field]).filter(Boolean))];
    if (values.length > 1 && clean) values = [...new Set(values.map((value) => value.replace(clean, "").trim()).filter(Boolean))];
    return values.length === 1 ? values[0] : null;
  };
  return {
    title: agree("title", ends), subtitle: charts.every((chart) => chart.subtitle) ? agree("subtitle") : null,
    ...creditsOf(charts),
  };
}

// The artist and the genre. Only the charts that the game shows count, because those for 9 keys often have a genre of
// their own. Many charts add their author to the artist, as in "A & B" and "A & C": the part that all share is taken.
function creditsOf(charts) {
  const author = /\s*[/／([,]*\s*\b(obj|note|notes|chart)\s*[.:：].*$/i, between = /(\s*[&＆/／,、+＋×✕(（[]\s*|\s+(?:x|vs\.?|feat|ft)\s+|\s+(?:feat|ft)\.\s*)/i;
  const shown = charts.filter((chart) => chart.notes && (chart.keys === 7 || chart.keys === 5));
  const valuesOf = (field) => [...new Set((shown.length ? shown : charts).map((chart) => chart[field]).filter(Boolean))];
  const genres = valuesOf("genre");
  let artists = valuesOf("artist");
  if (artists.length > 1) artists = [...new Set(artists.map((value) => value.replace(author, "").trim()).filter(Boolean))];
  if (artists.length > 1) {
    const [first, ...others] = artists.map((value) => value.split(between)); // names, with what is between them
    let same = 0;
    while (same < first.length && others.every((parts) => parts[same] === first[same])) same += 1;
    artists = [first.slice(0, same - (same % 2 ? 0 : 1)).join("").trim()].filter(Boolean);
  }
  return { artist: artists.length === 1 ? artists[0] : null, genre: genres.length === 1 ? genres[0] : null };
}
const artistOf = (song, chart) => song.artist || chart?.artist || "Unknown artist";

// Finds a file named in a chart; charts often say .wav when the file is .ogg. `files` has lower-case paths.
function findFile(name, files, endings) {
  const bytes = toBytes(name);
  for (const encoding of ["shift_jis", "utf-8", "euc-kr"]) {
    const path = decodeAs(bytes, encoding)?.replace(/\\/g, "/").replace(/^(\.\/)+/, "").toLowerCase();
    if (!path) continue;
    const stem = path.replace(/\.[^./]*$/, "");
    const found = [path, ...endings.map((ending) => stem + ending)].find((each) => files.has(each));
    if (found) return found;
  }
  return null;
}
const SOUND_ENDINGS = [".wav", ".ogg", ".flac", ".mp3"], PICTURE_ENDINGS = [".png", ".jpg", ".jpeg", ".bmp"];
const FILM_ENDINGS = [".mp4", ".webm", ".m4v", ...PICTURE_ENDINGS, ".gif"]; // what Android can show
const MOVIE = /\.(mp4|webm|m4v)$/, OLD_ENDINGS = [".wmv", ".mpg", ".mpeg", ".avi", ".flv", ".mov", ".m1v", ".m2v", ".asf", ".ogv"];
