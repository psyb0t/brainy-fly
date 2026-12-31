// Fly past places at random and save what the motion cells fire next to how near things really are.
// Usage: node record_near.js <brain.json> <first seed> <rows.bin>. Each row holds the smoothed
// firing of every motion cell and then the true nearness on the left and on the right.
"use strict";

const { readFileSync, writeFileSync } = require("node:fs");
const { Flight } = require("../meadow/flight.js");
const { GpuBrain } = require("./eye_gpu.js");
const { NEAR_SMOOTH, trueNearness, windowsOf } = require("./nearness.js");
const { OpenMeadow } = require("../meadow/places.js");
const { Eye, randomFrom } = require("../meadow/world.js");

const FLY = "000";
const MEADOWS = 8;
const FLIES_EACH = 2;
const STEP_SECONDS = 0.02;
const PASS_SECONDS = 3;
const PASSES_EACH = 3;
const SAVE_EVERY = 5;
const SETTLE_STEPS = 20;
const CLEARANCE = 0.3;
const TURN_SEED = 77;

const saved = JSON.parse(readFileSync(process.argv[2]));
const firstSeed = Number(process.argv[3]);

// A random flight past one of the places.
const nextPass = (world, random) => {
  const between = (low, high) => low + random() * (high - low);
  const place = world.places[Math.floor(random() * world.places.length)];
  const heading = between(0, 2 * Math.PI);
  const [back, aside] = [between(2.5, 6), between(-1.6, 1.6)];
  const flight = new Flight({
    x: place.x - Math.cos(heading) * back - Math.sin(heading) * aside,
    y: place.y - Math.sin(heading) * back + Math.cos(heading) * aside,
    z: between(1.7, 2.5),
    heading,
  });
  const wanted = [between(0.6, 1.4), between(-0.3, 0.3), between(-0.12, 0.12)];
  return { flight, wanted };
};

const fliesOf = (seed) => {
  const world = new OpenMeadow(seed);
  const random = randomFrom(seed + TURN_SEED);
  return Array.from({ length: FLIES_EACH }, () => ({ world, random }));
};

async function main() {
  const eye = new Eye(saved.u, saved.v);
  const windows = windowsOf(eye);
  const flies = Array.from({ length: MEADOWS }, (_, number) => fliesOf(firstSeed + number)).flat();
  const brain = new GpuBrain(FLY, flies.length, eye.columns);
  const rows = [];
  const passSteps = Math.round(PASS_SECONDS / STEP_SECONDS);
  for (let step = 0; step < PASSES_EACH * passSteps; step += 1) {
    const passStep = step % passSteps;
    if (passStep === 0) flies.forEach((one) => Object.assign(one, nextPass(one.world, one.random)));
    const truths = [];
    const heard = await brain.step(
      flies.map(({ flight, wanted, world }) => {
        flight.move(wanted, STEP_SECONDS);
        const { fly } = flight;
        fly.z = Math.max(fly.z, world.surface(fly).height + CLEARANCE);
        const light = eye.look(world, fly);
        truths.push(trueNearness(eye, windows, fly));
        return light;
      }),
    );
    flies.forEach((pass, number) => {
      const { firing } = heard[number];
      pass.felt ??= new Float32Array(firing.length);
      firing.forEach((value, cell) => {
        pass.felt[cell] += NEAR_SMOOTH * (value - pass.felt[cell]);
      });
      if (passStep < SETTLE_STEPS || step % SAVE_EVERY) return;
      rows.push(Buffer.from(Float32Array.of(...pass.felt, ...truths[number]).buffer));
    });
  }
  brain.stop();
  writeFileSync(process.argv[4], Buffer.concat(rows));
  console.log(rows.length, "rows");
}

main();
