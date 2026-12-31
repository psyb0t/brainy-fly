// A fly that trades the candle field. Its senses are fixed formulas of the bars and of what its eye
// brain reads; what it does comes from its whole brain's cells: it enters when the landing cells
// fire, picks long or short by the side its brain smells, and bails out when the jump cells fire.
// The book sets the stop, target, size and time stop. The levels the cells must reach are the
// brain's own loudest moments over the last stretch of bars as long as the warm-up, renewed every
// bar, so they follow the brain as the market changes. They are never tuned on profit.
"use strict";

const { Book } = require("./book.js");
const { STEPS_PER_BAR } = require("./candle_field.js");
const { Nearness } = require("../eye/nearness.js");
const { Senses } = require("../eye/senses.js");
const { landOn } = require("../meadow/world.js");

const STEP_SECONDS = 0.02;
const WAKING_SECONDS = 1;
const MOTION_CELLS = ["T4a", "T4b", "T4c", "T4d", "T5a", "T5b", "T5c", "T5d"];
// The left antenna smells reasons to buy and the right one reasons to sell. Full smell drives the
// smell cells as hard as the strongest smell in the meadow does.
const SMELL_TOP_HZ = 150;
// The eye's readings into brain cells, as wanderer.js drives them for a fly that wants to land.
const NEAR_FROM = 0.2;
const NEAR_HZ = 260;
const NEAR_TOP_HZ = 80;
const SUDDEN_FROM = 0.05;
const SUDDEN_HZ = 900;
const SUDDEN_TOP_HZ = 80;
const LOOM_SMOOTH = 0.35;
// Wind blows when a bar trades more than its usual volume, fully at twice as much.
const WIND_HZ = 40;
const WIND_FULL_RATIO = 2;
// Taste while a trade is open: sugar for profit, bitter for loss, fully at 1R either way.
const TASTE_TOP_HZ = 150;
// The levels are the brain's own top 2% (landing) and top 1% (jump), and its usual smell side.
const LAND_PERCENTILE = 98;
const JUMP_PERCENTILE = 99;
const MIDDLE_PERCENTILE = 50;
const STATES = { watching: "watching", waiting: "waiting", long: "long", short: "short" };

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

function percentile(values, part) {
  const sorted = values.toSorted((one, other) => one - other);
  return sorted[Math.min(sorted.length - 1, Math.floor((part / 100) * sorted.length))];
}

class Trader {
  constructor({ eye, calibration, near, market, seed }) {
    this.market = market;
    this.seed = seed;
    this.calibration = calibration;
    this.cells = { types: MOTION_CELLS, columns: eye.columns };
    this.senses = new Senses(eye, this.cells, landOn);
    this.nearness = new Nearness(near);
    this.book = new Book(market);
    this.matched = [0, 0, 0];
    this.said = [0, 0, 0];
    this.arms = [0, 0, 0, 0];
    this.loom = 0;
    this.near = [0, 0];
    this.heard = { land: [], jump: [], smellSide: [] };
    this.heardSteps = market.firstTrading * STEPS_PER_BAR;
    this.steps = 0;
    this.levels = null;
    this.levelHistory = [];
    this.order = {};
    this.brain = {};
    this.felt = {};
    this.events = [];
  }

  get isTrading() {
    return this.bar >= this.market.firstTrading;
  }

  get state() {
    if (this.book.position) return STATES[this.book.position.side];
    return this.order.enter ? STATES.waiting : STATES.watching;
  }

  tell(what, about = "") {
    this.events.push({ bar: this.bar, what, about });
  }

  // Move to this moment. Orders placed during a bar fill at the next bar's open.
  at(bar, progress) {
    this.bar = bar;
    this.progress = progress;
    if (progress > 0 || !this.isTrading) return;
    this.settle();
    const before = this.book.trades.length;
    this.book.startBar(bar, this.order);
    this.book.trades.slice(before).forEach((trade) => this.tell("closed", trade.why));
    if (this.order.enter && this.book.position) this.tell("opened", this.book.position.side);
    this.order = {};
  }

