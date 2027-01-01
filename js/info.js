"use strict";

/* Everything about the chosen song and chart, and what can be done with the song: opened from beside its title. */


function fact(name, value, wide) {
  const item = element("div", wide ? "wide" : "");
  item.append(element("dt", "", name), original("dd", "", String(value)));
  return item;
}

function openInfo() {
  if (!row) return;
  show("info");
  showInfo();
}

async function showInfo() {
  const mine = row, { of, each } = mine;
  $("info-title").textContent = titleOf(of);
  $("info-artist").textContent = [artistOf(of, each), of.genre || each.genre].filter(Boolean).join(" · ");
  $("info-chart").className = mine.tone;
  $("info-chart").replaceChildren(original("span", "", `${mine.name} ${each.level ?? "?"}`));
  // Every button keeps its place, and one that cannot be used says why.
  const offer = (id, can, text) => {
    $(id).disabled = !can;
    $(id).lastChild.textContent = text;
  };
  const chosen = (times) => (times[of.id] === undefined ? "Automatic" : clock(times[of.id]));
  let shown = false; // whether the picture in song select is there
  const draw = (sizes, rules, filmed, folder, theirs) => {
    const size = (kind) => (sizes ? sizes[kind] ? inMB(sizes[kind]) : "None" : "–");
    $("info-song").replaceChildren(fact("Size", size("total")), fact("Sounds", size("sound")),
      fact("Video", sizes && !sizes.video && of.film === NO_VIDEO ? "Deleted" : size("video")), fact("Pictures", size("picture")));
    const scratches = ready ? chart.notes.filter((note) => lanes[note.lane].scratch).length : "–";
    const seconds = ready ? Math.max(chart.last - chart.times[0], 1) : 1;
    $("info-facts").replaceChildren(
      fact("Notes", each.notes), fact("Long notes", ready ? chart.holds.length || "None" : "–"), fact("Scratch", scratches), fact("Keys", each.keys),
      fact("Length", ready ? clock(chart.last) : "–"), fact("BPM", formatRange(each.bpmMin, each.bpmMax)),
      fact("Notes per second", ready ? (each.notes / seconds).toFixed(1) : "–"), fact("At the busiest", ready ? chart.peak : "–"),
      fact("TOTAL", rules ? rules.total ?? "Not given" : "–"),
      fact("File", each.file.split("/").pop() + (each.random ? " · #RANDOM" : ""), true),
      ...folder ? [fact("Folder", folder.slice(folder.indexOf(":") + 1), true)] : []);
    offer("info-preview", ready && each.audio, each.audio ? chosen(previewTimes) : "No sounds");
    offer("info-adjust", canCut(of), canCut(of) ? cuts[of.id] === undefined ? "Automatic" : "Chosen" : of.pictures?.banner ? "Has its own" : "No picture");
    const cut = shown && isCutOff();
    offer("info-place", cut, !shown ? "" : cut ? places[of.id] === undefined ? "Automatic" : "Chosen" : pictureUrl ? "Shown whole" : "No picture");
    offer("info-frame", ready && filmed, !sizes ? "" : filmed ? chosen(frameTimes) : "No video");
    const film = sureButton("Delete video", deleteVideo);
    film.disabled = !sizes?.video || theirs; // a video in the player's own folder stays
    $("info-film").replaceChildren(film);
  };
  $("info-news").textContent = "";
  draw();
  try {
    await pictureReady;
    shown = true;
    const pack = await packOf(of.id), [events, , bytes] = await eventsOf(of, each);
    if (row === mine) draw(sizesOf(pack), rulesOf(bytes), of.film === 1 && events.some((one) => one.path), pack.folder, !!pack.folder && !pack.own);
  } catch (error) {
    console.error(error);
    if (row === mine) $("info-news").textContent = "The files of this song could not be read.";
  }
}

async function deleteVideo() {
  const { of } = row, end = $("info-delete");
  for (const button of $("info-acts").querySelectorAll("button")) button.disabled = true;
  $("info-news").textContent = "Deleting…";
  let problem = "";
  try {
    await dropVideo(of.id, of);
    await readAgain();
  } catch (error) {
    console.error(error);
    problem = "The video could not be deleted.";
  }
  end.disabled = false;
  if (screen !== "info") return;
  showInfo();
  $("info-news").textContent = problem;
}

$("info-button").addEventListener("click", openInfo);
$("info-back").addEventListener("click", goBack);
$("info-delete").addEventListener("click", async () => {
  const { of } = row, tell = (text) => { $("delete-text").textContent = `${titleOf(of)} is removed from ${text}. Its best results are kept.`; };
  tell("this device");
  show("delete");
  const { folder, own } = await packOf(of.id), place = folder?.slice(folder.indexOf(":") + 1);
  if (folder && screen === "delete") tell(own ? `this device, with its files in ${place}` : `the list. Its files stay in ${place}`);
});
