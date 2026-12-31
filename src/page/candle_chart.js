// A plain candlestick chart of the market the fly trades, as a trader would see it: the bars up to
// the current moment, the 200-bar average, where each trade went in and out, and the open trade's
// stop loss and take profit.
import { COLORS, find, sizeCanvas } from "./canvas.js";
import { barSoFar } from "../market/candle_field.js";

const SHOWN_BARS = 80;
// Empty bars to the right of the newest one, room for the price tags.
const RIGHT_BARS = 4;
const AXIS_WIDTH = 74;
const TIME_HEIGHT = 20;
const ROOM = 0.06;
const BODY_PART = 0.62;
const PRICE_LINES = 6;
const LABEL_FONT = "11px system-ui, sans-serif";
const MARK_FONT = "bold 10px system-ui, sans-serif";
const MARK_SIZE = 6;
const MARK_GAP = 8;
const DAY_SECONDS = 86400;
const DATE_GAP = 44;
const DASHES = [5, 4];
const COLOR = {
  rise: "#3fbf7f",
  fall: "#ff6b6b",
  grid: "#1b2438",
  trend: "#8a6fd1",
  buy: "#3fbf7f",
  sell: "#ff6b6b",
  stop: "#ff6b6b",
  target: "#3fbf7f",
  entry: COLORS.ink,
  now: "#d28e05",
};
const SIDE_WORD = { long: "BUY", short: "SELL" };
// The book fills a stop or target during a bar and every other exit at the next bar's open.
const DURING_BAR = new Set(["stop", "target"]);

const dayOf = (seconds) => new Date(seconds * 1000).toISOString().slice(5, 10);

export class CandleChart {
  constructor(saved) {
    this.saved = saved;
    this.canvas = find("candle-chart");
    // Prices show the broker's digits, or without costs, enough to tell a tenth of a bar apart.
    const point = saved.market.costs?.point ?? Math.min(...saved.market.atr.filter(Boolean)) / 10;
    this.digits = Math.max(0, Math.round(-Math.log10(point)));
  }

  // Whether a trade has closed by this moment.
  isClosed(trade, bar) {
    return DURING_BAR.has(trade.why) ? bar > trade.exitBar : bar >= trade.exitBar;
  }

  draw({ bar, progress }) {
    const { market, trades } = this.saved;
    const size = sizeCanvas(this.canvas);
    const pen = this.canvas.getContext("2d");
    pen.setTransform(size.scale, 0, 0, size.scale, 0, 0);
    pen.clearRect(0, 0, size.width, size.height);
    const first = Math.max(0, bar - SHOWN_BARS + 1);
    const candles = [];
    for (let shown = first; shown <= bar; shown += 1) {
      const isForming = shown === bar;
      const candle = isForming
        ? barSoFar(market, shown, progress)
        : {
            open: market.open[shown],
            high: market.high[shown],
            low: market.low[shown],
            close: market.close[shown],
          };
      candles.push({ ...candle, bar: shown });
    }
    const seen = trades.filter((trade) => trade.entryBar <= bar && trade.exitBar >= first);
    const open = seen.find((trade) => !this.isClosed(trade, bar));
    const prices = candles.flatMap(({ high, low }) => [high, low]);
    if (open) prices.push(open.stop, open.target);
    const [lowest, highest] = [Math.min(...prices), Math.max(...prices)];
    const room = (highest - lowest) * ROOM;
    const [low, high] = [lowest - room, highest + room];
    const plot = { width: size.width - AXIS_WIDTH, height: size.height - TIME_HEIGHT };
    const step = plot.width / (SHOWN_BARS + RIGHT_BARS);
    const x = (at) => (at - first + 0.5) * step;
    const y = (price) => plot.height * (1 - (price - low) / (high - low));
    const view = { pen, plot, step, x, y, low, high, first, bar };
    this.drawGrid(view);
    this.drawTrend(view);
    candles.forEach((candle) => this.drawCandle(view, candle));
    seen.forEach((trade) => this.drawTrade(view, trade));
    if (open) this.drawLevels(view, open);
    this.drawNow(view, candles.at(-1).close);
  }

  drawGrid({ pen, plot, x, y, low, high, first, bar }) {
    const { market } = this.saved;
    pen.font = LABEL_FONT;
    pen.textBaseline = "middle";
    pen.lineWidth = 1;
    for (let line = 0; line <= PRICE_LINES; line += 1) {
      const price = low + ((high - low) * line) / PRICE_LINES;
      pen.strokeStyle = COLOR.grid;
      pen.beginPath();
      pen.moveTo(0, y(price));
      pen.lineTo(plot.width, y(price));
      pen.stroke();
      pen.fillStyle = COLORS.faint;
      pen.fillText(price.toFixed(this.digits), plot.width + 6, y(price));
    }
    pen.textBaseline = "alphabetic";
    // A market that opens late on a Sunday starts a day a few bars before Monday; its label would
    // sit on top of Monday's, so labels closer than DATE_GAP pixels are left out.
    let lastLabel = -Infinity;
    for (let at = first; at <= bar; at += 1) {
      const isNewDay =
        at === 0 ||
        Math.floor(market.time[at] / DAY_SECONDS) !== Math.floor(market.time[at - 1] / DAY_SECONDS);
      if (!isNewDay) continue;
      pen.strokeStyle = COLOR.grid;
      pen.beginPath();
      pen.moveTo(x(at), 0);
      pen.lineTo(x(at), plot.height);
      pen.stroke();
      if (x(at) - lastLabel < DATE_GAP) continue;
      lastLabel = x(at);
      pen.fillStyle = COLORS.faint;
      pen.fillText(dayOf(market.time[at]), x(at) + 3, plot.height + TIME_HEIGHT - 6);
    }
  }

