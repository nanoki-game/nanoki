"use strict";

// Compact Mode: the keys are one field without lines, and a note is wider than its lane where there is room.
// The notes themselves, their times and their number stay those of the chart. The scratch keeps its own lane,
// and a tap there or a swipe anywhere takes its note, always as Perfect.
// Its results are kept apart. ROOM and WIDER decide how hard a chart is there, so changing them makes those unfair.
const ROOM = .16; // seconds: notes nearer than this to each other share the field and never overlap
const WIDER = .4; // the most that a note reaches out on each side, in lanes
const isOpen = () => sideways && !chill.on && (run ? run.open : set.open);

// `span` of each note of the keys: from where to where it reaches, in lanes from the left end of the field.
function spreadNotes(queues) {
  const count = queues.length - 1, all = queues.flatMap((queue, lane) => (lane ? queue.map((note) => ({ note, at: lane - 1, from: note.time, to: note.hold?.endTime ?? note.time })) : []));
  all.sort((a, b) => a.from - b.from);
  for (const one of all) one.note.span = [Math.max(0, one.at - WIDER), Math.min(count, one.at + 1 + WIDER)];
  const share = ({ note: { span }, at }, other) => { // half of what lies between the two for each
    if (other > at) span[1] = Math.min(span[1], (at + 1 + other) / 2);
    else if (other < at) span[0] = Math.max(span[0], (at + other + 1) / 2);
  };
  markStairs(all);
  all.forEach((one, i) => {
    for (let j = i + 1; j < all.length && all[j].from <= one.to + ROOM; j++) {
      share(one, all[j].at);
      share(all[j], one.at);
    }
  });
}

const placeOn = ([from, to]) => ({ x: columns[1].x + from * columns[1].w, w: (to - from) * columns[1].w });
const spanOf = (note, lane) => (isOpen() && note?.span ? placeOn(note.span) : columns[lane]);

// The lane of the note under a finger, the nearest in time; -1 when there is none within `most` seconds.
function noteUnder(x, ms, most) {
  const time = touchTime(ms), reach = set.aim ? columns[1].w * REACH : 0;
  let best = -1, least = most, near = Infinity;
  for (let lane = 1; lane < lanes.length; lane++) {
    if (!run.mine[lane]) continue;
    for (let i = run.next[lane], end = i + 3; i < end && i < run.queues[lane].length; i++) {
      const note = run.queues[lane][i], error = Math.abs(time - note.time), { x: from, w } = placeOn(note.span);
      const off = Math.max(from - x, 0, x - from - w);
      if (note.done || off > reach || error > most) continue;
      if (error < least - .001 || (error <= least + .001 && off < near)) [best, least, near] = [lane, error, off];
    }
  }
  return best;
}

/* The scratch is tapped on its lane, or swiped anywhere on the screen and in any direction. One stroke takes one note, at its
   begin or on its way; turning back, or moving on after a rest, begins another stroke. A tap that took a note and the stroke
   that it goes on into are one. */

const flickNear = (time, most) => (run.mine[0] ? run.queues[0].find((note) => !note.done && Math.abs(time - note.time) <= most) : null);

// Takes the next note of the scratch if it is near. An early one still sounds on time.
function flick(ms) {
  const time = touchTime(ms), note = flickNear(time, run.within[2]);
  if (!note) return false;
  glow[0] = performance.now();
  ring(note.sound, note.time);
  score(0, note, 0, 0);
  return true;
}

const strokeFrom = (x, y, ms) => ({ far: { x, y }, still: { x, y, ms }, way: null, used: false, tapped: false, times: 0 });

function stroke(one, x, y, ms) {
  const moved = Math.hypot(x - one.still.x, y - one.still.y) > 5;
  if (moved) {
    if (ms - one.still.ms > STILL) Object.assign(one, { way: null, tapped: false, far: { x: one.still.x, y: one.still.y } });
    one.still = { x, y, ms };
  }
  const dx = x - one.far.x, dy = y - one.far.y, far = Math.hypot(dx, dy), on = one.way ? dx * one.way.x + dy * one.way.y : 0;
  const begins = one.way ? on < -TURN : far > TURN;
  if (begins) Object.assign(one, { way: { x: dx / far, y: dy / far }, far: { x, y }, used: one.tapped, tapped: false, times: one.times + 1 });
  else if (one.way && on >= 0) one.far = { x, y };
  if (one.way && !one.used && (begins || moved)) one.used = flick(ms);
}

