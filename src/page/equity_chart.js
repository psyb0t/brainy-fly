// How every trader's money went, drawn the way a Monte Carlo study shows its runs: the coin
// flippers as a shaded band from their 5th to their 95th percentile with their median dashed, each
// fly as its own line, the fly the page plays in thick white, and a histogram of where they all
// ended. Every curve has one value per trading bar.
import { COLORS, find, sizeCanvas } from "./canvas.js";

const AXIS_WIDTH = 64;
const TOP_GAP = 8;
const BOTTOM_GAP = 8;
const ROOM = 0.04;
// A flat curve, one fly that never traded in the window, still gets a scale: this share of its money.
const FLAT_ROOM = 0.01;
const MONEY_LINES = 6;
const LOWER = 0.05;
const MEDIAN = 0.5;
const UPPER = 0.95;
const BINS = 24;
const BAR_PART = 0.9;
const TICK_HEIGHT = 0.18;
const NOW_WIDTH = 1.5;
const LABEL_FONT = "11px system-ui, sans-serif";
const DASHES = [6, 4];
const COLOR = {
  band: "rgba(51, 140, 237, 0.20)",
  coin: "rgba(51, 140, 237, 0.10)",
  median: "#ffd23f",
  fly: "#2fd07f",
  kept: "#ffffff",
  start: COLORS.faint,
  grid: "rgba(148, 176, 216, 0.14)",
  bars: "#338ced",
  now: COLORS.said,
};
const WIDTH = { coin: 1, fly: 1.4, kept: 2.6, median: 1.8 };

const quantile = (sorted, part) => {
  const place = part * (sorted.length - 1);
  const below = Math.floor(place);
  const above = Math.min(sorted.length - 1, below + 1);
  return sorted[below] + (sorted[above] - sorted[below]) * (place - below);
};

export class EquityChart {
  constructor(saved) {
    this.saved = saved;
    // Every trader starts from the account's balance.
    this.start = saved.startEquity;
    this.canvas = find("equity-chart");
    this.finals = find("final-chart");
    const { equity, flies, seed, coins } = saved;
    const across = equity.map((_, bar) =>
      coins.flips.map((flip) => flip.equity[bar]).toSorted((one, other) => one - other),
    );
    this.band = [LOWER, MEDIAN, UPPER].map((part) =>
      across.map((sorted) => quantile(sorted, part)),
    );
    this.coins = coins.flips.map((flip) => flip.equity);
    this.hasCoins = this.coins.length > 0;
    if (!this.hasCoins) {
      document.querySelectorAll(".coin-key").forEach((key) => key.remove());
    }
    this.others = flies.filter((fly) => fly.seed !== seed).map((fly) => fly.equity);
    const all = [...this.coins, ...this.others, equity].flat();
    const [lowest, highest] = [Math.min(...all), Math.max(...all)];
    const room = (highest - lowest) * ROOM || Math.abs(highest) * FLAT_ROOM || 1;
    [this.low, this.high] = [lowest - room, highest + room];
    // The curves never change during playback, so they are drawn once per size.
    this.curves = document.createElement("canvas");
    this.drawn = "";
  }

  draw(bar) {
    const size = sizeCanvas(this.canvas);
    this.drawCurves(size);
    const pen = this.canvas.getContext("2d");
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.clearRect(0, 0, this.canvas.width, this.canvas.height);
    pen.drawImage(this.curves, 0, 0);
    const { firstBar, equity } = this.saved;
    const place = Math.min(equity.length - 1, Math.max(0, bar - firstBar));
    const plotWidth = size.width - AXIS_WIDTH;
    pen.setTransform(size.scale, 0, 0, size.scale, 0, 0);
    pen.fillStyle = COLOR.now;
    pen.fillRect((place / Math.max(1, equity.length - 1)) * plotWidth, 0, NOW_WIDTH, size.height);
  }

