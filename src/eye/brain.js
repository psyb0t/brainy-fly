// The pretrained fly eye (flyvis), stepped in plain JavaScript from export_brain.py's file.
"use strict";

const { FlowReader } = require("./motion_reader.js");

const BRAIN_STEP_SECONDS = 0.02;
const GREY = 0.5;
const GREY_STEPS = 50;

class FlyBrain {
  constructor(saved) {
    this.columns = saved.u.length;
    this.u = saved.u;
    this.v = saved.v;
    this.types = saved.types;
    this.place = new Map(saved.u.map((u, column) => [`${u},${saved.v[column]}`, column]));
    this.sparse = new Map(
      Object.entries(saved.sparse).map(([name, columns]) => [name, new Set(columns)]),
    );
    const cells = this.types.length * this.columns;
    this.activity = new Float32Array(cells);
    this.firing = new Float32Array(cells);
    this.drive = new Float32Array(cells);
    this.bias = saved.bias;
    this.rate = saved.slowness.map(
      (seconds) => BRAIN_STEP_SECONDS / Math.max(seconds, BRAIN_STEP_SECONDS),
    );
    this.receptors = new Set(saved.receptors.map((name) => this.types.indexOf(name)));
    this.wire(saved.synapses);
    this.reader = new FlowReader(saved, this);
    this.rest();
  }

  // A few cell types have no cell in some columns.
  has(type, column) {
    const some = this.sparse.get(this.types[type]);
    return !some || some.has(column);
  }

  // The same connection repeats over the eye, so each one is a strength and a list of cell pairs.
  wire(synapses) {
    this.connections = 0;
    this.synapses = synapses.map(([source, target, du, dv, strength]) => {
      const from = [];
      const to = [];
      for (let column = 0; column < this.columns; column += 1) {
        const reached = this.place.get(`${this.u[column] + du},${this.v[column] + dv}`);
        if (reached === undefined || !this.has(source, column) || !this.has(target, reached)) {
          continue;
        }
        from.push(source * this.columns + column);
        to.push(target * this.columns + reached);
      }
      this.connections += from.length;
      return { strength, from: Uint16Array.from(from), to: Uint16Array.from(to) };
    });
  }

  // Back to a fly that has looked at plain grey for a second.
  rest() {
    this.types.forEach((_, type) => {
      const start = type * this.columns;
      this.activity.fill(this.bias[type], start, start + this.columns);
    });
    const grey = new Float32Array(this.columns).fill(GREY);
    for (let step = 0; step < GREY_STEPS; step += 1) this.step(grey);
  }

  rectify() {
    const { activity, firing } = this;
    for (let cell = 0; cell < activity.length; cell += 1) {
      firing[cell] = activity[cell] > 0 ? activity[cell] : 0;
    }
  }

  step(light) {
    const { activity, firing, drive, columns } = this;
    this.rectify();
    drive.fill(0);
    for (const { strength, from, to } of this.synapses) {
      for (let pair = 0; pair < from.length; pair += 1) {
        drive[to[pair]] += strength * firing[from[pair]];
      }
    }
    for (let type = 0; type < this.types.length; type += 1) {
      const start = type * columns;
      const isReceptor = this.receptors.has(type);
      for (let column = 0; column < columns; column += 1) {
        const cell = start + column;
        const input = this.bias[type] + drive[cell] + (isReceptor ? light[column] : 0);
        activity[cell] += this.rate[type] * (input - activity[cell]);
      }
    }
  }

  // The motion the fly reports in each column: to the right and up, in the units it was trained on.
  flow() {
    this.rectify();
    return this.reader.read(this.firing);
  }
}

module.exports = { FlyBrain, BRAIN_STEP_SECONDS };
