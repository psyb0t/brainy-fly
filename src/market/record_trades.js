// Let flies trade the candle field with both brains on the GPU, next to coin-flip traders that use
// the same book, and save the fly with the middle result step by step. The eye's pictures, most of
// the recording, are kept only for the last <shown bars> traded bars, or for all of them with 0.
// Usage: node record_trades.js <brain.json> <calibration.json> <near.json> <market.json>
// <trades.json> <flies> <coin flips> <first seed> [shown bars]
"use strict";

const { readFileSync, writeFileSync } = require("node:fs");
const { GpuMeter } = require("../gpu/gpu_meter.js");
const { Book } = require("./book.js");
const { CandleField, STEPS_PER_BAR } = require("./candle_field.js");
const { GpuBrain } = require("../eye/eye_gpu.js");
const { STEP_SECONDS, Trader } = require("./trader.js");
const { WholeBrain } = require("../whole_brain/whole_gpu.js");
const { Eye, randomFrom } = require("../meadow/world.js");

const FLY = "000";
const BYTE = 255;
const FLOW_TOP = 1.5;
const FLOW_STEPS = 127;
const DECIMALS = 1e3;
const MONEY_DECIMALS = 1e2;
const REPORT_BARS = 24;
// Coin flips draw from seeds past the flies' own.
const COIN_SEED = 9000;
const SIDES = ["long", "short"];
// What the page plays back per step, in this order.
const TRACKS = {
  price: ({ field }) => field.now.price,
  loom: ({ trader }) => trader.loom,
  smellLeft: ({ trader }) => trader.felt.smellLeft,
  smellRight: ({ trader }) => trader.felt.smellRight,
  nearLeft: ({ trader }) => trader.felt.nearLeft,
  nearRight: ({ trader }) => trader.felt.nearRight,
  sudden: ({ trader }) => trader.felt.sudden,
  sugar: ({ trader }) => trader.felt.sugar,
  bitter: ({ trader }) => trader.felt.bitter,
  wind: ({ trader }) => trader.felt.wind,
  smellSide: ({ trader }) => trader.brain.smellSide,
  land: ({ trader }) => trader.brain.land,
  jump: ({ trader }) => trader.brain.jump,
  commands: ({ trader }) => trader.brain.commands,
  firing: ({ trader }) => trader.brain.firing,
};

const [
  brainPath,
  calibrationPath,
  nearPath,
  marketPath,
  target,
  flies,
  coins,
  firstSeed,
  shownBars = "0",
] = process.argv.slice(2);
const read = (path) => JSON.parse(readFileSync(path));

const signedByte = (value) =>
  Math.max(-FLOW_STEPS, Math.min(FLOW_STEPS, Math.round((value / FLOW_TOP) * FLOW_STEPS)));
const round = (value, decimals = DECIMALS) => Math.round((value ?? 0) * decimals) / decimals;
const packed = (steps) =>
  Buffer.concat(steps.map((step) => Buffer.from(step.buffer))).toString("base64");
const median = (values) =>
  values.toSorted((one, other) => one - other)[Math.floor(values.length / 2)];

// A trader that enters at random with the given chance on every bar it is flat, on a random side,
// and lets the book's stop, target and time stop take it out.
function flipCoins(market, chance, seed) {
  const random = randomFrom(seed);
  const book = new Book(market);
  const equity = [];
  for (let bar = market.firstTrading; bar < market.time.length; bar += 1) {
    const isEntering = !book.position && bar < market.time.length - 1 && random() < chance;
    book.startBar(bar, { enter: isEntering ? SIDES[Math.floor(random() * SIDES.length)] : null });
    equity.push(round(book.equityAt(bar), MONEY_DECIMALS));
  }
  book.finish(market.time.length - 1);
  equity[equity.length - 1] = round(book.equity, MONEY_DECIMALS);
  return { seed, equity, trades: book.trades.length, stoppedOut: book.stoppedOut };
}

// What a stop out left, for the log: when, at what margin level and with what money.
function stopOutLine(book) {
  const { stoppedOut } = book;
  if (!stoppedOut) return "";
  const when = new Date(book.market.time[stoppedOut.bar] * 1000).toISOString();
  return (
    `, stopped out at ${when} at a margin level of ${stoppedOut.marginLevel.toFixed(2)}% ` +
    `with ${stoppedOut.left.toFixed(2)} left`
  );
}