  drawCurves({ width, height, scale }) {
    const wanted = [width, height, scale].join();
    if (wanted === this.drawn) return;
    this.drawn = wanted;
    this.curves.width = Math.round(width * scale);
    this.curves.height = Math.round(height * scale);
    const pen = this.curves.getContext("2d");
    pen.setTransform(scale, 0, 0, scale, 0, 0);
    const plot = { width: width - AXIS_WIDTH, height: height - TOP_GAP - BOTTOM_GAP };
    const y = (money) => TOP_GAP + plot.height * (1 - (money - this.low) / (this.high - this.low));
    const x = (place, count) => (place / Math.max(1, count - 1)) * plot.width;
    this.drawMoneyAxis(pen, plot, y);
    const [lower, middle, upper] = this.band;
    if (this.hasCoins) {
      pen.fillStyle = COLOR.band;
      pen.beginPath();
      lower.forEach((money, place) => pen.lineTo(x(place, lower.length), y(money)));
      for (let place = upper.length - 1; place >= 0; place -= 1) {
        pen.lineTo(x(place, upper.length), y(upper[place]));
      }
      pen.fill();
    }
    const curve = (values, color, lineWidth, dashes = []) => {
      pen.strokeStyle = color;
      pen.lineWidth = lineWidth;
      pen.setLineDash(dashes);
      pen.beginPath();
      values.forEach((money, place) => pen.lineTo(x(place, values.length), y(money)));
      pen.stroke();
      pen.setLineDash([]);
    };
    curve(
      lower.map(() => this.start),
      COLOR.start,
      1,
      [2, 4],
    );
    this.coins.forEach((values) => curve(values, COLOR.coin, WIDTH.coin));
    if (this.hasCoins) curve(middle, COLOR.median, WIDTH.median, DASHES);
    this.others.forEach((values) => curve(values, COLOR.fly, WIDTH.fly));
    curve(this.saved.equity, COLOR.kept, WIDTH.kept);
    this.drawFinals();
  }

  drawMoneyAxis(pen, plot, y) {
    pen.font = LABEL_FONT;
    pen.textBaseline = "middle";
    pen.lineWidth = 1;
    for (let line = 0; line <= MONEY_LINES; line += 1) {
      const money = this.low + ((this.high - this.low) * line) / MONEY_LINES;
      pen.strokeStyle = COLOR.grid;
      pen.beginPath();
      pen.moveTo(0, y(money));
      pen.lineTo(plot.width, y(money));
      pen.stroke();
      pen.fillStyle = COLORS.faint;
      pen.fillText(Math.round(money).toString(), plot.width + 6, y(money));
    }
    pen.textBaseline = "alphabetic";
  }

  // Where everyone ended: the coin flippers as bars, each fly as a tick and the fly on screen as a
  // white line.
  drawFinals() {
    const size = sizeCanvas(this.finals);
    const pen = this.finals.getContext("2d");
    pen.setTransform(size.scale, 0, 0, size.scale, 0, 0);
    pen.clearRect(0, 0, size.width, size.height);
    const coinFinals = this.coins.map((values) => values.at(-1));
    const flyFinals = this.others.map((values) => values.at(-1));
    const kept = this.saved.equity.at(-1);
    const all = [...coinFinals, ...flyFinals, kept];
    const [lowest, highest] = [Math.min(...all), Math.max(...all)];
    const binWidth = (highest - lowest) / BINS || 1;
    const counts = Array.from({ length: BINS }, () => 0);
    coinFinals.forEach((money) => {
      counts[Math.min(BINS - 1, Math.floor((money - lowest) / binWidth))] += 1;
    });
    const plot = { width: size.width - AXIS_WIDTH, height: size.height - TOP_GAP - 2 * BOTTOM_GAP };
    const x = (money) => ((money - lowest) / (highest - lowest || 1)) * plot.width;
    const most = Math.max(1, ...counts);
    pen.fillStyle = COLOR.bars;
    counts.forEach((count, bin) => {
      const tall = (count / most) * plot.height;
      const left = x(lowest + bin * binWidth);
      const wide = (plot.width / BINS) * BAR_PART;
      pen.fillRect(left, TOP_GAP + plot.height - tall, wide, tall);
    });
    pen.fillStyle = COLOR.fly;
    flyFinals.forEach((money) => {
      pen.fillRect(x(money) - 1, TOP_GAP, 2, plot.height * TICK_HEIGHT);
    });
    const coinMedian = {
      money: quantile(
        coinFinals.toSorted((one, other) => one - other),
        MEDIAN,
      ),
      color: COLOR.median,
      dashes: DASHES,
    };
    const marks = [
      { money: this.start, color: COLOR.start, dashes: [2, 4] },
      ...(this.hasCoins ? [coinMedian] : []),
      { money: kept, color: COLOR.kept, dashes: [] },
    ];
    for (const { money, color, dashes } of marks) {
      pen.strokeStyle = color;
      pen.lineWidth = color === COLOR.kept ? WIDTH.kept : WIDTH.median;
      pen.setLineDash(dashes);
      pen.beginPath();
      pen.moveTo(x(money), TOP_GAP);
      pen.lineTo(x(money), TOP_GAP + plot.height);
      pen.stroke();
      pen.setLineDash([]);
    }
    pen.font = LABEL_FONT;
    pen.fillStyle = COLORS.faint;
    pen.fillText(Math.round(lowest).toString(), 0, size.height - 2);
    pen.textAlign = "right";
    pen.fillText(Math.round(highest).toString(), plot.width, size.height - 2);
    pen.textAlign = "left";
    pen.fillText("final equity", plot.width + 6, TOP_GAP + plot.height / 2);
  }
}
