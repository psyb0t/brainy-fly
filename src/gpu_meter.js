// Watch the GPU while the brains run: power, temperature, how busy it is and its memory, read from
// nvidia-smi a few times a second. Each reading is tagged with the recorded step it came in on, so
// the page can show what the GPU was doing at any moment of the replay.
"use strict";

const { spawn } = require("node:child_process");

const SAMPLE_MS = 500;
const QUERY = ["power.draw", "temperature.gpu", "utilization.gpu", "memory.used", "memory.total"];
const NAME_QUERY = "name";
// The brains run on the first CUDA device, which is card 0 of the ones the container sees.
const CARD = 0;
const SECONDS_PER_HOUR = 3600;
const MS_PER_SECOND = 1000;
const WATT_HOUR_DECIMALS = 4;
const WATT_DECIMALS = 1;
// nvidia-smi prints this for a reading the card does not report, such as power on some laptops.
const NOT_REPORTED = "[N/A]";

const reading = (text) => (text.trim() === NOT_REPORTED ? null : Number(text));
const round = (value, decimals) => (value === null ? null : Number(value.toFixed(decimals)));

class GpuMeter {
  constructor() {
    this.step = 0;
    this.samples = { step: [], watts: [], celsius: [], busy: [], vramMiB: [], wattHours: [] };
    this.vramTotalMiB = null;
    this.name = null;
    this.energy = 0;
    this.lastAt = null;
    this.rest = "";
    const query = [...QUERY, NAME_QUERY].join(",");
    this.process = spawn(
      "nvidia-smi",
      [
        `--id=${CARD}`,
        `--query-gpu=${query}`,
        "--format=csv,noheader,nounits",
        `-lms=${SAMPLE_MS}`,
      ],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    this.process.on("error", (error) => {
      throw new Error(`nvidia-smi could not start: ${error.message}`);
    });
    this.process.stdout.setEncoding("utf8");
    this.process.stdout.on("data", (text) => this.receive(text));
  }

  // The recorder calls this once for every step it keeps.
  tick() {
    this.step += 1;
  }

  receive(text) {
    const lines = (this.rest + text).split("\n");
    this.rest = lines.pop();
    for (const line of lines) {
      if (line.trim()) this.add(line.split(","));
    }
  }

  add(fields) {
    const [watts, celsius, busy, vramMiB, vramTotalMiB] = fields
      .slice(0, QUERY.length)
      .map(reading);
    this.name ??= fields.at(-1).trim();
    this.vramTotalMiB = vramTotalMiB;
    const now = performance.now();
    if (this.lastAt !== null && watts !== null) {
      this.energy += (watts * (now - this.lastAt)) / MS_PER_SECOND / SECONDS_PER_HOUR;
    }
    this.lastAt = now;
    const { samples } = this;
    samples.step.push(this.step);
    samples.watts.push(round(watts, WATT_DECIMALS));
    samples.celsius.push(celsius);
    samples.busy.push(busy);
    samples.vramMiB.push(vramMiB);
    samples.wattHours.push(round(this.energy, WATT_HOUR_DECIMALS));
  }

  // Stop reading and give back what was read, for the recording's gpu field.
  stop() {
    this.process.kill();
    if (this.samples.step.length === 0) throw new Error("nvidia-smi gave no GPU readings");
    return {
      name: this.name,
      sampleMs: SAMPLE_MS,
      vramTotalMiB: this.vramTotalMiB,
      ...this.samples,
    };
  }
}

module.exports = { GpuMeter };