  // The brain's own levels, from how loud its cells got over the bars it last heard.
  settle() {
    const { land, jump, smellSide } = this.heard;
    this.levels = {
      land: percentile(land, LAND_PERCENTILE),
      jump: percentile(jump, JUMP_PERCENTILE),
      smellSide: percentile(smellSide, MIDDLE_PERCENTILE),
    };
    this.levelHistory.push(this.levels);
  }

  hear(answer) {
    this.steps += 1;
    // The whole brain bursts while it starts up, as in wanderer.js; those steps set no level.
    if (this.steps * STEP_SECONDS <= WAKING_SECONDS) return;
    for (const [cell, heard] of Object.entries(this.heard)) {
      heard.push(answer[cell]);
      if (heard.length > this.heardSteps) heard.shift();
    }
  }

  // Take the eye brain's answer and return how hard every sense drives the whole brain.
  feel({ flow, firing }, bid) {
    this.flow = flow;
    this.cells.firing = firing;
    this.near = this.nearness.read(firing);
    this.listen(flow);
    const closed = Math.max(0, this.bar - 1);
    const { buy, sell, volume } = this.market;
    const heldR = this.book.heldR(bid);
    const nearHz = (value) => clamp((value - NEAR_FROM) * NEAR_HZ, 0, NEAR_TOP_HZ);
    this.felt = {
      smellLeft: SMELL_TOP_HZ * buy[closed],
      smellRight: SMELL_TOP_HZ * sell[closed],
      nearLeft: nearHz(this.near[0]),
      nearRight: nearHz(this.near[1]),
      sudden: clamp((this.loom - SUDDEN_FROM) * SUDDEN_HZ, 0, SUDDEN_TOP_HZ),
      sugar: TASTE_TOP_HZ * clamp(heldR, 0, 1),
      bitter: TASTE_TOP_HZ * clamp(-heldR, 0, 1),
      wind: WIND_HZ * clamp((volume[closed] - 1) / (WIND_FULL_RATIO - 1), 0, 1),
    };
    return this.felt;
  }

  // The eye's reading of its own drift and of anything rushing at it, as in wanderer.js.
  listen(flow) {
    const { smooth, stillLevels, weights } = this.calibration;
    this.senses.match(flow).forEach((value, place) => {
      this.matched[place] += smooth * (value - this.matched[place]);
    });
    const inputs = [...this.matched, 1];
    this.said = this.said.map((_, place) =>
      inputs.reduce((sum, value, row) => sum + value * weights[row][place], 0),
    );
    this.senses.spread().forEach((arm, place) => {
      this.arms[place] += LOOM_SMOOTH * (arm - stillLevels[place] - this.arms[place]);
    });
    this.loom = Math.max(0, Math.min(...this.arms));
  }

  // Do what the whole brain's cells say.
  act(answer) {
    this.brain = answer;
    this.hear(answer);
    if (!this.isTrading) return;
    const isLastBar = this.bar >= this.market.time.length - 1;
    if (this.book.position) {
      // Strictly above: jump cells that stayed silent over the heard bars have a level of 0.
      if (answer.jump > this.levels.jump && !this.order.exit) {
        this.order.exit = true;
        this.tell("bailing out", "jump cells fired");
      }
      return;
    }
    if (this.order.enter || isLastBar || answer.land < this.levels.land) return;
    // The brain's smell side reads right of its usual lean for a smell on the right: a reason to sell.
    const side = answer.smellSide > this.levels.smellSide ? "short" : "long";
    this.order.enter = side;
    this.tell("deciding", side);
  }

  finish() {
    this.book.finish(this.market.time.length - 1);
  }
}

module.exports = { STATES, STEP_SECONDS, STEPS_PER_BAR, Trader };