  drawTrend({ pen, x, y, first, bar }) {
    const { trend } = this.saved.market;
    pen.strokeStyle = COLOR.trend;
    pen.lineWidth = 1.2;
    pen.beginPath();
    for (let at = first; at <= bar; at += 1) pen.lineTo(x(at), y(trend[at]));
    pen.stroke();
  }

  drawCandle({ pen, step, x, y }, { open, high, low, close, bar }) {
    const color = close >= open ? COLOR.rise : COLOR.fall;
    pen.strokeStyle = color;
    pen.fillStyle = color;
    pen.lineWidth = 1;
    pen.beginPath();
    pen.moveTo(x(bar), y(high));
    pen.lineTo(x(bar), y(low));
    pen.stroke();
    const width = step * BODY_PART;
    const top = y(Math.max(open, close));
    pen.fillRect(x(bar) - width / 2, top, width, Math.max(1, y(Math.min(open, close)) - top));
  }

  // An arrow where a trade went in, and once it is out, a cross where it came out joined to the
  // entry by a dashed line.
  drawTrade({ pen, x, y, first, bar }, trade) {
    const isLong = trade.side === "long";
    const color = isLong ? COLOR.buy : COLOR.sell;
    if (trade.entryBar >= first) {
      const at = x(trade.entryBar);
      const tip = y(trade.entry) + (isLong ? MARK_GAP : -MARK_GAP);
      const base = tip + (isLong ? MARK_SIZE * 1.6 : -MARK_SIZE * 1.6);
      pen.fillStyle = color;
      pen.beginPath();
      pen.moveTo(at, tip);
      pen.lineTo(at - MARK_SIZE, base);
      pen.lineTo(at + MARK_SIZE, base);
      pen.fill();
      pen.font = MARK_FONT;
      pen.textAlign = "center";
      pen.fillText(SIDE_WORD[trade.side], at, base + (isLong ? 11 : -4));
      pen.textAlign = "left";
    }
    if (!this.isClosed(trade, bar)) return;
    const [from, to] = [x(Math.max(first, trade.entryBar)), x(trade.exitBar)];
    pen.strokeStyle = trade.r > 0 ? COLOR.target : COLOR.stop;
    pen.lineWidth = 1;
    pen.setLineDash(DASHES);
    pen.beginPath();
    pen.moveTo(from, y(trade.entry));
    pen.lineTo(to, y(trade.exit));
    pen.stroke();
    pen.setLineDash([]);
    pen.lineWidth = 2;
    pen.beginPath();
    pen.moveTo(to - MARK_SIZE / 1.5, y(trade.exit) - MARK_SIZE / 1.5);
    pen.lineTo(to + MARK_SIZE / 1.5, y(trade.exit) + MARK_SIZE / 1.5);
    pen.moveTo(to + MARK_SIZE / 1.5, y(trade.exit) - MARK_SIZE / 1.5);
    pen.lineTo(to - MARK_SIZE / 1.5, y(trade.exit) + MARK_SIZE / 1.5);
    pen.stroke();
  }

  // The open trade's entry, stop loss and take profit, with their prices on the axis.
  drawLevels(view, trade) {
    const { pen, plot, x, y, first } = view;
    const from = x(Math.max(first, trade.entryBar));
    const levels = [
      { price: trade.entry, color: COLOR.entry, word: "entry", dashes: [] },
      { price: trade.stop, color: COLOR.stop, word: "SL", dashes: DASHES },
      { price: trade.target, color: COLOR.target, word: "TP", dashes: DASHES },
    ];
    for (const { price, color, word, dashes } of levels) {
      pen.strokeStyle = color;
      pen.lineWidth = 1.2;
      pen.setLineDash(dashes);
      pen.beginPath();
      pen.moveTo(from, y(price));
      pen.lineTo(plot.width, y(price));
      pen.stroke();
      pen.setLineDash([]);
      pen.fillStyle = color;
      pen.font = MARK_FONT;
      pen.fillText(word, from + 4, y(price) - 4);
      this.tag(view, price, color);
    }
  }

  drawNow(view, price) {
    const { pen, plot, y } = view;
    pen.strokeStyle = COLOR.now;
    pen.lineWidth = 1;
    pen.setLineDash([2, 3]);
    pen.beginPath();
    pen.moveTo(0, y(price));
    pen.lineTo(plot.width, y(price));
    pen.stroke();
    pen.setLineDash([]);
    this.tag(view, price, COLOR.now);
  }

  // A price in a filled box on the axis.
  tag({ pen, plot, y }, price, color) {
    const words = price.toFixed(this.digits);
    pen.font = LABEL_FONT;
    pen.fillStyle = color;
    pen.fillRect(plot.width + 2, y(price) - 8, AXIS_WIDTH - 4, 16);
    pen.fillStyle = "#0a0f1c";
    pen.textBaseline = "middle";
    pen.fillText(words, plot.width + 6, y(price));
    pen.textBaseline = "alphabetic";
  }
}
