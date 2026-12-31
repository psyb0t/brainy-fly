// Cut a trading recording down to the bars it kept the eye's pictures for, so the page replays a
// window of a long run. The whole run's money stays in tradedFrom and tradedBars; the trades and
// events of the window stay, with their bars counted on the market as before.
// Usage: node window_trades.js <trades.json> <page trades.json>
"use strict";

const { readFileSync, writeFileSync } = require("node:fs");

const [sourcePath, target] = process.argv.slice(2);
const recording = JSON.parse(readFileSync(sourcePath));

// The GPU readings from the window's first step on, renumbered from it. The last reading before
// the window opens it, so the panel has a value from the first step.
function gpuFrom(gpu, firstStep) {
  if (!gpu) return gpu;
  const kept = gpu.step.flatMap((step, index) => (step >= firstStep ? [index] : []));
  const before = gpu.step.findLastIndex((step) => step < firstStep);
  const indices = before >= 0 && kept[0] !== firstStep ? [before, ...kept] : kept;
  const samples = Object.fromEntries(
    ["watts", "celsius", "busy", "vramMiB", "wattHours"].map((name) => [
      name,
      indices.map((index) => gpu[name][index]),
    ]),
  );
  const step = indices.map((index) => Math.max(0, gpu.step[index] - firstStep));
  return { ...gpu, ...samples, step };
}

function windowed(saved) {
  const { firstBar, stepsPerBar } = saved;
  const shownFrom = saved.shownFrom ?? firstBar;
  const tradedBars = saved.equity.length;
  const cut = shownFrom - firstBar;
  if (cut < 0 || cut >= tradedBars) {
    throw new Error(`shownFrom ${shownFrom} is outside the traded bars from ${firstBar}`);
  }
  const fromBar = (values) => values.slice(cut);
  return {
    ...saved,
    firstBar: shownFrom,
    tradedFrom: firstBar,
    tradedBars,
    levels: fromBar(saved.levels),
    numbers: saved.numbers.slice(cut * stepsPerBar),
    equity: fromBar(saved.equity),
    trades: saved.trades.filter((trade) => trade.entryBar >= shownFrom),
    events: saved.events.filter((event) => event.bar >= shownFrom),
    flies: saved.flies.map((fly) => ({ ...fly, equity: fromBar(fly.equity) })),
    coins: {
      ...saved.coins,
      flips: saved.coins.flips.map((flip) => ({ ...flip, equity: fromBar(flip.equity) })),
    },
    gpu: gpuFrom(saved.gpu, cut * stepsPerBar),
  };
}

writeFileSync(target, JSON.stringify(windowed(recording)));
console.log(
  `${target}: bars ${recording.shownFrom ?? recording.firstBar} to ${recording.market.time.length}`,
);
