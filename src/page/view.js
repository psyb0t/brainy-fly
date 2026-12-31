// Play back the recorded flights: the 3D meadow, the fly's eye, and what its brains said.
import { Candles } from "./trading_flight.js";
import { find } from "./canvas.js";
import { Chart } from "./chart.js";
import { EyeCanvas } from "./eye_canvas.js";
import { GpuPanel } from "./gpu_panel.js";
import { Loose } from "./loose_flight.js";
import { Pushed } from "./pushed_flight.js";
import { Recording, unpack } from "./recording.js";
import { Stage } from "./stage.js";

const SHORTCUT_SECONDS = 1;
const LONGEST_FRAME = 0.1;
// After a jump the fly takes its new pose at once, as if this long had passed.
const JUMP_SECONDS = 1;
const FLIGHTS = { loose: Loose, pushed: Pushed, candles: Candles };
// The page shows the flights marked for it and opens on the first of them.
const FIRST = document.querySelector(`[data-pick][data-on="${document.body.dataset.page}"]`).dataset
  .pick;

const player = { time: 0, isPlaying: true, pace: 1, hasJumped: false };
const stage = new Stage(JSON.parse(find("body-data").textContent));
const eye = new EyeCanvas(JSON.parse(find("eye-data").textContent));
const chart = new Chart();
const gpu = new GpuPanel();
const opened = {};
let current = null;

const setPlaying = (isPlaying) => {
  player.isPlaying = isPlaying;
  find("play").textContent = isPlaying ? "Pause" : "Play";
};

const jumpTo = (time) => {
  player.time = Math.min(current.recording.end, Math.max(0, time));
  player.hasJumped = true;
};

const watch = (time) => {
  jumpTo(time);
  setPlaying(true);
};

const pick = async (name) => {
  opened[name] ??= unpack(`${name}-data`).then((saved) => {
    const recording = new Recording(saved);
    return new FLIGHTS[name](recording, watch);
  });
  const flight = await opened[name];
  document.body.dataset.flight = name;
  for (const button of document.querySelectorAll("[data-pick]")) {
    button.setAttribute("aria-pressed", String(button.dataset.pick === name));
  }
  current = flight;
  player.time = 0;
  stage.show(flight.world, flight.turds);
  chart.show(flight.recording, flight);
  find("scrub").max = String(flight.recording.end);
};

const listen = () => {
  for (const button of document.querySelectorAll("[data-pick]")) {
    button.addEventListener("click", () => pick(button.dataset.pick));
  }
  find("play").addEventListener("click", () => setPlaying(!player.isPlaying));
  find("pace").addEventListener("change", ({ target }) => {
    player.pace = Number(target.value);
  });
  find("arrows").addEventListener("change", ({ target }) => {
    eye.hasArrows = target.checked;
  });
  find("scrub").addEventListener("input", ({ target }) => jumpTo(Number(target.value)));
  const canvas = find("chart");
  const choose = ({ offsetX, buttons }) => {
    if (buttons === 1) jumpTo((offsetX / canvas.clientWidth) * current.recording.end);
  };
  canvas.addEventListener("pointerdown", choose);
  canvas.addEventListener("pointermove", choose);
  addEventListener("keydown", (event) => {
    if (event.target.closest("select, input, button")) return;
    const moves = { ArrowLeft: -SHORTCUT_SECONDS, ArrowRight: SHORTCUT_SECONDS };
    if (event.key === " ") setPlaying(!player.isPlaying);
    if (event.key in moves) jumpTo(player.time + moves[event.key]);
    if (event.key === " " || event.key in moves) event.preventDefault();
  });
};

let last = performance.now();
const draw = (now) => {
  const real = Math.min(LONGEST_FRAME, (now - last) / 1000);
  last = now;
  requestAnimationFrame(draw);
  if (!current) return;
  const { recording } = current;
  const passed = player.isPlaying ? real * player.pace : 0;
  player.time = (player.time + passed) % recording.end;
  // A flight in a live world moves the world and puts the fly in it for this moment.
  const recorded = recording.at(player.time);
  const moment = current.place?.(recorded) ?? recorded;
  stage.draw(moment, player.hasJumped ? JUMP_SECONDS : passed, real);
  player.hasJumped = false;
  eye.draw(recording, moment.step);
  chart.draw(player.time);
  current.show(moment);
  gpu.show(recording, recorded.step);
  find("scrub").value = String(player.time);
  find("clock").textContent =
    current.clock?.(moment) ?? `${player.time.toFixed(1)} s of ${recording.length.toFixed(1)} s`;
};

listen();
// The page check reads this.
window.replay = { player, jumpTo, setPlaying, pick, stage };
pick(FIRST);
requestAnimationFrame(draw);
