"use strict";

/* Practice: a part of a chart again and again, also slower. It keeps no results. */

let practice = null; // while practicing: {from, to, speed, round, last}, times in seconds of the song
const parts = { chart: null, first: 0, last: 0, speed: 100, moving: null, wave: null }; // the choice; first and last are measures
const partTimes = () => [chart.bars[parts.first].time, Math.min(chart.bars[parts.last].end, chart.last + .5)];

function openPractice() {
  if (!chart) return;
  if (parts.chart !== chart) { // eight measures from where the chart is busiest
    const { bars } = chart, count = Math.min(8, bars.length);
    let most = -1;
    for (let i = 0; i + count <= bars.length; i += 1) {
      const sum = bars.slice(i, i + count).reduce((all, bar) => all + bar.count, 0) / (bars[i + count - 1].end - bars[i].time);
      if (sum > most) [most, parts.first] = [sum, i];
    }
    Object.assign(parts, { chart, last: parts.first + count - 1, speed: 100 });
  }
  $("practice-name").textContent = `${titleOf(song)} · ${chartLabel(saved, song).name} ${saved.level ?? "?"}`;
  parts.wave = null;
  show("practice");
  showPractice();
}

function closePractice() {
  show(run && practice ? "paused" : "menu");
}

function showPractice() {
  const [from, to] = partTimes(), node = $("practice-wave"), wide = node.clientWidth, tall = node.clientHeight;
  $("practice-part").textContent = `Measures ${parts.first} to ${parts.last} · ${clock(from)} to ${clock(to)} · ${chart.notes.filter((note) => note.time >= from && note.time < to).length} notes`;
  $("practice-speed").replaceChildren(...[50, 60, 70, 80, 90, 100].map((speed) => {
    const button = element("button", "", `${speed}%`);
    button.type = "button";
    button.setAttribute("aria-pressed", String(speed === parts.speed));
    button.addEventListener("click", () => {
      parts.speed = speed;
      showPractice();
    });
    return button;
  }));
  if (!wide) return;
  const end = chart.bars[chart.bars.length - 1].end, bars = Math.floor(wide / 5), x = (time) => time / end * wide;
  parts.wave ||= { end, heights: waveOf(chart, end, bars), g: painter(node, wide, tall, Math.min(devicePixelRatio || 1, 2)) };
  const { g, heights } = parts.wave, [a, b] = [x(from), x(Math.min(chart.bars[parts.last].end, end))];
  g.clearRect(0, 0, wide, tall);
  box(g, a, 0, b - a, tall, INK.key);
  heights.forEach((height, i) => {
    const at = (i + .5) * wide / bars, high = Math.max(2, height * (tall - 24));
    box(g, at - 1.5, (tall - high) / 2, 3, high, "#fff", at >= a && at <= b ? 1 : .3);
  });
  for (const at of [a, b]) box(g, Math.max(0, Math.min(wide - 4, at - 2)), 0, 4, tall, "#fff");
}

{
  const node = $("practice-wave");
  const move = (event) => {
    const { left, width } = node.getBoundingClientRect(), { bars } = chart, end = bars[bars.length - 1].end;
    const time = Math.max(0, Math.min(1, (event.clientX - left) / width)) * end;
    const near = (read) => bars.reduce((best, bar, i) => (Math.abs(read(bar) - time) < Math.abs(read(bars[best]) - time) ? i : best), 0);
    if (!parts.moving) { // the nearer end comes to the finger
      const [from, to] = [bars[parts.first].time, bars[parts.last].end];
      parts.moving = Math.abs(from - time) < Math.abs(to - time) ? "first" : "last";
    }
    if (parts.moving === "first") parts.first = Math.min(parts.last, near((bar) => bar.time));
    else parts.last = Math.max(parts.first, near((bar) => bar.end));
    showPractice();
  };
  node.addEventListener("pointerdown", (event) => {
    node.setPointerCapture(event.pointerId);
    parts.moving = null;
    move(event);
  });
  node.addEventListener("pointermove", (event) => parts.moving && move(event));
  for (const name of ["pointerup", "pointercancel"]) node.addEventListener(name, () => { parts.moving = null; });
  new ResizeObserver(() => {
    parts.wave = null;
    if (screen === "practice") showPractice();
  }).observe(node);
}
$("more-practice").addEventListener("click", openPractice);
$("paused-part").addEventListener("click", openPractice);
$("practice-close").addEventListener("click", closePractice);
$("practice-start").addEventListener("click", () => {
  const [from, to] = partTimes();
  const [first] = chart.times.filter((time) => time >= from && time < to);
  if (first === undefined) {
    $("practice-part").textContent = "There are no notes in this part.";
    return;
  }
  practice = { from, to, speed: parts.speed / 100, round: 1, last: "" };
  begin(true);
});