/* EX notes: the notes of a stair, but not its first one. They are framed in gold, and any touch that is near in time, or a
   finger that slides over them, is a Perfect. So a stair can be swiped. */

const STAIR = 5; // notes at least, each one lane beside the one before
const LEG = 2; // steps in one direction before a stair may turn, or a trill would be one
const STEP = .16; // seconds between two of its notes at most; slower ones are easy to tap
const PART = 1 / 3 + 1e-3; // and beats: a triplet (1/12) or finer. A melody in 1/8 is no stair to swipe, whatever its BPM
// The notes come evenly. Only where they come one by one may the pace change up to this much, as in a run on a piano; among
// other notes that would find stairs in streams that nobody would swipe.
const FREE = 2.5;
const GOLD = "#ffc233";

function markStairs(all) { // `all`: sorted by time
  const moments = [];
  for (const one of all) {
    const last = moments[moments.length - 1];
    if (last && one.from - last.time < .004) last.notes.push(one); else moments.push({ time: one.from, notes: [one] });
  }
  const at = (i, lane) => { // one other note may come with it, but more is a chord
    const { notes } = moments[i];
    return notes.length > 2 ? null : notes.find((one) => one.at === lane && !one.note.hold);
  };
  moments.forEach(({ notes }, start) => {
    for (const first of notes) for (const side of [-1, 1]) {
      if (!at(start, first.at)) continue;
      const stair = [first];
      let way = side, leg = 0, fast = Infinity, slow = 0, alone = notes.length === 1;
      for (let i = start; i + 1 < moments.length; i++) {
        const step = moments[i + 1].time - moments[i].time, lane = stair[stair.length - 1].at;
        const least = Math.min(fast, step), most = Math.max(slow, step), single = alone && moments[i + 1].notes.length === 1;
        const beats = moments[i + 1].notes[0].note.beat - moments[i].notes[0].note.beat;
        if (most > STEP || beats > PART || most > least * (single ? FREE : 1.3)) break;
        let next = at(i + 1, lane + way);
        if (next) leg += 1;
        else if (leg >= LEG && (next = at(i + 1, lane - way))) [way, leg] = [-way, 1];
        else break;
        [fast, slow, alone] = [least, most, single];
        stair.push(next);
      }
      if (stair.length >= STAIR) for (const one of stair.slice(1)) one.note.ex = true;
    }
  });
}

const isEx = (note) => !!note?.ex && isOpen();

function takeEx(lane, note) {
  glow[lane] = performance.now();
  ring(note.sound, note.time); // also on time when the finger is early
  score(lane, note, 0, 0);
}

// The EX note under a sliding finger, from `early` seconds before it is due. One pass over a lane takes one note of it:
// the finger has to leave the lane before it takes another there.
function slideEx(finger, x, ms, early) {
  if (!set.slide || !finger.stroke.times) return;
  const time = touchTime(ms), past = finger.took && (finger.span ? placeOn(finger.span) : columns[finger.took]);
  if (past && (x < past.x || x > past.x + past.w)) finger.took = 0;
  for (let lane = 1; lane < lanes.length; lane++) {
    if (!run.mine[lane] || lane === finger.took) continue;
    const note = run.queues[lane].slice(run.next[lane], run.next[lane] + 3).find((one) => !one.done);
    if (!note?.ex || time - note.time > run.within[2] || note.time - time > early) continue;
    const { x: from, w } = placeOn(note.span);
    if (x < from || x > from + w) continue;
    Object.assign(finger, { took: lane, span: note.span });
    takeEx(lane, note);
  }
}

// A finger that slid ahead and waits, not for long, gets the note when it comes.
const REST_EX = 300; // milliseconds
function waitEx() {
  const now = performance.now();
  if (isOpen()) for (const finger of fingers.values()) if (now - finger.ms < REST_EX) slideEx(finger, finger.x, now, 0);
}
