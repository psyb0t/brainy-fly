// Draw a flight's curves under each other, with bands behind them and a line at the current time.
import { COLORS, find, sizeCanvas } from "./canvas.js";

const GAP = 6;
const LABEL_SIZE = 10;
const LINE_WIDTH = 1.6;
const MARK_WIDTH = 1.5;
const DASHES = [4, 4];

export class Chart {
  constructor() {
    // The curves never change during playback, so they are drawn once per size and band.
    this.curves = document.createElement("canvas");
    this.drawn = "";
  }

  // rows: {title, foot, low, high, level, marks, lines: [{track or values, color, width}]}. level is
  // one value, or a list spread evenly over the whole time. marks: {from, to, value, color}, from
  // and to in seconds. bands: {from, to} in seconds.
  show(recording, { rows, bands }) {
    this.recording = recording;
    this.bands = bands;
    this.rows = rows.map((row) => ({
      ...row,
      lines: row.lines.map(({ track, values, color, width }) => ({
        color,
        width,
        values: values ?? recording.curve(track),
      })),
    }));
    this.drawn = "";
  }

  draw(time) {
    const canvas = find("chart");
    const size = sizeCanvas(canvas);
    const now = this.bands.findLastIndex(({ from, to }) => time >= from && time < to);
    this.drawCurves(size, now);
    const pen = canvas.getContext("2d");
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.clearRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(this.curves, 0, 0);
    pen.fillStyle = COLORS.ink;
    pen.fillRect((time / this.recording.end) * canvas.width, 0, 1.5 * size.scale, canvas.height);
  }

  drawCurves({ width, height, scale }, now) {
    const wanted = [width, height, scale, now].join();
    if (wanted === this.drawn) return;
    this.drawn = wanted;
    this.curves.width = Math.round(width * scale);
    this.curves.height = Math.round(height * scale);
    const pen = this.curves.getContext("2d");
    pen.setTransform(scale, 0, 0, scale, 0, 0);
    pen.font = "11px system-ui, sans-serif";
    const across = (time) => (time / this.recording.end) * width;
    this.bands.forEach(({ from, to }, number) => {
      pen.fillStyle = number === now ? COLORS.bandNow : COLORS.band;
      pen.fillRect(across(from), 0, across(to) - across(from), height);
    });
    const tall = height / this.rows.length;
    this.rows.forEach((row, number) => this.drawRow(pen, row, { width, top: number * tall, tall }));
  }

  drawRow(pen, { title, foot = "", low, high, level, marks = [], lines }, { width, top, tall }) {
    const room = tall - 2 * GAP;
    const down = (value) =>
      top + GAP + room * (1 - (Math.min(high, Math.max(low, value)) - low) / (high - low));
    const flat = (value, color, dashes) => {
      pen.setLineDash(dashes);
      pen.strokeStyle = color;
      pen.lineWidth = 1;
      pen.beginPath();
      pen.moveTo(0, down(value));
      pen.lineTo(width, down(value));
      pen.stroke();
      pen.setLineDash([]);
    };
    const curve = (values, color, lineWidth) => {
      pen.strokeStyle = color;
      pen.lineWidth = lineWidth;
      pen.beginPath();
      values.forEach((value, step) =>
        pen.lineTo((step / Math.max(1, values.length - 1)) * width, down(value)),
      );
      pen.stroke();
    };
    if (low <= 0 && high >= 0) flat(0, COLORS.line, []);
    if (Array.isArray(level)) {
      pen.setLineDash(DASHES);
      curve(level, COLORS.faint, 1);
      pen.setLineDash([]);
    }
    if (typeof level === "number" && level !== 0) flat(level, COLORS.faint, DASHES);
    for (const { color, values, width: lineWidth = LINE_WIDTH } of lines) {
      curve(values, color, lineWidth);
    }
    const across = (time) => (time / this.recording.end) * width;
    for (const { from, to, value, color } of marks) {
      pen.strokeStyle = color;
      pen.lineWidth = MARK_WIDTH;
      pen.beginPath();
      pen.moveTo(across(from), down(value));
      pen.lineTo(across(to), down(value));
      pen.stroke();
    }
    // An outline in the band's color keeps the words readable on top of a curve.
    pen.strokeStyle = COLORS.band;
    pen.lineWidth = 4;
    pen.lineJoin = "round";
    pen.fillStyle = COLORS.faint;
    const write = (words, y) => {
      pen.strokeText(words, 4, y);
      pen.fillText(words, 4, y);
    };
    write(title, top + GAP + LABEL_SIZE);
    write(foot, top + GAP + room);
  }
}