async function main() {
  const saved = read(brainPath);
  const market = read(marketPath);
  const eye = new Eye(saved.u, saved.v);
  const field = new CandleField(market);
  const shared = { eye, calibration: read(calibrationPath), near: read(nearPath), market };
  const traders = Array.from({ length: Number(flies) }, (_, number) => {
    const seed = Number(firstSeed) + number;
    return Object.assign(new Trader({ ...shared, seed }), { equity: [], flatBars: 0, numbers: [] });
  });
  // Every fly sees the same chart, so one eye brain serves them all.
  const eyes = new GpuBrain(FLY, 1, eye.columns);
  const whole = new WholeBrain(traders.length);
  const meter = new GpuMeter();
  const shown = { light: [], right: [], up: [] };
  const shownFrom =
    Number(shownBars) > 0
      ? Math.max(market.firstTrading, market.time.length - Number(shownBars))
      : market.firstTrading;
  let senses = traders.map(() => ({}));
  const begin = performance.now();
  for (let bar = 0; bar < market.time.length; bar += 1) {
    for (let step = 0; step < STEPS_PER_BAR; step += 1) {
      const progress = step / STEPS_PER_BAR;
      traders.forEach((trader) => trader.at(bar, progress));
      field.show(bar, progress);
      const light = eye.look(field, field.flyAt(bar, progress));
      // Both brains step at the same time, so the whole brain hears the eye one step late.
      const [seen, answers] = await Promise.all([eyes.step([light]), whole.step(senses)]);
      senses = traders.map((trader) => trader.feel(seen[0], field.now.price));
      traders.forEach((trader, number) => trader.act(answers[number]));
      if (bar < market.firstTrading) continue;
      meter.tick();
      traders.forEach((trader) => {
        trader.numbers.push(Object.values(TRACKS).map((track) => round(track({ field, trader }))));
      });
      if (bar < shownFrom) continue;
      shown.light.push(Uint8Array.from(light, (value) => Math.round(value * BYTE)));
      shown.right.push(Int8Array.from(seen[0].flow.right, signedByte));
      shown.up.push(Int8Array.from(seen[0].flow.up, signedByte));
    }
    if (bar >= market.firstTrading) {
      traders.forEach((trader) => {
        trader.equity.push(round(trader.book.equityAt(bar), MONEY_DECIMALS));
        if (!trader.book.position) trader.flatBars += 1;
      });
    }
    if ((bar + 1) % REPORT_BARS) continue;
    const took = ((performance.now() - begin) / 1000).toFixed(0);
    console.log(`${bar + 1} of ${market.time.length} bars in ${took} s`);
  }
  eyes.stop();
  whole.stop();
  const gpu = meter.stop();
  traders.forEach((trader) => {
    trader.finish();
    trader.equity[trader.equity.length - 1] = round(trader.book.equity, MONEY_DECIMALS);
  });
  const tradeCount = traders.reduce((sum, trader) => sum + trader.book.trades.length, 0);
  const flatCount = traders.reduce((sum, trader) => sum + trader.flatBars, 0);
  // The coin flips trade about as often as the flies did.
  const chance = flatCount > 0 ? tradeCount / flatCount : 0;
  const flips = Array.from({ length: Number(coins) }, (_, number) =>
    flipCoins(market, chance, COIN_SEED + number),
  );
  const finals = traders.map((trader) => trader.book.equity);
  const kept = traders.find((trader) => trader.book.equity === median(finals));
  for (const trader of traders) {
    const { trades, equity: money, refused } = trader.book;
    const wins = trades.filter((trade) => trade.r > 0).length;
    console.log(
      `fly ${trader.seed}: ${trades.length} trades, ${wins} won, ${refused} refused, ` +
        `ends at ${money.toFixed(2)}${stopOutLine(trader.book)}`,
    );
  }
  const flipFinals = flips.map((flip) => flip.equity.at(-1));
  const beaten = flipFinals.filter((money) => money < kept.book.equity).length;
  const flipsStopped = flips.filter((flip) => flip.stoppedOut).length;
  if (flips.length) {
    console.log(
      `coin flips at chance ${chance.toFixed(4)} per flat bar: median ends at ` +
        `${median(flipFinals).toFixed(2)}, ${flipsStopped} stopped out, ` +
        `the kept fly ${kept.seed} beats ${beaten} of ${flips.length}`,
    );
  }
  const { account } = market.costs;
  const recording = {
    name: market.name,
    startEquity: account.balance,
    currency: account.currency,
    stoppedOut: kept.book.stoppedOut,
    seed: kept.seed,
    stepSeconds: STEP_SECONDS,
    stepsPerBar: STEPS_PER_BAR,
    firstBar: market.firstTrading,
    shownFrom,
    levels: kept.levelHistory,
    flowTop: FLOW_TOP / FLOW_STEPS,
    tracks: Object.keys(TRACKS),
    numbers: kept.numbers,
    trades: kept.book.trades,
    events: kept.events,
    equity: kept.equity,
    flies: traders.map((trader) => ({
      seed: trader.seed,
      equity: trader.equity,
      trades: trader.book.trades.length,
      stoppedOut: trader.book.stoppedOut,
    })),
    coins: { chance, flips },
    market,
    light: packed(shown.light),
    right: packed(shown.right),
    up: packed(shown.up),
    gpu,
  };
  writeFileSync(target, JSON.stringify(recording));
}

main();
