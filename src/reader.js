// The small network trained together with the fly to turn its cells into motion per column.
"use strict";

const { KERNEL_BASE64 } = require("./kernel.generated.js");

// PyTorch's guard against dividing by a spread of zero.
const SPREAD_GUARD = 1e-5;
const SOFTPLUS_LINEAR_FROM = 20;
const FLOAT_BYTES = 4;
// AssemblyScript keeps its own data at the start of the memory.
const FIRST_FLOAT = 65536 / FLOAT_BYTES;
const CELL_LAYERS = 34;
const HIDDEN_LAYERS = 8;
const ANSWER_LAYERS = 3;

const softplus = (value) => (value > SOFTPLUS_LINEAR_FROM ? value : Math.log1p(Math.exp(value)));

const loadKernel = () => {
  const bytes = Uint8Array.from(atob(KERNEL_BASE64), (letter) => letter.charCodeAt(0));
  return new WebAssembly.Instance(new WebAssembly.Module(bytes), {}).exports;
};

class FlowReader {
  constructor(saved, brain) {
    const weights = saved.decoder;
    this.starts = saved.read.map((name) => brain.types.indexOf(name) * brain.columns);
    this.layOut(brain, saved.reach);
    this.cellWeights = weights["base.0.weight"];
    this.cellBias = weights["base.0.bias"];
    this.mean = weights["base.1.running_mean"];
    this.scale = weights["base.1.running_var"].map(
      (spread, channel) => weights["base.1.weight"][channel] / Math.sqrt(spread + SPREAD_GUARD),
    );
    this.shift = weights["base.1.bias"];
    this.motionWeights = weights["decoder.0.weight"];
    this.motionBias = weights["decoder.0.bias"];
  }

  // The original lays the hexagonal eye on a square grid. The grid's empty corners still reach the
  // second filter through the first one's bias, so they are kept. A border of zeros is the padding,
  // wide enough on the right for the kernel's four cells at a time.
  layOut(brain, reach) {
    const lowU = Math.min(...brain.u);
    const lowV = Math.min(...brain.v);
    this.side = Math.max(...brain.u) - lowU + 1;
    this.reach = reach;
    this.wide = this.side + 2 * reach + 3;
    this.corner = reach * this.wide + reach;
    this.spots = Int32Array.from(
      brain.u,
      (u, column) => (u - lowU) * this.wide + brain.v[column] - lowV + this.corner,
    );
    this.kernel = loadKernel();
    const floats = new Float32Array(this.kernel.memory.buffer);
    const size = this.wide * (this.side + 2 * reach);
    let next = FIRST_FLOAT;
    const layers = (count) =>
      Array.from({ length: count }, () => {
        const layer = { start: next, grid: floats.subarray(next, next + size) };
        next += size;
        return layer;
      });
    this.cells = layers(CELL_LAYERS);
    this.hidden = layers(HIDDEN_LAYERS);
    this.answer = layers(ANSWER_LAYERS);
  }

  // Run change over the square of every layer and put zeros back around it.
  overSquare(grid, change) {
    const { corner, reach, side, wide } = this;
    for (let row = 0; row < side; row += 1) {
      const first = corner + row * wide;
      for (let spot = first; spot < first + side; spot += 1) grid[spot] = change(grid[spot]);
      grid.fill(0, first + side, first + wide - reach);
    }
  }

  // One convolution from the source layers into the target layers.
  filter(sources, weights, bias, targets) {
    const { corner, reach, side, wide } = this;
    targets.forEach(({ start, grid }, channel) => {
      this.overSquare(grid, () => bias[channel]);
      const output = (start + corner) * FLOAT_BYTES;
      sources.forEach((source, number) => {
        const kernel = weights[channel][number];
        for (let du = 0; du < kernel.length; du += 1) {
          for (let dv = 0; dv < kernel.length; dv += 1) {
            if (kernel[du][dv] === 0) continue;
            const from = source.start + corner + (du - reach) * wide + dv - reach;
            this.kernel.addTap(output, from * FLOAT_BYTES, kernel[du][dv], wide, side);
          }
        }
      });
    });
  }

  read(firing) {
    const { spots } = this;
    this.starts.forEach((start, layer) => {
      const { grid } = this.cells[layer];
      for (let column = 0; column < spots.length; column += 1) {
        grid[spots[column]] = firing[start + column];
      }
    });
    this.filter(this.cells, this.cellWeights, this.cellBias, this.hidden);
    this.hidden.forEach(({ grid }, channel) =>
      this.overSquare(grid, (value) =>
        softplus((value - this.mean[channel]) * this.scale[channel] + this.shift[channel]),
      ),
    );
    this.filter(this.hidden, this.motionWeights, this.motionBias, this.answer);
    const [right, up, size] = this.answer.map(({ grid }) => grid);
    const perColumn = (grid) =>
      Float32Array.from(spots, (spot) => grid[spot] / (softplus(size[spot]) + 1));
    return { right: perColumn(right), up: perColumn(up) };
  }
}

module.exports = { FlowReader };
