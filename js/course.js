"use strict";

// Courses Mode: four charts in a row with one gauge. The player makes the courses: by level, or chart by chart.
const COURSES = "bms-play-courses", STAGES = 4;
const REST = 3000; // milliseconds at least between two songs
// It starts full, is not filled up between the songs, and ends the course at 0. The numbers are those of LR2's courses.
GAUGES.course = { name: "Course", start: 100, hit: .1, lose: [2, 3, 1], color: "#f2f2f2", last: true, ease: .6 };

// {id, name, level, charts: [{id, title, subtitle, notes}], best: {touch, open}}, as in the records
const isChart = (one) => !!one && typeof one.id === "string" && Number.isInteger(one.notes);
const isCourse = (one) => !!one && typeof one.id === "string" && typeof one.name === "string"
  && Array.isArray(one.charts) && one.charts.length === STAGES && one.charts.every(isChart);
let courses = [kept(COURSES, [])].flat().filter(isCourse);
let course = null; // the open one
let choosing = null; // while a chart is chosen in song select: which place it goes to
let tour = null; // while a course is played: {course, list, stage, life, combo, runs}
const keepCourses = () => keepAs(COURSES, courses);

const chartOf = ({ of, each }) => ({ id: of.id, title: each.title, subtitle: each.subtitle, notes: each.notes });
const stagesOf = (one) => one.charts.map((each) => rows.find((row) => row.of.id === each.id && sameChart(each, row.each)));
const bestOf = (one) => one.best?.[wayOf()];

/* Making a course */

// A course that the game puts together has charts for the same number of keys: those of its first song, or of song select.
const courseKeys = (one) => (one && stagesOf(one).find(Boolean)?.each.keys) || keysShown;
const levels = (keys = courseKeys(course)) => rows.filter((one) => one.each.keys === keys).map((one) => one.each.level).filter((level) => level > 0).sort((a, b) => a - b);

// Charts around a level, from easy to hard, each from another song as long as there are enough.
function chartsAround(level, keys = courseKeys(course)) {
  const near = rows.filter((one) => one.each.keys === keys).map((one) => ({ one, away: Math.abs((one.each.level ?? 1e3) - level) + Math.random() * 1.2 })).sort((a, b) => a.away - b.away);
  const chosen = [];
  for (const { one } of near) if (chosen.length < STAGES && !chosen.some((other) => other.of === one.of)) chosen.push(one);
  for (const { one } of near) if (chosen.length < STAGES && !chosen.includes(one)) chosen.push(one);
  while (chosen.length && chosen.length < STAGES) chosen.push(chosen[chosen.length - 1]);
  return chosen.sort((a, b) => (a.each.level ?? 0) - (b.each.level ?? 0)).map(chartOf);
}

function newCourse() {
  const all = levels(keysShown), level = row?.each.level > 0 ? row.each.level : all[all.length >> 1] || 1;
  const number = courses.reduce((most, one) => Math.max(most, Number(/^Course (\d+)$/.exec(one.name)?.[1]) || 0), 0) + 1;
  course = { id: `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`, name: `Course ${number}`, level, charts: chartsAround(level, keysShown), best: {} };
  courses.push(course);
  keepCourses();
  showCourses();
  $("course-list").lastElementChild?.scrollIntoView({ block: "nearest" });
}

// Other songs make it another course, so its results go.
function changeCourse(charts, level = course.level) {
  Object.assign(course, { charts, level, best: {} });
  keepCourses();
  showCourses();
}

/* The screen */

function openCourses() {
  choosing = null;
  courses.includes(course) || (course = courses[0] || null);
  show("courses");
  showCourses();
}

function backFromCourses() {
  course = null;
  show("home");
  return true;
}

const levelsText = (list) => {
  const known = list.map((one) => one?.each.level).filter((level) => level !== null && level !== undefined);
  return known.length ? `Level ${formatRange(Math.min(...known), Math.max(...known))}` : "Level ?";
};

