// The flight in which the fly trades a market: the candles around it, what its brain cells say, and
// the trades the book made of that, next to the other flies and traders who flipped coins.
import { COLORS, find, make } from "./canvas.js";
import { CandleChart } from "./candle_chart.js";
import { CandleField } from "../market/candle_field.js";
import { EquityChart } from "./equity_chart.js";

const RUN_UP_SECONDS = 1.2;
const HUNDRED = 100;
const PRICE_ROOM = 0.04;
const MONEY_DECIMALS = 2;
const R_DECIMALS = 2;
const SMELL_FROM_HZ = 20;
const LAND_TOP = 180;
const JUMP_TOP = 120;
const SMELL_TOP = 150;
const NEAR_TOP = 80;
const SUDDEN_TOP = 80;
const WIND_TOP = 40;
const TASTE_TOP = 150;
const COLOR = {
  entry: COLORS.ink,
  stop: "#ff6b6b",
  target: COLORS.plan,
};
const SIDE = { long: 1, short: -1 };
// The book fills a stop or target during a bar and every other exit at the next bar's open.
const DURING_BAR = new Set(["stop", "target"]);
// level names the brain cells' level in the recording above which the book acts. Each label says
// what the value means for the trade, and in brackets which part of the fly carries it.
const GAUGES = {
  "candle-brain": [
    { name: "entry signal (landing cells)", track: "land", top: LAND_TOP, level: "land" },
    { name: "exit signal (jump cells)", track: "jump", top: JUMP_TOP, level: "jump" },
  ],
  "candle-senses": [
    { name: "oversold, buy setup (left smell)", track: "smellLeft", top: SMELL_TOP },
    { name: "overbought, sell setup (right smell)", track: "smellRight", top: SMELL_TOP },
    { name: "candles near, left (eye)", track: "nearLeft", top: NEAR_TOP },
    { name: "candles near, right (eye)", track: "nearRight", top: NEAR_TOP },
    { name: "sudden move (eye)", track: "sudden", top: SUDDEN_TOP },
    { name: "volume spike (wind)", track: "wind", top: WIND_TOP },
    { name: "open profit (sugar)", track: "sugar", top: TASTE_TOP },
    { name: "open loss (bitter)", track: "bitter", top: TASTE_TOP },
  ],
};
// How each way out of a trade reads in the trade log, keyed by the book's reasons.
const EXITS = {
  stop: "stopped out",
  target: "take profit hit",
  "time stop": "time stop",
  "the fly bailed out": "exit signal",
  "end of the data": "closed at the end of the data",
};
const DECIDING = "deciding";

const signed = (value, decimals) => `${value >= 0 ? "+" : ""}${value.toFixed(decimals)}`;
const dateOf = (seconds) => new Date(seconds * 1000).toISOString().slice(0, 16).replace("T", " ");

export class Candles {
  constructor(recording, jumpTo) {
    this.recording = recording;
    const { market, trades, stepsPerBar, stepSeconds } = recording.saved;
    this.barSeconds = stepsPerBar * stepSeconds;
    this.world = new CandleField(market);
    this.chart = new CandleChart(recording.saved);
    this.equityChart = new EquityChart(recording.saved);
    this.turds = [];
    this.spans = trades.map((trade) => this.span(trade));
    this.bands = this.spans.map(({ from, to }) => ({ from, to }));
    this.decisions = this.decide();
    this.rows = [this.priceRow(), ...this.brainRows()];
    this.fills = Object.entries(GAUGES).flatMap(([id, gauges]) => this.gauges(id, gauges));
    this.buttons = trades.map((trade, number) => this.button(trade, number, jumpTo));
    find("candle-trades").replaceChildren(...this.buttons);
  }

  // The moment in each bar the entry signal fired: the first step the landing cells passed the
  // level the book used that bar.
  decide() {
    const { events, stepsPerBar, stepSeconds } = this.recording.saved;
    const land = this.recording.curve("land");
    const decisions = new Map();
    for (const { bar, what, about } of events) {
      if (what !== DECIDING) continue;
      const level = this.levelsAt(bar).land;
      const first = Math.round(this.timeOf(bar) / stepSeconds);
      const steps = land.slice(first, first + stepsPerBar);
      const step = Math.max(
        0,
        steps.findIndex((value) => value >= level),
      );
      decisions.set(bar, { side: about, time: (first + step) * stepSeconds });
    }
    return decisions;
  }

  timeOf(bar) {
    return (bar - this.recording.saved.firstBar) * this.barSeconds;
  }

  // When a trade was open, in seconds of the recording.
  span(trade) {
    const exitBar = trade.exitBar + (DURING_BAR.has(trade.why) ? 1 : 0);
    const to = Math.min(this.recording.end, this.timeOf(exitBar));
    return { from: this.timeOf(trade.entryBar), to, trade };
  }

