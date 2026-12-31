// Turn what the fly's motion cells report into how the fly itself moves, and warn of big things.
"use strict";

// Columns looking at least this far below the horizon see the ground, whose distance is known.
const GROUND_DEGREES = 10;
const TINY_SECONDS = 1e-4;
// The three ways to move, in this order: ahead, to the right, up. Speeds are in heights per second.
const MOVES = [
  [1, 0, 0],
  [0, -1, 0],
  [0, 0, 1],
];
// The looming check watches four arms around the flight direction, in columns.
const ARM_LENGTH = 5;
const ARM_HALF_WIDTH = 2;
const ARMS = [
  { name: "left", outward: "a", inward: "b", along: (right) => -right, across: (_, up) => up },
  { name: "right", outward: "b", inward: "a", along: (right) => right, across: (_, up) => up },
  { name: "up", outward: "c", inward: "d", along: (_, up) => up, across: (right) => right },
  { name: "down", outward: "d", inward: "c", along: (_, up) => -up, across: (right) => right },
];

// Solve a small set of linear equations by elimination. rights has one column per answer wanted.
function solve(matrix, rights) {
  const size = matrix.length;
  const rows = matrix.map((row, number) => [...row, ...rights[number]]);
  for (let pivot = 0; pivot < size; pivot += 1) {
    let best = pivot;
    for (let row = pivot + 1; row < size; row += 1) {
      if (Math.abs(rows[row][pivot]) > Math.abs(rows[best][pivot])) best = row;
    }
    [rows[pivot], rows[best]] = [rows[best], rows[pivot]];
    const lead = rows[pivot][pivot];
    if (lead === 0) throw new Error("the equations have no single answer");
    rows[pivot] = rows[pivot].map((value) => value / lead);
    for (let row = 0; row < size; row += 1) {
      if (row === pivot) continue;
      const factor = rows[row][pivot];
      rows[row] = rows[row].map((value, place) => value - factor * rows[pivot][place]);
    }
  }
  return rows.map((row) => row.slice(size));
}

// Least squares: the weights that best turn each input row into its output row.
function fit(inputs, outputs) {
  const size = inputs[0].length;
  const square = Array.from({ length: size }, () => Array(size).fill(0));
  const mixed = Array.from({ length: size }, () => Array(outputs[0].length).fill(0));
  inputs.forEach((input, number) => {
    for (let row = 0; row < size; row += 1) {
      for (let place = 0; place < size; place += 1) square[row][place] += input[row] * input[place];
      outputs[number].forEach((value, place) => {
        mixed[row][place] += input[row] * value;
      });
    }
  });
  return solve(square, mixed);
}

class Senses {
  // landOn is world.js's map from a direction to a place on the eye.
  constructor(eye, brain, landOn) {
    this.brain = brain;
    this.ground = [];
    eye.middle.forEach((ray, column) => {
      if (ray[2] < -Math.sin((GROUND_DEGREES * Math.PI) / 180)) this.ground.push(column);
    });
    this.patterns = MOVES.map((move) => this.patternOf(eye, move, landOn));
    const inputs = this.patterns[0].map((_, place) =>
      this.patterns.map((pattern) => pattern[place]),
    );
    const square = MOVES.map((_, row) =>
      MOVES.map((__, place) => inputs.reduce((sum, input) => sum + input[row] * input[place], 0)),
    );
    this.readers = solve(
      square,
      MOVES.map((_, row) => inputs.map((input) => input[row])),
    );
    this.arms = ARMS.map((arm) => this.armOf(eye, arm));
  }

  // How the ground would slide over the eye during one kind of flight: right then up, per column.
  patternOf(eye, move, landOn) {
    const slide = [];
    for (const column of this.ground) {
      const ray = eye.middle[column];
      const reach = 1 / -ray[2];
      const [right, up] = landOn(ray.map((part, axis) => part * reach - move[axis] * TINY_SECONDS));
      slide.push((right - eye.right[column]) / TINY_SECONDS, (up - eye.up[column]) / TINY_SECONDS);
    }
    return slide;
  }

  armOf(eye, { outward, inward, along, across }) {
    const columns = [];
    eye.right.forEach((right, column) => {
      const far = along(right, eye.up[column]);
      const aside = Math.abs(across(right, eye.up[column]));
      if (far > 0.5 && far <= ARM_LENGTH && aside <= ARM_HALF_WIDTH) columns.push(column);
    });
    const startOf = (name) => this.brain.types.indexOf(name) * this.brain.columns;
    return {
      columns,
      outward: [startOf(`T4${outward}`), startOf(`T5${outward}`)],
      inward: [startOf(`T4${inward}`), startOf(`T5${inward}`)],
    };
  }

  // The least squares match of the reported motion to the three kinds of flight, uncorrected.
  match(flow) {
    return this.readers.map((reader) =>
      this.ground.reduce(
        (sum, column, place) =>
          sum + reader[2 * place] * flow.right[column] + reader[2 * place + 1] * flow.up[column],
        0,
      ),
    );
  }

  // Outward minus inward motion in each arm. Call after brain.flow(), which refreshes the firing.
  spread() {
    const { firing } = this.brain;
    const mean = (starts, columns) =>
      starts.reduce(
        (sum, start) => sum + columns.reduce((part, column) => part + firing[start + column], 0),
        0,
      ) / columns.length;
    return this.arms.map(
      ({ columns, outward, inward }) => mean(outward, columns) - mean(inward, columns),
    );
  }
}

if (typeof module !== "undefined") module.exports = { Senses, fit, MOVES };
