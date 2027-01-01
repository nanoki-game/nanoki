"use strict";

// Finds the two offsets from taps. First the player taps to clicks without seeing anything: the taps are late by the
// sound and the touch. Then to falling notes without sound: late by the screen and the touch. What the second gives is
// the touch offset, and the difference is how much later the sound is than the picture, the music offset.
const BEAT = .8, LEAD = 4, COUNTED = 12, FEWEST = 8; // seconds, and numbers of beats
const EARLIEST = -.25;     // a tap belongs to the beat that it follows by this much up to .55 seconds
const MOST_UNEVEN = .045;  // half of the taps must be this near to the middle one
const STEPS = [
  { title: "Tap to the clicks", help: "Listen, and tap anywhere on each click. The first four are to find the beat." },
  { title: "Tap to the notes", help: "No sound now. Tap when a note reaches the red line. The first four are to find the beat." },
];
let test = null; // { step, taps, clicks, running, middles, found }

function openCalibration() {
  test = { step: 0, taps: new Map(), clicks: [], running: false, middles: [], found: null };
  show("calibrate");
  showStep();
}

function showStep(problem = "") {
  const { step, running, found } = test, { title, help } = STEPS[step] || {};
  $("cal-step").textContent = found ? "" : `${step + 1} of ${STEPS.length}`;
  $("cal-title").textContent = found ? "Offsets found" : title;
  $("cal-help").textContent = found ? "Try a song with them. You can still change them in Settings, under Sound." : problem || help;
  $("cal-found").hidden = !found;
  if (found) {
    $("cal-found").replaceChildren(...pairs(["music", "touch"].map((id) => [SETTINGS.find((s) => s.id === id).name,
      set[id] === found[id] ? `${set[id]} ms` : `${set[id]} → ${found[id]} ms`])));
  }
  $("cal-dots").hidden = !!found;
  $("cal-view").hidden = !running || step !== 1;
  $("cal-go").hidden = running;
  $("cal-go").textContent = found ? "Use these" : problem ? "Try again" : "Start";
  $("cal-again").hidden = !found;
  $("cal-close").textContent = running ? "Stop" : "Cancel";
  showDots();
}

function showDots() {
  $("cal-dots").replaceChildren(...Array.from({ length: COUNTED }, (_, i) => element("i", test.taps.has(LEAD + i) ? "on" : "")));
}

// The beat that is heard at a time of the page's clock, without the offsets that are being looked for.
const testTime = (ms) => ms / 1000 + gap - latency - startAt + (sounds?.live ? LIMITER : 0); // not songTime(), which goes slower in Practice

async function startStep() {
  const mine = test;
  await audio.resume();
  if (test !== mine || mine.running) return;
  mine.taps.clear();
  mine.running = true;
  gap = null;
  startFrom = 0;
  startAt = audio.currentTime + .3;
  if (!mine.step) {
    const volume = new GainNode(audio, { gain: .5 });
    volume.connect(audio.destination); // straight out, whatever the volumes in Settings are
    for (let i = 0; i < LEAD + COUNTED; i += 1) {
      const at = startAt + i * BEAT, click = new OscillatorNode(audio, { frequency: i < LEAD ? 900 : 1400 }), shape = new GainNode(audio, { gain: 0 });
      shape.gain.setValueAtTime(1, at);
      shape.gain.exponentialRampToValueAtTime(.001, at + .05);
      click.connect(shape).connect(volume);
      click.start(at);
      click.stop(at + .06);
      mine.clicks.push(click);
    }
  }
  showStep();
  if (mine.step) mine.view = painter($("cal-view"), $("cal-view").clientWidth, $("cal-view").clientHeight, Math.min(devicePixelRatio || 1, 2), { alpha: false });
  requestAnimationFrame(watchStep);
}

function watchStep() {
  if (!test?.running) return;
  readClock();
  const time = testTime(performance.now());
  if (test.step) drawTest(time);
  if (time > (LEAD + COUNTED - 1) * BEAT + .65) endStep(); else requestAnimationFrame(watchStep);
}

function drawTest(time) {
  const p = test.view, { clientWidth: wide, clientHeight: tall } = $("cal-view"), at = tall - 40, note = 14;
  box(p, 0, 0, wide, tall, INK.field);
  for (let i = 0; i < LEAD + COUNTED; i += 1) {
    const y = at - (i * BEAT - time) / BEAT * at;
    if (y > 0 && y <= at + 1) box(p, 4, y - note, wide - 8, note, i < LEAD ? COLORS.dim : COLORS.white);
  }
  box(p, 0, at, wide, 3, COLORS.red);
}

function tapTest(ms) {
  if (!test?.running || gap === null) return;
  const time = testTime(ms), beat = Math.floor((time - EARLIEST) / BEAT);
  if (beat < LEAD || beat >= LEAD + COUNTED || test.taps.has(beat)) return;
  test.taps.set(beat, time - beat * BEAT);
  showDots();
}

const middleOf = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

function stopStep() {
  if (!test) return;
  test.running = false;
  for (const click of test.clicks) click.stop();
  test.clicks = [];
}

function endStep() {
  stopStep();
  const taps = [...test.taps.values()], middle = middleOf(taps);
  if (taps.length < FEWEST) return showStep(`Only ${taps.length} of ${COUNTED} beats were tapped.`);
  if (middleOf(taps.map((tap) => Math.abs(tap - middle))) > MOST_UNEVEN) return showStep("The taps were too uneven to tell. Tap on each beat, not between them.");
  test.middles[test.step] = middle;
  test.step += 1;
  test.taps.clear();
  if (test.step === STEPS.length) {
    const [heard, seen] = test.middles;
    const fit = (id, seconds) => {
      const { min, max, step } = SETTINGS.find((s) => s.id === id);
      return Math.max(min, Math.min(max, Math.round(seconds * 1000 / step) * step)) || 0;
    };
    test.found = { music: fit("music", heard - seen), touch: fit("touch", seen) };
  }
  showStep();
}

function closeCalibration() {
  stopStep();
  test = null;
  show("options");
}

// The app went to the background, or a call took the sound: the step starts anew.
function breakCalibration() {
  if (!test?.running) return;
  stopStep();
  test.taps.clear();
  showStep("That was interrupted.");
}

$("cal-go").addEventListener("click", () => {
  if (!test.found) return startStep();
  for (const [id, value] of Object.entries(test.found)) change(id, value);
  closeCalibration();
});
$("cal-again").addEventListener("click", openCalibration);
$("cal-close").addEventListener("click", closeCalibration);
$("calibrate").addEventListener("pointerdown", (event) => event.target.closest("button") || tapTest(event.timeStamp));
$("calibrate").addEventListener("touchstart", (event) => {
  if (event.cancelable && !event.target.closest("button")) event.preventDefault(); // no zoom from quick taps
}, { passive: false });
addEventListener("keydown", (event) => {
  if (!test?.running || event.repeat || event.code !== "Space") return;
  event.preventDefault();
  tapTest(event.timeStamp);
});
