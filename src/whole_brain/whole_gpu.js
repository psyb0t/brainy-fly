// Talk to whole_brain.py: how hard each sense is driven goes in, what the whole brain does comes out.
"use strict";

const { DATA, GpuServer } = require("../gpu/gpu_server.js");

const WIRING = `${DATA}/wiring`;

// The same order as INPUTS and OUTPUTS in whole_brain.py.
const INPUTS = [
  "smellLeft",
  "smellRight",
  "nearLeft",
  "nearRight",
  "sudden",
  "sugar",
  "bitter",
  "wind",
];
const OUTPUTS = [
  "smellSide",
  "smellStrength",
  "tooStrong",
  "nearSide",
  "land",
  "jump",
  "eat",
  "commands",
  "firing",
];

class WholeBrain extends GpuServer {
  constructor(flies) {
    super({
      script: "whole_brain/whole_brain.py",
      args: [`${WIRING}/calmed.npz`, `${WIRING}/groups.npz`, `${WIRING}/readout.npz`, flies],
      answers: flies * OUTPUTS.length,
    });
  }

  // One step for every fly. senses holds one object with INPUTS in Hz per fly.
  async step(senses) {
    const drives = Float32Array.from(
      senses.flatMap((felt) => INPUTS.map((name) => Math.max(0, felt[name] ?? 0))),
    );
    const answer = await this.ask(drives);
    return senses.map((_, fly) =>
      Object.fromEntries(
        OUTPUTS.map((name, place) => [name, answer[fly * OUTPUTS.length + place]]),
      ),
    );
  }
}

module.exports = { WholeBrain };
