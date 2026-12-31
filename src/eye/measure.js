// Fly one meadow at random speeds and through the ball throws, and save what the fly reported.
// Usage: node measure.js <brain.json> <seed> <seconds> <rows.json>.
"use strict";

const { readFileSync, writeFileSync } = require("node:fs");
const { BRAIN_STEP_SECONDS, FlyBrain } = require("./brain.js");
const { BALL_SECONDS, Flight, HIGHEST, LOWEST, ballAhead } = require("../meadow/flight.js");
const { Senses } = require("./senses.js");
const { Eye, World, landOn, randomFrom } = require("../meadow/world.js");

const HOLD_SECONDS = 0.7;
const SETTLE_SECONDS = 0.8;
const AFTER_SECONDS = 0.2;
const CRUISE = 0.7;
const FASTEST = [1.6, 1.4, 1.3];
const THROWS = {
  "dark ball": { ball: {} },
  "dark ball while cruising": { ball: {}, wanted: [CRUISE, 0, 0] },
  "bright ball": { ball: { shade: 0.98 } },
  "ball leaving": { ball: { leaving: true } },
  "ball passing": { ball: { aside: 4 } },
  "standing still": {},
  cruising: { wanted: [CRUISE, 0, 0] },
  rising: { wanted: [CRUISE, 0, 1.2] },
  sinking: { wanted: [CRUISE, 0, -1.2] },
  "blown right": { wanted: [CRUISE, 1.2, 0] },
  "rushing ahead": { wanted: [1.6, 0, 0] },
};

const [brainPath, seedText, secondsText, target] = process.argv.slice(2);
const seed = Number(seedText);
const random = randomFrom(seed * 7919);
const saved = JSON.parse(readFileSync(brainPath));
const world = new World(seed);
const eye = new Eye(saved.u, saved.v);
const brain = new FlyBrain(saved);
const senses = new Senses(eye, brain, landOn);

const look = (flight, balls) => {
  brain.step(eye.look(world, flight.fly, balls));
  const matched = senses.match(brain.flow());
  return { speed: [...flight.speed], matched, arms: senses.spread() };
};

const somewhere = () => ({ x: random() * 40, y: random() * 40 });

function wander(seconds) {
  const flight = new Flight(somewhere());
  brain.rest();
  const rows = [];
  let wanted = [0, 0, 0];
  const hold = Math.round(HOLD_SECONDS / BRAIN_STEP_SECONDS);
  for (let step = 0; step < seconds / BRAIN_STEP_SECONDS; step += 1) {
    if (step % hold === 0) {
      wanted = FASTEST.map((most, axis) => most * (axis === 0 ? random() : 2 * random() - 1));
      const expected = flight.fly.z * Math.exp(wanted[2] * HOLD_SECONDS);
      if (expected > HIGHEST || expected < LOWEST) wanted[2] = -wanted[2];
    }
    flight.move(wanted, BRAIN_STEP_SECONDS);
    rows.push(look(flight));
  }
  return rows;
}

function throwAt({ ball, wanted = [0, 0, 0] }) {
  const flight = new Flight(somewhere());
  brain.rest();
  const rows = [];
  const steps = (SETTLE_SECONDS + BALL_SECONDS + AFTER_SECONDS) / BRAIN_STEP_SECONDS;
  for (let step = 0; step < steps; step += 1) {
    const since = step * BRAIN_STEP_SECONDS - SETTLE_SECONDS;
    // The flight changes when the ball is thrown, and a ball that leaves is there from the start.
    flight.move(since >= 0 ? wanted : [wanted[0] && CRUISE, 0, 0], BRAIN_STEP_SECONDS);
    const isThere = ball && (since >= 0 || ball.leaving);
    const balls = isThere ? [ballAhead(flight.fly, Math.max(since, 0), ball)] : [];
    rows.push({ since, ...look(flight, balls) });
  }
  return rows;
}

const throws = Object.fromEntries(
  Object.entries(THROWS).map(([name, plan]) => [name, throwAt(plan)]),
);
writeFileSync(target, JSON.stringify({ seed, wander: wander(Number(secondsText)), throws }));
