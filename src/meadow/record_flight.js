// Fly the same tryouts through many meadows at once with the brain on the GPU, and save one flight
// step by step together with every flight's answers.
// Usage: node record_flight.js <brain.json> <brain-check.json> <calibration.json> <flight.json>.
"use strict";

const { readFileSync, writeFileSync } = require("node:fs");
const { GpuMeter } = require("../gpu/gpu_meter.js");
const { GpuBrain } = require("../eye/eye_gpu.js");
const { BRAIN_STEP_SECONDS, CLEAR_MOTION, LOOM_LEVEL, Pilot, TRYOUTS } = require("./pilot.js");
const { Eye } = require("./world.js");

const FLY = "000";
const FIRST_SEED = 21;
const MEADOWS = 20;
const LEAD_IN_SECONDS = 2;
const BETWEEN_SECONDS = 2;
const SAME_WITHIN = 1e-3;
const BYTE = 255;
// Motion per column is kept as signed bytes, with this value as the largest.
const FLOW_TOP = 1.5;
const FLOW_STEPS = 127;

const [saved, answers, calibration] = process.argv
  .slice(2, 5)
  .map((path) => JSON.parse(readFileSync(path)));
const target = process.argv[5];

const round = (value) => Math.round(value * 1e4) / 1e4;

async function checkBrain() {
  const brain = new GpuBrain(FLY, 1, saved.u.length);
  let answer;
  for (const light of answers.movie) [answer] = await brain.step([light]);
  brain.stop();
  const gap = ["right", "up"].reduce(
    (most, way, row) =>
      answers.flow[row].reduce(
        (part, value, column) => Math.max(part, Math.abs(value - answer.flow[way][column])),
        most,
      ),
    0,
  );
  console.log("largest difference between the GPU's steps and a whole movie", gap);
  if (gap > SAME_WITHIN) throw new Error("the stepped GPU brain does not answer like flyvis");
}

const signedByte = (value) =>
  Math.max(-FLOW_STEPS, Math.min(FLOW_STEPS, Math.round((value / FLOW_TOP) * FLOW_STEPS)));

const snapshot = (pilot) => {
  const { ball, event, fallUntil, flight, flow, jumpUntil, light, loom, said, time } = pilot;
  const { x, y, z } = flight.fly;
  return {
    numbers: [x, y, z, ...flight.speed, said[1], said[2], loom].map(round),
    ball: ball && [ball.x, ball.y, ball.z, ball.shade].map(round),
    tryout: event ? TRYOUTS.indexOf(event.tryout) : -1,
    state: (time < fallUntil && "falling") || (time < jumpUntil && "jumping") || "flying",
    light: Uint8Array.from(light, (value) => Math.round(value * BYTE)),
    right: Int8Array.from(flow.right, signedByte),
    up: Int8Array.from(flow.up, signedByte),
  };
};

const packed = (steps, name) =>
  Buffer.concat(steps.map((step) => Buffer.from(step[name].buffer))).toString("base64");

async function flyAll() {
  const eye = new Eye(saved.u, saved.v);
  const pilots = Array.from(
    { length: MEADOWS },
    (_, number) => new Pilot(eye, calibration, FIRST_SEED + number),
  );
  const flights = pilots.map((_, number) => ({
    seed: FIRST_SEED + number,
    steps: [],
    verdicts: [],
    next: 0,
    beginAt: LEAD_IN_SECONDS,
  }));
  const brain = new GpuBrain(FLY, MEADOWS, eye.columns);
  const meter = new GpuMeter();
  const isDone = (flight) =>
    flight.verdicts.length === TRYOUTS.length && pilots[0].time >= flight.beginAt;
  while (!flights.every(isDone)) {
    pilots.forEach((pilot, number) => {
      const flight = flights[number];
      if (pilot.event || pilot.time < flight.beginAt || flight.next === TRYOUTS.length) return;
      pilot.begin(TRYOUTS[flight.next]);
      flight.next += 1;
    });
    const heard = await brain.step(pilots.map((pilot) => pilot.fly()));
    meter.tick();
    pilots.forEach((pilot, number) => {
      const verdict = pilot.hear(heard[number]);
      flights[number].steps.push(snapshot(pilot));
      if (!verdict) return;
      flights[number].verdicts.push(verdict);
      flights[number].beginAt = pilot.time + BETWEEN_SECONDS;
    });
  }
  brain.stop();
  return { flights, gpu: meter.stop() };
}

// The flight whose number of right answers is in the middle, so the page shows an ordinary one.
const ordinary = (flights) => {
  const right = ({ verdicts }) => verdicts.filter(({ expect, said }) => expect === said).length;
  return flights.toSorted((one, other) => right(one) - right(other))[flights.length >> 1];
};

async function main() {
  await checkBrain();
  const begin = performance.now();
  const { flights, gpu } = await flyAll();
  const { seed, steps, verdicts } = ordinary(flights);
  const took = (performance.now() - begin) / 1000;
  console.log(`${MEADOWS} flights of ${steps.length} steps in ${took.toFixed(0)} s, kept ${seed}`);
  const scores = TRYOUTS.map(({ name, expect }, number) => {
    const all = flights.map((flight) => flight.verdicts[number]);
    const said = {};
    for (const verdict of all) said[verdict.said] = (said[verdict.said] ?? 0) + 1;
    const hits = all.filter(({ wasHit }) => wasHit).length;
    return { name, expect, right: said[expect] ?? 0, of: all.length, said, hits };
  });
  scores.forEach((score) => console.log(JSON.stringify(score)));
  const flight = {
    fly: FLY,
    seed,
    stepSeconds: BRAIN_STEP_SECONDS,
    clearMotion: CLEAR_MOTION,
    loomLevel: LOOM_LEVEL,
    flowTop: FLOW_TOP / FLOW_STEPS,
    u: saved.u,
    v: saved.v,
    verdicts,
    scores,
    numbers: steps.map((step) => step.numbers),
    balls: steps.map((step) => step.ball),
    tryouts: steps.map((step) => step.tryout),
    states: steps.map((step) => step.state),
    light: packed(steps, "light"),
    right: packed(steps, "right"),
    up: packed(steps, "up"),
    gpu,
  };
  writeFileSync(target, JSON.stringify(flight));
}

main();
