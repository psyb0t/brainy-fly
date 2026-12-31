// The flight in which the fly is left alone: what its brain cells say, what its body needs, and what
// came of it.
import { COLORS, find, make } from "./canvas.js";
import { OpenMeadow } from "../meadow/places.js";

const RUN_UP_SECONDS = 1.2;
const SHIT_SECONDS = 1.4;
const SMELL_FROM_HZ = 8;
const SIDE_FROM_HZ = 6;
const TOO_STRONG_HZ = 50;
const SLEEPY = 0.35;
const SMELL_TOP = 90;
const NEAR_TOP = 80;
const LAND_TOP = 180;
const EAT_TOP = 30;
const JUMP_TOP = 120;
const GO_TOP = 3000;
const SUGAR_TOP = 100;
const WIND_TOP = 40;
const HUNDRED = 100;

// level names the brain cells' level in the recording above which the body follows.
const GAUGES = {
  brain: [
    { name: "land on that", track: "land", top: LAND_TOP, level: "land" },
    { name: "eat", track: "eat", top: EAT_TOP, level: "eat" },
    { name: "jump away", track: "jump", top: JUMP_TOP, level: "jump" },
    { name: "get moving", track: "commands", top: GO_TOP, level: "commands" },
  ],
  body: [
    { name: "hungry", track: "hunger", top: 1 },
    { name: "tired", track: "tired", top: 1 },
    { name: "needs a shit", track: "bowel", top: 1 },
  ],
  senses: [
    { name: "smell, left", track: "smellLeft", top: SMELL_TOP },
    { name: "smell, right", track: "smellRight", top: SMELL_TOP },
    { name: "close thing, left", track: "nearLeft", top: NEAR_TOP },
    { name: "close thing, right", track: "nearRight", top: NEAR_TOP },
    { name: "sugar underfoot", track: "sugar", top: SUGAR_TOP },
    { name: "breeze", track: "wind", top: WIND_TOP },
  ],
};

const one = (title, track, high, color, level) => ({
  title,
  low: 0,
  high,
  level,
  lines: [{ track, color }],
});

export class Loose {
  constructor(recording, jumpTo) {
    this.recording = recording;
    const { events, levels, seed, turds } = recording.saved;
    this.world = new OpenMeadow(seed);
    this.turds = turds;
    this.bands = this.stops();
    this.rows = [
      one("hungry", "hunger", 1, COLORS.seen),
      one("tired", "tired", 1, COLORS.seen),
      one("needs a shit", "bowel", 1, COLORS.seen),
      one("wants to land", "land", LAND_TOP, COLORS.said, levels.land),
      one("wants to eat", "eat", EAT_TOP, COLORS.said, levels.eat),
      one("wants to get moving", "commands", GO_TOP, COLORS.said, levels.commands),
    ];
    this.fills = Object.entries(GAUGES).flatMap(([id, gauges]) => this.gauges(id, gauges));
    this.buttons = events.map((event) => this.event(event, jumpTo));
    find("deeds").replaceChildren(...this.buttons);
  }

  // When the fly stood on something.
  stops() {
    const { states, stepSeconds } = this.recording.saved;
    const isDown = (state) => state === "standing" || state === "eating";
    const stops = [];
    states.forEach((state, step) => {
      if (!isDown(state)) return;
      const to = (step + 1) * stepSeconds;
      if (step && isDown(states[step - 1])) stops.at(-1).to = to;
      else stops.push({ from: step * stepSeconds, to });
    });
    return stops;
  }

  gauges(id, gauges) {
    const { levels } = this.recording.saved;
    const rows = gauges.map((gauge) => {
      const row = make("div", "gauge");
      const track = make("b", "");
      const fill = make("i", "");
      track.append(fill);
      if (gauge.level) {
        const mark = make("u", "");
        mark.style.left = `${(levels[gauge.level] / gauge.top) * HUNDRED}%`;
        track.append(mark);
      }
      row.append(make("span", "", gauge.name), track);
      return { ...gauge, row, fill };
    });
    find(id).replaceChildren(...rows.map(({ row }) => row));
    return rows;
  }

  event({ time, what, about }, jumpTo) {
    const button = make("button", "tryout");
    button.append(
      make("span", "mark", "▸"),
      make("span", "name", this.sentence(what, about)),
      make("span", "score", `${time.toFixed(1)} s`),
    );
    button.addEventListener("click", () => jumpTo(time - RUN_UP_SECONDS));
    return button;
  }

  sentence(what, about) {
    const sentences = {
      landed: `landed on ${about}`,
      ate: `ate from ${about}`,
      shat: `took a shit on ${about}`,
      left: `took off from ${about}`,
      jumped: `jumped, ${about}`,
    };
    return sentences[what];
  }

  // The fly's state in words, from its brain's cells and its body.
  words(moment) {
    const { state, time, smellSide, tooStrong, tired } = moment;
    const smell = Math.max(moment.smellLeft, moment.smellRight);
    const isShitting = this.turds.some(
      (turd) => time >= turd.time - SHIT_SECONDS / 2 && time < turd.time + SHIT_SECONDS / 2,
    );
    if (isShitting) return "taking a shit";
    if (state === "eating") return "mmm, food";
    if (state === "landing") return "I want to sit on that";
    if (state === "leaving") return "I'm out";
    if (state === "standing") return tired > SLEEPY ? "need a rest" : "just sitting here";
    if (smell < SMELL_FROM_HZ) return "just looking around";
    if (tooStrong > TOO_STRONG_HZ) return "that stinks, get away";
    if (Math.abs(smellSide) < SIDE_FROM_HZ) return "I smell something";
    return smellSide > 0 ? "I smell food, to the right" : "I smell food, to the left";
  }

  show(moment) {
    find("doing").textContent = `${Math.round(moment.firing)} of its 138,639 brain cells fired now`;
    find("saying").textContent = this.words(moment);
    for (const { fill, track, top, level, row } of this.fills) {
      const value = moment[track];
      fill.style.width = `${Math.min(1, Math.max(0, value / top)) * HUNDRED}%`;
      if (level) row.classList.toggle("now", value >= this.recording.saved.levels[level]);
    }
    const last = this.recording.saved.events.findLastIndex(({ time }) => time <= moment.time);
    this.buttons.forEach((button, number) => button.classList.toggle("now", number === last));
  }
}
