// Leave flies alone in open meadows with both brains on the GPU, and save one fly step by step.
// Usage: node record_day.js <brain.json> <calibration.json> <near.json> <day.json> <seconds> <first
// seed> <flies> [part switched off: nose or landing].
"use strict";

const { readFileSync, writeFileSync } = require("node:fs");
const { GpuMeter } = require("../gpu/gpu_meter.js");
const { GpuBrain } = require("../eye/eye_gpu.js");
const { OpenMeadow } = require("./places.js");
const wanderer = require("./wanderer.js");
const { WholeBrain } = require("../whole_brain/whole_gpu.js");
const { Eye, TILE, randomFrom } = require("./world.js");

const FLY = "000";
const BYTE = 255;
const FLOW_TOP = 1.5;
const FLOW_STEPS = 127;
const DECIMALS = 1e3;
const REPORT_SECONDS = 5;
const START_SEED = 500;
// What the page plays back per step, in this order.
const TRACKS = {
  x: ({ flight }) => flight.fly.x,
  y: ({ flight }) => flight.fly.y,
  z: ({ flight }) => flight.fly.z,
  heading: ({ flight }) => flight.fly.heading,
  speedRight: ({ flight }) => flight.speed[1],
  speedUp: ({ flight }) => flight.speed[2],
  saidRight: ({ said }) => said[1],
  saidUp: ({ said }) => said[2],
  loom: ({ loom }) => loom,
  hunger: ({ body }) => body.hunger,
  tired: ({ body }) => body.tired,
  bowel: ({ body }) => body.bowel,
  smellLeft: ({ felt }) => felt.smellLeft,
  smellRight: ({ felt }) => felt.smellRight,
  nearLeft: ({ felt }) => felt.nearLeft,
  nearRight: ({ felt }) => felt.nearRight,
  sugar: ({ felt }) => felt.sugar,
  wind: ({ felt }) => felt.wind,
  smellSide: ({ brain }) => brain.smellSide,
  tooStrong: ({ brain }) => brain.tooStrong,
  land: ({ brain }) => brain.land,
  jump: ({ brain }) => brain.jump,
  eat: ({ brain }) => brain.eat,
  commands: ({ brain }) => brain.commands,
  firing: ({ brain }) => brain.firing,
};

const [brainPath, calibrationPath, nearPath, target, seconds, firstSeed, flies, ...without] =
  process.argv.slice(2);
const read = (path) => JSON.parse(readFileSync(path));
const saved = read(brainPath);

const signedByte = (value) =>
  Math.max(-FLOW_STEPS, Math.min(FLOW_STEPS, Math.round((value / FLOW_TOP) * FLOW_STEPS)));
const round = (value) => Math.round(value * DECIMALS) / DECIMALS;

const snapshot = (fly) => ({
  numbers: Object.values(TRACKS).map((track) => round(track(fly))),
  state: fly.isEating ? "eating" : fly.state,
  light: Uint8Array.from(fly.light, (value) => Math.round(value * BYTE)),
  right: Int8Array.from(fly.flow.right, signedByte),
  up: Int8Array.from(fly.flow.up, signedByte),
});

const packed = (steps, name) =>
  Buffer.concat(steps.map((step) => Buffer.from(step[name].buffer))).toString("base64");

// The things the fly got done, and how many kinds of them.
const deeds = ({ events }) => new Set(events.map(({ what, about }) => `${what} ${about}`)).size;

async function main() {
  const eye = new Eye(saved.u, saved.v);
  const shared = { eye, calibration: read(calibrationPath), near: read(nearPath), without };
  const all = Array.from({ length: Number(flies) }, (_, number) => {
    const seed = Number(firstSeed) + number;
    const random = randomFrom(seed + START_SEED);
    const at = { x: random() * TILE, y: random() * TILE, heading: random() * 2 * Math.PI };
    const fly = new wanderer.Wanderer({ ...shared, world: new OpenMeadow(seed), at });
    return Object.assign(fly, { seed, steps: [] });
  });
  const eyes = new GpuBrain(FLY, all.length, eye.columns);
  const whole = new WholeBrain(all.length);
  const meter = new GpuMeter();
  let senses = all.map(() => ({}));
  const total = Math.round(Number(seconds) / wanderer.STEP_SECONDS);
  const begin = performance.now();
  for (let step = 0; step < total; step += 1) {
    // Both brains step at the same time, so the whole brain hears the eyes one step late.
    const [seen, answers] = await Promise.all([
      eyes.step(all.map((fly) => fly.fly())),
      whole.step(senses),
    ]);
    meter.tick();
    senses = all.map((fly, number) => fly.feel(seen[number]));
    all.forEach((fly, number) => {
      fly.act(answers[number]);
      fly.steps.push(snapshot(fly));
    });
    if ((step + 1) % Math.round(REPORT_SECONDS / wanderer.STEP_SECONDS)) continue;
    const took = ((performance.now() - begin) / 1000).toFixed(0);
    console.log(`${all[0].time.toFixed(0)} s flown in ${took} s`);
  }
  eyes.stop();
  whole.stop();
  const gpu = meter.stop();
  for (const { events, seed } of all) {
    const story = events.map(({ time, what, about }) => `${time.toFixed(1)} ${what} ${about}`);
    console.log(`${seed}: ${story.join(", ")}`);
  }
  const kept = all.toSorted((one, other) => deeds(other) - deeds(one))[0];
  const { events, seed, steps, turds } = kept;
  const { EAT_HZ, GO_HZ, JUMP_HZ, LAND_HZ, STEP_SECONDS } = wanderer;
  const day = {
    seed,
    stepSeconds: STEP_SECONDS,
    levels: { land: LAND_HZ, jump: JUMP_HZ, eat: EAT_HZ, commands: GO_HZ },
    flowTop: FLOW_TOP / FLOW_STEPS,
    tracks: Object.keys(TRACKS),
    numbers: steps.map((step) => step.numbers),
    states: steps.map((step) => step.state),
    events,
    turds,
    everyone: all.map((fly) => ({ seed: fly.seed, events: fly.events })),
    light: packed(steps, "light"),
    right: packed(steps, "right"),
    up: packed(steps, "up"),
    gpu,
  };
  writeFileSync(target, JSON.stringify(day));
}

main();
