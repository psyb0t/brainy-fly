// Fit the readings on some meadows and score them on others.
// Usage: node fit_calibration.js <calibration.json> <meadows to learn from> <rows.json>...
"use strict";

const { readFileSync, writeFileSync } = require("node:fs");
const { fit } = require("./senses.js");

const NAMES = ["ahead", "right", "up"];
const SMOOTH = 0.18;
const DELAYS = [0, 2, 4, 6];
const SKIP_STEPS = 25;
const CLEAR_SPEED = 0.4;

const [target, learnText, ...paths] = process.argv.slice(2);
const runs = paths.map((path) => JSON.parse(readFileSync(path)));
const learn = runs.slice(0, Number(learnText));
const test = runs.slice(Number(learnText));

const smooth = (rows) => {
  const state = Array(rows[0].length).fill(0);
  return rows.map((row) =>
    row.map((value, place) => {
      state[place] += SMOOTH * (value - state[place]);
      return state[place];
    }),
  );
};

// Pairs of smoothed report and the speeds a few steps before it.
const pairs = (some, delay) =>
  some.flatMap(({ wander }) => {
    const matched = smooth(wander.map((row) => row.matched));
    const speeds = smooth(wander.map((row) => row.speed));
    return matched
      .map((row, step) => ({ input: [...row, 1], truth: speeds[step - delay] }))
      .slice(SKIP_STEPS + delay);
  });

const apply = (weights, input) =>
  NAMES.map((_, place) => input.reduce((sum, value, row) => sum + value * weights[row][place], 0));

const variance = (values) => {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
};

let best;
for (const delay of DELAYS) {
  const learned = pairs(learn, delay);
  const weights = fit(
    learned.map(({ input }) => input),
    learned.map(({ truth }) => truth),
  );
  const scored = pairs(test, delay).map(({ input, truth }) => ({
    said: apply(weights, input),
    truth,
  }));
  const scores = NAMES.map((name, place) => {
    const truths = scored.map(({ truth }) => truth[place]);
    const misses = scored.map(({ said, truth }) => said[place] - truth[place]);
    const clear = scored.filter(({ truth }) => Math.abs(truth[place]) > CLEAR_SPEED);
    const right = clear.filter(({ said, truth }) => said[place] * truth[place] > 0).length;
    const explained = 1 - variance(misses) / variance(truths);
    return `${name} R2 ${explained.toFixed(2)} side ${((100 * right) / clear.length).toFixed(0)}%`;
  });
  console.log("delay", delay, scores.join("  "));
  const total = pairs(learn, delay).reduce(
    (sum, { input, truth }) =>
      sum +
      apply(weights, input).reduce((part, said, place) => part + (said - truth[place]) ** 2, 0),
    0,
  );
  if (!best || total / learned.length < best.miss)
    best = { delay, weights, miss: total / learned.length };
}
console.log("weights", best);

const stillLevels = learn
  .flatMap(({ throws }) => throws["standing still"].slice(SKIP_STEPS))
  .reduce(
    (sum, { arms }, _, all) => arms.map((arm, place) => sum[place] + arm / all.length),
    [0, 0, 0, 0],
  );
for (const name of Object.keys(runs[0].throws)) {
  const peaks = runs.map(({ throws }) =>
    Math.max(
      ...smooth(throws[name].map(({ arms }) => arms.map((arm, place) => arm - stillLevels[place])))
        .filter((_, step) => throws[name][step].since > 0)
        .map((arms) => Math.min(...arms)),
    ),
  );
  console.log(name.padEnd(26), peaks.map((peak) => peak.toFixed(3)).join(" "));
}
writeFileSync(target, JSON.stringify({ weights: best.weights, smooth: SMOOTH, stillLevels }));
