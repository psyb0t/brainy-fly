// Talk to gpu_brain.py: brightness in, motion and firing out, step by step.
"use strict";

const { GpuServer } = require("../gpu/gpu_server.js");

const MOTION_CELLS = ["T4a", "T4b", "T4c", "T4d", "T5a", "T5b", "T5c", "T5d"];
const FLOWS = 2;

class GpuBrain extends GpuServer {
  constructor(fly, flies, columns) {
    const perFly = (FLOWS + MOTION_CELLS.length) * columns;
    super({ script: "eye/gpu_brain.py", args: [fly, flies], answers: perFly * flies });
    this.flies = flies;
    this.columns = columns;
    this.perFly = perFly;
  }

  // One step for every fly. lights holds one brightness array per fly.
  async step(lights) {
    const picture = new Float32Array(this.flies * this.columns);
    lights.forEach((light, fly) => picture.set(light, fly * this.columns));
    const answer = await this.ask(picture);
    return lights.map((_, fly) => {
      const first = fly * this.perFly;
      const part = (from, to) =>
        answer.subarray(first + from * this.columns, first + to * this.columns);
      return {
        flow: { right: part(0, 1), up: part(1, FLOWS) },
        firing: part(FLOWS, FLOWS + MOTION_CELLS.length),
      };
    });
  }
}

module.exports = { GpuBrain, MOTION_CELLS };
