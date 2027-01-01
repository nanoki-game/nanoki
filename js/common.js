"use strict";

// Small helpers for the page.
const DIFFICULTIES = ["beginner", "normal", "hyper", "another", "insane"];
const $ = (id) => document.getElementById(id);

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Text in its original language. Kana and Hangul pick the matching font; otherwise
// lang="" only stops the text being treated as English.
function original(tag, className, text) {
  const node = element(tag, className, text);
  node.lang = /[\u3040-\u30ff]/.test(text) ? "ja" : /[\uac00-\ud7a3]/.test(text) ? "ko" : "";
  return node;
}

// Loading failed: say so, and offer to run `again` without leaving the page.
let retried = false;
function offerRetry(text, again) {
  const button = element("button", "button primary", "Try again");
  button.type = "button";
  button.addEventListener("click", () => {
    retried = true;
    button.remove();
    $("status").textContent = "Loading…";
    again();
  });
  $("status").textContent = text;
  $("status").after(button);
  if (retried) button.focus(); // the button pressed before this one is gone
}

function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#i-${name}`);
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  svg.append(use);
  return svg;
}

// The part of a chart's name that sets it apart from the song, such as "[ANOTHER]".
function chartName(chart, song) {
  const title = titleOf(song);
  const parts = [];
  if (chart.title && chart.title !== title) {
    parts.push(chart.title.startsWith(title) ? chart.title.slice(title.length).trim() : chart.title);
  }
  if (chart.subtitle && chart.subtitle !== song.subtitle) parts.push(chart.subtitle);
  return parts.join(" ");
}

// The name written on the chart decides, because people see it; otherwise #DIFFICULTY does.
function difficultyOf(chart, song, name) {
  const words = song.title ? name.toLowerCase().match(/[a-z]+/g) || [] : [];
  const named = DIFFICULTIES.filter((d) => words.includes(d) || (d === "insane" && words.includes("insanity")));
  return named.length === 1 ? named[0] : DIFFICULTIES[chart.difficulty - 1] || "";
}

// A chart that gives no difficulty gets one by its level, or without a level by its number of notes.
function guessDifficulty({ level, notes }) {
  if (level > 0) return level <= 2 ? "beginner" : level <= 5 ? "normal" : level <= 9 ? "hyper" : "another";
  return notes < 600 ? "normal" : notes < 1000 ? "hyper" : "another";
}

// Puts the charts of a song for one number of keys that give no difficulty between those that do. Where the place for its
// level is taken, a chart goes to a free one beside it, if the levels there still rise. Only what is too much for ANOTHER is INSANE.
function placeCharts(charts) {
  const known = charts.filter((one) => one.difficulty), taken = new Set(known.map((one) => one.difficulty));
  const placeOf = (one) => DIFFICULTIES.indexOf(one.difficulty);
  const rises = (at, level) => known.every((one) => !one.each.level || (placeOf(one) < at ? one.each.level <= level : placeOf(one) === at || one.each.level >= level));
  const rest = charts.filter((one) => !one.difficulty).sort((a, b) => (a.each.level || 1e3) - (b.each.level || 1e3) || a.each.notes - b.each.notes);
  for (const one of rest) {
    const { level } = one.each, best = guessDifficulty(one.each), at = DIFFICULTIES.indexOf(best);
    if (best === "another" && level > 0) {
      const levels = charts.filter((each) => each.difficulty === best && each.each.level > 0).map((each) => each.each.level);
      one.difficulty = levels.length && Math.max(...levels) < level ? "insane" : best;
      continue;
    }
    one.difficulty = best;
    if (!(level > 0)) continue;
    const free = (place) => DIFFICULTIES[place] && !taken.has(DIFFICULTIES[place]) && rises(place, level);
    if (known.some((each) => each.difficulty === best)) { // two without a difficulty may share a place
      const place = [at + 1, at - 1].find(free);
      if (place !== undefined) one.difficulty = DIFFICULTIES[place];
    }
  }
}

// The name shown for a chart, and the difficulty that colors its level.
function chartLabel(chart, song) {
  const full = chartName(chart, song);
  const difficulty = difficultyOf(chart, song, full);
  return { name: full.replace(/^\[([^[\]]+)\]$/, "$1") || difficulty.toUpperCase() || "Chart", difficulty };
}

function setLevel(node, chart, difficulty) {
  node.className = `level ${difficulty}`;
  node.replaceChildren(element("span", "hidden", "Level "), String(chart.level ?? "?"));
}

const titleOf = (song) => song.title || (song.charts.find((c) => c.title) || {}).title || "Unknown title";

function formatRange(low, high) {
  if (low === null) return "?";
  return low === high ? String(low) : `${low}–${high}`;
}
