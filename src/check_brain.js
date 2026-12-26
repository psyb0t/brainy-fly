// Compare brain.js with flyvis itself. Usage: node check_brain.js <brain.json> <answers.json>.
"use strict";

const { readFileSync } = require("node:fs");
const { FlyBrain } = require("./brain.js");

const TOLERANCE = 1e-3;
const TIMED_ROUNDS = 100;

const largestGap = (mine, theirs) =>
  theirs.reduce((gap, value, place) => Math.max(gap, Math.abs(value - mine[place])), 0);

const timed = (work) => {
  const begin = performance.now();
  for (let round = 0; round < TIMED_ROUNDS; round += 1) work();
  return ((performance.now() - begin) / TIMED_ROUNDS).toFixed(2);
};

const [saved, answers] = process.argv.slice(2).map((path) => JSON.parse(readFileSync(path)));
const brain = new FlyBrain(saved);
for (const light of answers.movie) brain.step(light);
const cells = [];
brain.types.forEach((_, type) => {
  for (let column = 0; column < brain.columns; column += 1) {
    if (brain.has(type, column)) cells.push(brain.activity[type * brain.columns + column]);
  }
});
const flow = brain.flow();
const gaps = {
  activity: largestGap(cells, answers.activity),
  right: largestGap(flow.right, answers.flow[0]),
  up: largestGap(flow.up, answers.flow[1]),
};
console.log("cells", cells.length, "connections", brain.connections, "of", answers.connections);
console.log("largest differences from flyvis", gaps);
console.log(
  "ms per step",
  timed(() => brain.step(answers.movie[0])),
);
console.log(
  "ms per motion reading",
  timed(() => brain.flow()),
);

const isSame =
  brain.connections === answers.connections &&
  cells.length === answers.activity.length &&
  Object.values(gaps).every((gap) => gap < TOLERANCE);
if (!isSame) throw new Error("brain.js does not answer like flyvis");
