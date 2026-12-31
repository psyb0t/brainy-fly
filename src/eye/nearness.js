// How near things in front of the fly are: the truth from the world, and what its motion cells say.
"use strict";

const { COLUMN_RADIANS } = require("../meadow/world.js");

const COLUMN_DEGREES = (COLUMN_RADIANS * 180) / Math.PI;
// The part of the eye that is watched, around the flight direction.
const WIDEST_DEGREES = 45;
const LOWEST_DEGREES = -55;
const HIGHEST_DEGREES = 15;
const MIDDLE_COLUMNS = 0.5;
const SIDES = [-1, 1];
const RAYS_PER_COLUMN = 7;
const NEAR_SMOOTH = 0.12;

// The watched columns on the left and on the right.
const windowsOf = (eye) =>
  SIDES.map((side) =>
    eye.right.flatMap((right, column) => {
      const up = eye.up[column] * COLUMN_DEGREES;
      const isWatched =
        right * side > MIDDLE_COLUMNS &&
        right * side * COLUMN_DEGREES < WIDEST_DEGREES &&
        up > LOWEST_DEGREES &&
        up < HIGHEST_DEGREES;
      return isWatched ? [column] : [];
    }),
  );

// Mean closeness beyond that of bare ground, in units of one over the flying height. Call after
// eye.look(), which leaves the distance of everything seen in eye.depth.
const trueNearness = (eye, windows, fly) =>
  windows.map((columns) => {
    const total = columns.reduce((sum, column) => {
      const ground = Math.max(0, -eye.middle[column][2]);
      return sum + Math.max(0, fly.z / eye.depth[column * RAYS_PER_COLUMN] - ground);
    }, 0);
    return total / columns.length;
  });

class Nearness {
  // learned is fit_near.py's file.
  constructor({ offsets, weights }) {
    this.offsets = offsets;
    this.weights = weights.map((row) => Float32Array.from(row));
    this.felt = new Float32Array(weights[0].length);
  }

  read(firing) {
    const { felt, offsets, weights } = this;
    for (let cell = 0; cell < felt.length; cell += 1) {
      felt[cell] += NEAR_SMOOTH * (Math.max(0, firing[cell]) - felt[cell]);
    }
    return weights.map((row, side) => {
      let sum = offsets[side];
      for (let cell = 0; cell < felt.length; cell += 1) sum += row[cell] * Math.sqrt(felt[cell]);
      return sum;
    });
  }
}

module.exports = { NEAR_SMOOTH, Nearness, trueNearness, windowsOf };