function showCourses() {
  if (sureOf !== course) calmDelete();
  $("course-none").hidden = !!course;
  $("course-none").textContent = rows.length ? "Four songs in a row, with one gauge for all of them. Make the first course with New course." : "Four songs in a row, with one gauge for all of them. Import songs first.";
  $("course-open").hidden = !course;
  $("course-new").disabled = !rows.length;
  $("course-list").replaceChildren(...courses.map((one) => {
    const item = element("li"), button = element("button"), names = element("span", "names");
    names.append(element("b", "", one.name), element("small", "", levelsText(stagesOf(one))));
    button.type = "button";
    if (one === course) button.setAttribute("aria-current", "true");
    button.append(names, gradeText(bestOf(one)));
    button.addEventListener("click", () => {
      course = one;
      showCourses();
    });
    item.append(button);
    return item;
  }));
  if (!course) return;
  const list = stagesOf(course), best = bestOf(course), whole = list.every(Boolean);
  const seconds = list.reduce((sum, one) => sum + (one ? decode(one.each).last : 0), 0);
  $("course-name").textContent = course.name;
  $("course-facts").textContent = `${levelsText(list)} · ${course.charts.reduce((sum, one) => sum + one.notes, 0)} notes · ${clock(seconds)}`;
  $("course-best").replaceChildren(...(best ? [gradeText(best), element("small", "", `${set.open ? "Compact · " : ""}${scoreIn(best)}${best.clear ? "" : ", failed"}`)] : [element("small", "", `${set.open ? "Compact · " : ""}Not played`)]));
  $("course-songs").replaceChildren(...course.charts.map((each, i) => {
    const one = list[i], item = element("li", one?.tone || ""), button = element("button"), names = element("span", "names");
    names.append(original("b", "", one ? titleOf(one.of) : each.title || "Unknown title"),
      original("small", "", one ? artistOf(one.of, one.each) : "Not on this device. Tap to choose another."));
    button.type = "button";
    button.setAttribute("aria-label", `Song ${i + 1}: ${names.firstChild.textContent}. Change`);
    button.append(element("span", "level", one ? String(one.each.level ?? "?") : "–"), names, icon("swap"));
    button.addEventListener("click", () => chooseFor(i));
    if (one) stripFor(one.of).then((url) => button.isConnected && putBanner(button, url));
    item.append(button);
    return item;
  }));
  $("course-level").querySelector("output").textContent = `Level ${course.level}`;
  const [low, high] = [levels()[0] ?? 1, levels().pop() ?? 1];
  $("course-easier").disabled = course.level <= low;
  $("course-harder").disabled = course.level >= high;
  $("course-play").disabled = !whole;
}

// Another chart for one place, from song select. Play says "Choose" there.
function chooseFor(at) {
  choosing = { at };
  const one = stagesOf(course)[at];
  show("menu");
  if (one) {
    picked = one.of;
    openRow(one, true);
  }
}

function chosenFor() {
  const { at } = choosing, charts = [...course.charts], chart = chartOf(row);
  choosing = null;
  show("courses");
  if (JSON.stringify(charts[at]) === JSON.stringify(chart)) return showCourses();
  charts[at] = chart;
  changeCourse(charts);
}

$("home-courses").addEventListener("click", openCourses);
$("courses-back").addEventListener("click", backFromCourses);
$("course-new").addEventListener("click", newCourse);
$("course-shuffle").addEventListener("click", () => changeCourse(chartsAround(course.level)));
for (const [id, way] of [["easier", -1], ["harder", 1]]) $(`course-${id}`).addEventListener("click", () => {
  const all = [...new Set(levels())], next = way > 0 ? all.find((level) => level > course.level) : all.findLast((level) => level < course.level);
  if (next) changeCourse(chartsAround(next), next);
});
let sureOf = null, unsure = 0;
function calmDelete() {
  clearTimeout(unsure);
  sureOf = null;
  $("course-delete").classList.remove("sure");
  $("course-delete").textContent = "Delete";
}
$("course-delete").addEventListener("click", ({ currentTarget: button }) => { // a second tap, so that a slip deletes nothing
  if (!button.classList.contains("sure") || sureOf !== course) { // for this course, not one that was open before
    sureOf = course;
    button.classList.add("sure");
    button.textContent = "Tap again";
    clearTimeout(unsure);
    unsure = setTimeout(calmDelete, 3000);
    return;
  }
  calmDelete();
  courses = courses.filter((one) => one !== course);
  course = courses[0] || null;
  keepCourses();
  showCourses();
});
$("course-play").addEventListener("click", () => startCourse(course));