// The end of a round: how it went, and the next one.
function nextRound() {
  const { points, total, counts } = run, missed = counts[BAD] + counts[MISS];
  practice.last = `${byEx() ? showRate(points, total) : showNanoki(scoreOf(sumOf(counts), total))}${missed ? `, ${missed} missed` : ", none missed"}`;
  practice.round += 1;
  run = newRun();
  run.time = startOfRun();
  startMusic(startOfRun());
  readClock();
}

/* Graphs of a play that is over: the gauge, and how early or late each hit was */

const GRAPH = { left: 34, right: 8, top: 8, foot: 8 };
function graphOn(node, end) {
  const wide = node.clientWidth, tall = node.clientHeight, g = painter(node, wide, tall, Math.min(devicePixelRatio || 1, 2));
  return { g, wide, tall, x: (time) => GRAPH.left + Math.max(0, Math.min(1, time / end)) * (wide - GRAPH.left - GRAPH.right) };
}

function drawGraphs({ story, marks, gauge, within, judging, end, breaks = [], plays }) {
  const large = within[2] * 1000, inks = [COLORS.white, COLORS.yellow, COLORS.green, COLORS.red];
  $("graph-timing").parentNode.hidden = !plays;
  $("graph-timing").parentNode.querySelector("span").textContent = judging ? "Early and late" : "";
  const life = graphOn($("graph-gauge"), end), high = life.tall - GRAPH.top - GRAPH.foot;
  const y = (value) => GRAPH.top + high * (1 - value / 100), { color, last } = GAUGES[gauge];
  for (const value of [0, last ? 50 : ENOUGH, 100]) {
    box(life.g, GRAPH.left, y(value) - .5, life.wide - GRAPH.left - GRAPH.right, 1, "#fff", value === ENOUGH && !last ? .5 : .18);
    if (value < 100 || last || high * (100 - ENOUGH) / 100 > 12) label(life.g, GRAPH.left - 8, y(value) + 4, String(value), 11, COLORS.dim, "right");
  }
  for (const at of breaks) box(life.g, life.x(at) - .5, GRAPH.top, 1, high, "#fff", .35);
  life.g.beginPath();
  story.forEach(([time, value], i) => {
    if (!i) life.g.moveTo(life.x(0), y(value));
    life.g.lineTo(life.x(time), y(value));
  });
  Object.assign(life.g, { strokeStyle: color, lineWidth: 2, lineJoin: "round" });
  life.g.stroke();
  if (!plays) return;
  const hits = graphOn($("graph-timing"), end), middle = GRAPH.top + high / 2, far = high / 2;
  for (const [value, text] of [[-1, "Early"], [0, "0"], [1, "Late"]]) {
    box(hits.g, GRAPH.left, middle + value * far - .5, hits.wide - GRAPH.left - GRAPH.right, 1, "#fff", value ? .18 : .5);
    label(hits.g, GRAPH.left - 6, middle + value * far + 4, text, 11, COLORS.dim, "right");
  }
  for (const at of breaks) box(hits.g, hits.x(at) - .5, GRAPH.top, 1, high, "#fff", .35);
  for (const [time, error, judge, end] of marks) {
    if (end && judge < BAD) continue; // it was held, which has no time
    const at = hits.x(time);
    if (judge === MISS) box(hits.g, at - .5, GRAPH.top + high - 8, 1, 8, COLORS.red, .8);
    else box(hits.g, at - 1.25, middle + Math.max(-1, Math.min(1, error * 1000 / large)) * far - 1.25, 2.5, 2.5, inks[judge], .85);
  }
}