  priceRow() {
    const { name } = this.recording.saved;
    const values = this.recording.curve("price");
    const marks = this.spans.flatMap(({ from, to, trade }) => [
      { from, to, value: trade.entry, color: COLOR.entry },
      { from, to, value: trade.stop, color: COLOR.stop },
      { from, to, value: trade.target, color: COLOR.target },
    ]);
    const all = [...values, ...marks.map(({ value }) => value)];
    const [low, high] = [Math.min(...all), Math.max(...all)];
    const room = (high - low) * PRICE_ROOM;
    return {
      title: `price, ${name}`,
      foot: "white: entry, red: stop loss, green: take profit",
      low: low - room,
      high: high + room,
      marks,
      lines: [{ values, color: COLORS.seen }],
    };
  }

  brainRows() {
    const { levels } = this.recording.saved;
    const row = (title, track, high, level) => ({
      title,
      low: 0,
      high,
      level: levels.map((levelsThen) => levelsThen[level]),
      lines: [{ track, color: COLORS.said }],
    });
    return [
      row("entry signal (landing cells), dashed: threshold", "land", LAND_TOP, "land"),
      row("exit signal (jump cells), dashed: threshold", "jump", JUMP_TOP, "jump"),
      {
        title: "buy setup (blue) and sell setup (orange), from the four stochastics",
        low: 0,
        high: SMELL_TOP,
        lines: [
          { track: "smellLeft", color: COLORS.seen },
          { track: "smellRight", color: COLORS.said },
        ],
      },
    ];
  }

  gauges(id, gauges) {
    const rows = gauges.map((gauge) => {
      const row = make("div", "gauge");
      const track = make("b", "");
      const fill = make("i", "");
      track.append(fill);
      const mark = gauge.level ? make("u", "") : null;
      if (mark) track.append(mark);
      row.append(make("span", "", gauge.name), track);
      return { ...gauge, row, fill, mark };
    });
    find(id).replaceChildren(...rows.map(({ row }) => row));
    return rows;
  }

  button(trade, number, jumpTo) {
    const { market } = this.recording.saved;
    const button = make("button", "tryout");
    button.append(
      make("span", "mark", "▸"),
      make("span", "name", `${trade.side}, ${EXITS[trade.why] ?? trade.why}`),
      make(
        "span",
        "score",
        `${signed(trade.r, R_DECIMALS)}R (${signed(trade.money, MONEY_DECIMALS)})`,
      ),
      make("span", "answer", dateOf(market.time[trade.entryBar])),
    );
    button.addEventListener("click", () => jumpTo(this.spans[number].from - RUN_UP_SECONDS));
    return button;
  }

  // Which bar and how far into it a moment is, with the candles moved there.
  place(moment) {
    const { firstBar, stepsPerBar, stepSeconds } = this.recording.saved;
    const steps = Math.min(this.recording.steps - 1, Math.max(0, moment.time / stepSeconds));
    const bar = firstBar + Math.floor(steps / stepsPerBar);
    const progress = (steps % stepsPerBar) / stepsPerBar;
    this.world.show(bar, progress);
    return {
      ...moment,
      ...this.world.flyAt(bar, progress),
      bar,
      progress,
      speedRight: 0,
      speedUp: 0,
    };
  }

  clock({ bar }) {
    return `${dateOf(this.recording.saved.market.time[bar])} UTC`;
  }

  levelsAt(bar) {
    const { levels, firstBar } = this.recording.saved;
    return levels[Math.min(levels.length - 1, bar - firstBar)];
  }

  // What the fly is thinking about the trade, from its open position, its brain's cells and the
  // setups it smells.
  words({ time, bar, price, smellLeft, smellRight }) {
    const open = this.spans.find(({ from, to }) => time >= from && time < to);
    if (open) {
      const { trade } = open;
      const r = (SIDE[trade.side] * (price - trade.entry)) / Math.abs(trade.entry - trade.stop);
      return `${trade.side} open, ${signed(r, 1)}R`;
    }
    const decided = this.decisions.get(bar);
    if (decided && time >= decided.time) {
      return `entry signal, going ${decided.side} at the next open`;
    }
    if (Math.max(smellLeft, smellRight) < SMELL_FROM_HZ) return "flat, no setup";
    return smellLeft > smellRight ? "oversold, eyeing a long" : "overbought, eyeing a short";
  }

  show(moment) {
    const { equity, firstBar } = this.recording.saved;
    const levels = this.levelsAt(moment.bar);
    const money = equity[Math.min(equity.length - 1, moment.bar - firstBar)];
    find("doing").textContent =
      `equity ${money.toFixed(MONEY_DECIMALS)}, ${Math.round(moment.firing)} of its 138,639 brain cells firing`;
    find("saying").textContent = this.words(moment);
    this.chart.draw(moment);
    this.equityChart.draw(moment.bar);
    for (const { fill, mark, track, top, level, row } of this.fills) {
      const value = moment[track];
      fill.style.width = `${Math.min(1, Math.max(0, value / top)) * HUNDRED}%`;
      if (!level) continue;
      mark.style.left = `${Math.min(1, levels[level] / top) * HUNDRED}%`;
      row.classList.toggle("now", value > levels[level]);
    }
    const now = this.spans.findLastIndex(({ from }) => from <= moment.time);
    this.buttons.forEach((button, number) => button.classList.toggle("now", number === now));
  }
}
