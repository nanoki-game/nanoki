"use strict";

// How presses are judged, the two scores that come of it, and the grades of each.
const JUDGES = [
  { name: "Perfect", points: 2, weight: 101, color: COLORS.white },
  { name: "Great", points: 1, weight: 100, color: COLORS.yellow },
  { name: "Good", points: 0, weight: 60, color: COLORS.green },
  { name: "Bad", points: 0, weight: 20, color: COLORS.red },
];
const BAD = 3, MISS = 4;
// Largest distance from a note for each of them, in seconds. They are the same for every chart, whatever its #RANK says.
// Only Easy, the standard, is ranked: with a stricter one no result is kept.
const STRICT = { easy: "Easy", normal: "Normal", hard: "Hard", veryhard: "Very hard" };
const WINDOWS = { easy: [.025, .06, .12, .16], normal: [.022, .047, .1, .16], hard: [.019, .038, .075, .16], veryhard: [.014, .032, .055, .16] };

const MOST = 1e6; // set.showScore picks the score that grades, the list and the best results go by
// Nanoki score: 1,000,000 for all Great, 1,010,000 for all Perfect. Kept as the weights added up, which stay exact.
const NANOKI = [[1007500, "SSS"], [MOST, "SS"], [990000, "S"], [980000, "AAA"], [950000, "AA"], [900000, "A"], [800000, "B"], [700000, "C"], [0, "D"]];
const scoreOf = (sum, total) => Math.floor(sum * MOST / 100 / Math.max(total, 1) + 1e-6);
const sumOf = (counts) => JUDGES.reduce((sum, { weight }, judge) => sum + weight * counts[judge], 0);
const nanokiGrade = (sum, total) => NANOKI.find(([least]) => scoreOf(sum, total) >= least)[1];
const showNanoki = (score) => Math.floor(score).toLocaleString("en-US");
// EX score: LR2's, two points for a Perfect and one for a Great.
const GRADES = ["F", "F", "E", "D", "C", "B", "A", "AA", "AAA"]; // by ninths of the best score
const gradeOf = (points, total) => GRADES[Math.floor(points / Math.max(total * 2, 1) * 9 + 1e-9)] || "AAA";
const showRate = (points, total) => `${(50 * points / Math.max(total, 1)).toFixed(1)}%`;

const byEx = () => set.showScore === "ex";
// The grade and the score of a record: null when it is from before 0.74 and has no Nanoki score yet.
const gradeIn = (record) => (byEx() ? gradeOf(record.points, record.total) : record.nanoki ? nanokiGrade(sumOf(record.nanoki.counts), record.nanoki.total) : null);
const scoreIn = (record) => (byEx() ? showRate(record.points, record.total)
  : record.nanoki ? showNanoki(scoreOf(sumOf(record.nanoki.counts), record.nanoki.total)) : `EX ${showRate(record.points, record.total)}`);

// Of two Nanoki results, {counts, total, path, taps}, the better one. When they are even the first, unless only the other knows
// every note. Either can be missing.
const beatsNanoki = (one, other) => !other || sumOf(one.counts) * other.total > sumOf(other.counts) * one.total;
function betterNanoki(one, other) {
  if (!one || !other) return one || other;
  return beatsNanoki(other, one) || (!one.taps && other.taps && !beatsNanoki(one, other)) ? other : one;
}

// A play without any Bad or Miss is a full combo, and without any Good either a perfect play.
const fullOf = ({ counts }) => (counts[BAD] || counts[MISS] ? "" : counts[2] ? "combo" : "perfect");
// Records from before 0.82 do not say so, but the counts of the best score can, when it was played to the end.
const isWholePerfect = ({ counts, total }) => counts[0] + counts[1] >= total;
const isPerfect = (record) => !!record?.full && (record.perfect === true || (!!record.nanoki && isWholePerfect(record.nanoki)));

/* How the points of a play came: after each of 64 equal parts of the notes. Records from before 0.63 have no `path`
   until they are beaten; their points are taken as if they had come evenly. */

const PARTS = 64;
function pathOf(marks, total, value) { // `value`: "points" or "weight"
  const path = [];
  let points = 0, seen = 0;
  for (const [, , judge] of marks) {
    points += JUDGES[judge]?.[value] || 0;
    seen += 1;
    while (path.length < PARTS && seen * PARTS >= (path.length + 1) * total) path.push(points);
  }
  while (path.length < PARTS) path.push(points); // the gauge was empty
  return path;
}

