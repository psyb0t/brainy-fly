// The candle field: a market's bars as stalks the fly hovers among. The fly sits at the newest bar
// facing the past, so it only ever sees bars that have already happened. Heights are in ATRs from
// the current price, so any symbol looks alike. Lengths are in centimetres, as in world.js.
"use strict";

const { VIEW_REACH, World } = require("../meadow/world.js");

const FIELD_SEED = 7;
const STEPS_PER_BAR = 10;
const BAR_CM = 0.4;
const ROW_SIDE = 0.9;
const CRUISE_HEIGHT = 2.2;
const Z_PER_ATR = 0.5;
const LOWEST = 0.02;
const HIGHEST = 7;
// The fly hovers this far past the newest bar.
const FLY_GAP = 0.5;
const SHOWN_BARS = Math.floor(VIEW_REACH / BAR_CM);
const WICK_RADIUS = 0.025;
const BODY_RADIUS = 0.13;
const THINNEST = 0.02;
// A rising bar is pale and a falling one dark, which is all a fly's eye tells apart.
const SHADES = { rise: 0.85, fall: 0.25, wick: 0.55 };

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

// Where price is part of the way through a bar. Inside a bar only its open, high, low and close
// are known, so it runs open, low, high, close on a rising bar and open, high, low, close on a
// falling one, at an even pace.
function pathOf(market, bar) {
  const { open, high, low, close } = market;
  const isRising = close[bar] >= open[bar];
  return [open[bar], isRising ? low[bar] : high[bar], isRising ? high[bar] : low[bar], close[bar]];
}

function priceAt(market, bar, progress) {
  const path = pathOf(market, bar);
  const legs = path.length - 1;
  const place = clamp(progress, 0, 1) * legs;
  const leg = Math.min(legs - 1, Math.floor(place));
  return path[leg] + (path[leg + 1] - path[leg]) * (place - leg);
}

// The bar so far: its open, the highest and lowest price yet, and the price now.
function barSoFar(market, bar, progress) {
  const path = pathOf(market, bar);
  const done = Math.floor(clamp(progress, 0, 1) * (path.length - 1));
  const seen = [...path.slice(0, done + 1), priceAt(market, bar, progress)];
  return { open: path[0], high: Math.max(...seen), low: Math.min(...seen), close: seen.at(-1) };
}

function closedBar(market, bar) {
  const { open, high, low, close } = market;
  return { open: open[bar], high: high[bar], low: low[bar], close: close[bar] };
}

// A candle's wick and body as posts at x and y. height turns a price into centimetres.
function candlePosts(candle, x, y, height) {
  const look = candle.close >= candle.open ? "rise" : "fall";
  const bottom = height(candle.low);
  const top = Math.max(height(candle.high), bottom + THINNEST);
  const bodyBottom = height(Math.min(candle.open, candle.close));
  const bodyTop = Math.max(height(Math.max(candle.open, candle.close)), bodyBottom + THINNEST);
  const post = { kind: "post", x, y };
  const wick = {
    ...post,
    look: "wick",
    bottom,
    height: top - bottom,
    radius: WICK_RADIUS,
    tip: WICK_RADIUS,
    shade: SHADES.wick,
  };
  const body = {
    ...post,
    look,
    bottom: bodyBottom,
    height: bodyTop - bodyBottom,
    radius: BODY_RADIUS,
    tip: BODY_RADIUS,
    shade: SHADES[look],
  };
  return [wick, body];
}

class CandleField extends World {
  constructor(market) {
    super(FIELD_SEED);
    this.market = market;
    this.isLive = true;
    this.things = [];
    this.show(market.firstTrading, 0);
  }

  // Lay out the bars up to this moment around the fly.
  show(bar, progress) {
    const { market } = this;
    const price = priceAt(market, bar, progress);
    const atr = market.atr[Math.max(0, bar - 1)];
    const height = (level) =>
      clamp(CRUISE_HEIGHT + ((level - price) / atr) * Z_PER_ATR, LOWEST, HIGHEST);
    this.things = [];
    for (let shown = Math.max(0, bar - SHOWN_BARS); shown <= bar; shown += 1) {
      const candle = shown === bar ? barSoFar(market, bar, progress) : closedBar(market, shown);
      for (const y of [-ROW_SIDE, ROW_SIDE]) {
        this.things.push(...candlePosts(candle, shown * BAR_CM, y, height));
      }
    }
    this.now = { bar, progress, price, atr };
  }

  // The fly hovers just past the newest bar, facing back over the bars that came before.
  flyAt(bar, progress) {
    return { x: (bar + progress) * BAR_CM + FLY_GAP, y: 0, z: CRUISE_HEIGHT, heading: Math.PI };
  }

  around(fly) {
    return this.things.filter((thing) => Math.abs(thing.x - fly.x) <= VIEW_REACH);
  }
}

const shared = { CandleField, STEPS_PER_BAR, barSoFar, priceAt };
if (typeof module !== "undefined") module.exports = shared;
