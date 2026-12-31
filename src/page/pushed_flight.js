// The flight in which the fly gets pushed around: its feelings, its plans and the tryouts.
import { COLORS, find, make, sizeCanvas } from "./canvas.js";
import { World } from "../meadow/world.js";

const CHART_TOP = 1.9;
const LOOM_TOP = 0.2;
// Start a tryout this long before it happens.
const RUN_UP_SECONDS = 0.6;
const WORDS = {
  up: "I'm going up",
  down: "I'm going down",
  left: "I'm sliding left",
  right: "I'm sliding right",
  ball: "BIG THING, JUMP!",
  calm: "all calm",
  hit: "OW",
};
const PLANS = {
  up: "push down",
  down: "climb",
  left: "steer right",
  right: "steer left",
  ball: "jump away!",
  calm: "keep going straight",
  hit: "nothing, it's falling",
};
// The same steering and jump as pilot.js.
const STEERING = 0.7;
const JUMP = [3, 6];
const DIAL_TOP = 1.4;
const DIAL_EDGE = 14;
const LEAST_ARROW = 0.06;

const drawDial = (pen, { middle, level, reach, height }) => {
  pen.strokeStyle = COLORS.line;
  pen.lineWidth = 1.5;
  pen.beginPath();
  pen.arc(middle, level, reach, 0, 2 * Math.PI);
  pen.moveTo(middle - reach, level);
  pen.lineTo(middle + reach, level);
  pen.moveTo(middle, level - reach);
  pen.lineTo(middle, level + reach);
  pen.stroke();
  pen.fillStyle = COLORS.faint;
  pen.font = "10px system-ui, sans-serif";
  pen.textAlign = "center";
  pen.fillText("up", middle, 9);
  pen.fillText("down", middle, height - 2);
};

const drawArrow = (pen, { middle, level, reach }, [right, up], color) => {
  const size = Math.hypot(right, up);
  if (size < LEAST_ARROW) return;
  const long = Math.min(1, size / DIAL_TOP) * reach;
  const [x, y] = [middle + (right / size) * long, level - (up / size) * long];
  pen.strokeStyle = color;
  pen.fillStyle = color;
  pen.lineWidth = 4;
  pen.lineCap = "round";
  pen.beginPath();
  pen.moveTo(middle, level);
  pen.lineTo(x, y);
  pen.stroke();
  pen.beginPath();
  pen.arc(x, y, 6, 0, 2 * Math.PI);
  pen.fill();
};

export class Pushed {
  constructor(recording, jumpTo) {
    this.recording = recording;
    const { loomLevel, scores, seed, stepSeconds, tryouts, verdicts } = recording.saved;
    this.world = new World(seed);
    this.turds = [];
    this.bands = verdicts.map(({ since }, number) => ({
      from: since,
      to: (tryouts.lastIndexOf(number) + 1) * stepSeconds,
    }));
    const real = COLORS.seen;
    const said = COLORS.said;
    const drift = { low: -CHART_TOP, high: CHART_TOP };
    const lines = (one, other) => [
      { track: one, color: real },
      { track: other, color: said },
    ];
    this.rows = [
      { title: "up", foot: "down", ...drift, lines: lines("speedUp", "saidUp") },
      { title: "right", foot: "left", ...drift, lines: lines("speedRight", "saidRight") },
      {
        title: "big thing",
        low: 0,
        high: LOOM_TOP,
        level: loomLevel,
        lines: [{ track: "loom", color: said }],
      },
    ];
    this.buttons = verdicts.map((verdict, number) => this.tryout(verdict, scores[number], jumpTo));
    find("tryouts").replaceChildren(...this.buttons);
  }

  tryout({ name, expect, said, since, wasHit }, { right, of }, jumpTo) {
    const isRight = said === expect;
    const words = said === "ball" ? "saw it coming" : `said ${said}`;
    const button = make("button", "tryout");
    button.append(
      make("span", `mark ${isRight ? "good" : "bad"}`, isRight ? "✓" : "✗"),
      make("span", "name", name),
      make("span", "answer", wasHit ? `${words}, got hit` : words),
      make("span", "score", `${right} of ${of}`),
    );
    button.addEventListener("click", () => jumpTo(since - RUN_UP_SECONDS));
    return button;
  }

  feelingAt({ loom, saidRight, saidUp, state }) {
    const { clearMotion, loomLevel } = this.recording.saved;
    if (state === "falling") return "hit";
    if (loom >= loomLevel || state === "jumping") return "ball";
    if (Math.max(Math.abs(saidRight), Math.abs(saidUp)) < clearMotion) return "calm";
    if (Math.abs(saidRight) > Math.abs(saidUp)) return saidRight > 0 ? "right" : "left";
    return saidUp > 0 ? "up" : "down";
  }

  show(moment) {
    const feeling = this.feelingAt(moment);
    this.drawMind(feeling, moment);
    find("doing").textContent = this.recording.saved.verdicts[moment.tryout]?.name ?? "just flying";
    find("saying").textContent = WORDS[feeling];
    find("feels").textContent = WORDS[feeling];
    find("plans").textContent = PLANS[feeling];
    const fear = Math.min(1, moment.loom / this.recording.saved.loomLevel);
    find("fear").style.width = `${fear * 100}%`;
    this.buttons.forEach((button, number) =>
      button.classList.toggle("now", number === moment.tryout),
    );
  }

  // The dial seen from behind the fly: the drift its brain reports, and the way it steers.
  drawMind(feeling, { saidRight, saidUp, speedRight }) {
    const canvas = find("mind");
    const { width, height, scale } = sizeCanvas(canvas);
    const pen = canvas.getContext("2d");
    const dial = { middle: width / 2, level: height / 2, reach: width / 2 - DIAL_EDGE, height };
    pen.setTransform(scale, 0, 0, scale, 0, 0);
    pen.clearRect(0, 0, width, height);
    drawDial(pen, dial);
    if (feeling === "hit") return;
    if (feeling === "ball") {
      drawArrow(pen, dial, [Math.sign(speedRight) * JUMP[0], JUMP[1]], COLORS.plan);
      return;
    }
    const felt = [saidRight, saidUp];
    const plan = felt.map((value) => -STEERING * value);
    drawArrow(pen, dial, felt, COLORS.said);
    drawArrow(pen, dial, plan, COLORS.plan);
  }
}