// The points at the end of a part, from 1 to 64. Nothing is known between two ends.
const pointsAt = ({ points, total, path }, part) => (path ? path[part - 1] : points * Math.ceil(part * total / PARTS) / total);

const isPath = (path, points) => Array.isArray(path) && path.length === PARTS && path[PARTS - 1] === points
  && path.every((value, i) => Number.isInteger(value) && value >= (path[i - 1] || 0));

/* `taps`: since 0.91 a best result also knows the judgment of every note, in the order of the chart, a long note's end right after its
   beginning. Two fit in one character, from "0" on. */

const UNSEEN = 5; // the gauge was empty before this note
function packTaps(taps) {
  let text = "";
  for (let i = 0; i < taps.length; i += 2) text += String.fromCharCode(48 + taps[i] * 6 + (taps[i + 1] ?? UNSEEN));
  return text;
}
const tapAt = (text, i) => (i % 2 ? (text.charCodeAt(i >> 1) - 48) % 6 : Math.floor((text.charCodeAt(i >> 1) - 48) / 6));

// Whether this can be the taps of a result with so many points: "points" for the EX score, "weight" for Nanoki's.
function isTaps(text, total, value, points) {
  if (typeof text !== "string" || text.length !== Math.ceil(total / 2) || !/^[0-S]*$/.test(text)) return false;
  let sum = 0;
  for (let i = 0; i < total; i += 1) sum += JUDGES[tapAt(text, i)]?.[value] || 0;
  return sum === points;
}

const isWhole = (value, most) => Number.isInteger(value) && value >= 0 && value <= most;

// A Nanoki result in a backup, or undefined when it cannot be one.
function soundNanoki(one) {
  if (!one || !isWhole(one.total, 1e6) || !one.total || !Array.isArray(one.counts) || one.counts.length !== MISS + 1) return undefined;
  if (!one.counts.every((count) => isWhole(count, one.total)) || one.counts.reduce((a, b) => a + b) > one.total) return undefined;
  return { counts: [...one.counts], total: one.total, ...(isPath(one.path, sumOf(one.counts)) && { path: one.path }),
    ...(isTaps(one.taps, one.total, "weight", sumOf(one.counts)) && { taps: one.taps }) };
}

// How far a play is ahead of a record at the same place in the song, or null when they cannot be compared. A record that knows
// every note is compared over the notes that are judged by now. With others it changes only at the end of each part, where both
// are known exactly: a guess in between makes the number jump with every note.
function leadOver(record) {
  const { marks, total } = run, best = byEx() ? record : record?.nanoki;
  if (!best || (best.total !== total && best.total !== run.notes && !saved.random)) return null;
  if (best.taps && best.total === total && !saved.random) {
    const now = `all ${marks.length} ${byEx()}`, value = byEx() ? "points" : "weight";
    if (!marks.length) return null;
    if (run.lead?.is === now && run.lead.best === best) return run.lead.value;
    const ahead = run.taps.reduce((all, judge, i) => (judge === UNSEEN ? all : all + (JUDGES[judge]?.[value] || 0) - (JUDGES[tapAt(best.taps, i)]?.[value] || 0)), 0);
    run.lead = { is: now, best, value: Math.round(byEx() ? ahead : ahead * MOST / 100 / total) || 0 };
    return run.lead.value;
  }
  const part = Math.min(PARTS, Math.floor(marks.length * PARTS / total));
  if (!part) return null;
  const is = `${part} ${byEx()}`;
  if (run.lead?.is === is && run.lead.best === best) return run.lead.value;
  const share = total / best.total; // not 1 when #RANDOM gives another number of notes, or when it is from before the ends of long notes counted
  const sum = marks.slice(0, Math.ceil(part * total / PARTS)).reduce((all, [, , judge]) => all + (JUDGES[judge]?.[byEx() ? "points" : "weight"] || 0), 0);
  const ahead = sum - pointsAt(byEx() ? best : { ...best, points: sumOf(best.counts) }, part) * share;
  run.lead = { is, best, value: Math.round(byEx() ? ahead : ahead * MOST / 100 / total) || 0 };
  return run.lead.value;
}