/* Playing */

function startCourse(one) {
  const list = stagesOf(one);
  if (!list.every(Boolean)) return leave();
  tour = { course: one, list, stage: 0, life: GAUGES.course.start, combo: 0, runs: [] };
  startStage();
}

function startStage() {
  run = null;
  picked = tour.list[tour.stage].of;
  openRow(tour.list[tour.stage]);
  if (chart) return void begin(true);
  leave(); // its notes could not be read
}

const stageText = () => `Song ${tour.stage + 1} of ${tour.list.length}`;

// After each song. Goes on to the next one and gives null, or gives the whole course as one play.
function afterStage(one) {
  const lasts = () => Math.max(chart.last, 1);
  tour.runs.push({ ...one, end: lasts() });
  tour.life = one.life;
  tour.combo = one.combo;
  if (!one.dead && tour.stage + 1 < tour.list.length) {
    tour.stage += 1;
    startStage();
    return null;
  }
  const { runs } = tour, sum = (name) => runs.reduce((all, each) => all + each[name], 0), breaks = [];
  let at = 0;
  const moved = (name) => {
    at = 0;
    return runs.flatMap((each) => {
      const from = at;
      at += each.end;
      if (name === "story") breaks.push(at);
      return each[name].map(([time, ...rest]) => [time + from, ...rest]);
    });
  };
  const story = moved("story"), marks = moved("marks");
  return {
    ...one, story, marks, end: at, breaks: breaks.slice(0, -1), errors: runs.flatMap((each) => each.errors), gaps: runs.flatMap((each) => each.gaps),
    counts: one.counts.map((_, i) => runs.reduce((all, each) => all + each.counts[i], 0)),
    ...Object.fromEntries(["points", "early", "late", "empty"].map((name) => [name, sum(name)])),
    best: Math.max(...runs.map((each) => each.best)),
    total: sum("total") + tour.list.slice(runs.length).reduce((all, { each }) => all + each.notes + decode(each).holds.length, 0),
  };
}

// Keep the best result of the course; gives the one from before.
function keepCourse(result, all, clear) {
  const { course: one } = tour, before = one.best?.[wayOf(result.open)], { counts, total } = result;
  const { points } = before && before.points * total > result.points * before.total ? { points: Math.floor(before.points / before.total * total + 1e-9) } : result; // before 0.83 a course had fewer to hit
  one.best = { ...one.best, [wayOf(result.open)]: {
    points, total, combo: Math.min(Math.max(result.best, before?.combo || 0), total), // #RANDOM can change the number of notes
    full: !!all || !!before?.full, ...((all === "perfect" || isPerfect(before)) && { perfect: true }), clear: clear ? 2 : before?.clear || 0, // 2: the color of Normal
    nanoki: betterNanoki(before?.nanoki, { counts, total }),
  } };
  keepCourses();
  return before;
}

/* In a backup */

const courseBackup = () => courses;
// The best results of a course in a backup, without any that cannot be.
function soundBest(best) {
  return Object.fromEntries(["touch", "open", "lr2"].map((judging) => [judging, best?.[judging]])
    .filter(([, one]) => one && isWhole(one.total, 1e6) && one.total && isWhole(one.points, one.total * 2) && isWhole(one.combo, one.total))
    .map(([judging, { points, total, combo, full, perfect, clear, nanoki }]) => [judging, { points, total, combo, full: full === true, ...(full === true && perfect === true && { perfect: true }), clear: clear === 2 ? 2 : 0, nanoki: soundNanoki(nanoki) }]));
}
function restoreCourses(list) {
  const fresh = (Array.isArray(list) ? list : []).filter((one) => isCourse(one) && !courses.some((mine) => mine.id === one.id)).slice(0, 1000);
  courses.push(...fresh.map(({ id, name, level, charts, best }) => ({ id, name: name.slice(0, 60), level: Number(level) || 1, charts, best: soundBest(best) })));
  if (fresh.length) keepCourses();
  return fresh.length;
}
