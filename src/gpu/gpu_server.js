// Run a brain script on the GPU and trade 32-bit floats with it, one step at a time.
"use strict";

const { spawn } = require("node:child_process");
const { resolve } = require("node:path");

const PYTHON = process.env.PYTHON ?? "python";
// Brain scripts are named by their path under src/.
const SRC = resolve(__dirname, "..");
// Where make keeps everything it downloads and builds.
const DATA = resolve(SRC, "../data");
const FLOAT_BYTES = 4;

class GpuServer {
  // answers is how many numbers come back per step.
  constructor({ script, args, answers }) {
    this.script = script;
    this.wanted = answers * FLOAT_BYTES;
    this.pieces = [];
    this.received = 0;
    this.process = spawn(PYTHON, ["-u", resolve(SRC, script), ...args.map(String)], {
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
      stdio: ["pipe", "pipe", "inherit"],
    });
    this.process.stdout.on("data", (piece) => this.receive(piece));
    this.process.on("exit", (code) => {
      this.refuse?.(new Error(`${script} stopped with exit code ${code}`));
    });
  }

  receive(piece) {
    this.pieces.push(piece);
    this.received += piece.length;
    if (this.received < this.wanted) return;
    const bytes = Buffer.concat(this.pieces);
    this.pieces = [];
    this.received = 0;
    this.settle(new Float32Array(new Uint8Array(bytes).buffer));
  }

  ask(numbers) {
    return new Promise((settle, refuse) => {
      this.settle = settle;
      this.refuse = refuse;
      this.process.stdin.write(Buffer.from(numbers.buffer));
    });
  }

  stop() {
    this.refuse = null;
    this.process.stdin.end();
  }
}

module.exports = { DATA, GpuServer };
