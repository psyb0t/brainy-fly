// Draw the light on the fly's eye and the motion its brain feels there.
import { COLORS, find, sizeCanvas } from "./canvas.js";

const HEX_POINTS = 6;
const LEAST_ARROW = 0.06;
const ARROW_LENGTH = 1.5;
const LONGEST_ARROW = 1.7;

export class EyeCanvas {
  // u and v place each eye column on the hexagonal grid.
  constructor({ u, v }) {
    this.across = v.map((value) => (value * Math.sqrt(3)) / 2);
    this.high = u.map((value, column) => -(value + v[column] / 2));
    this.hasArrows = true;
    this.drawn = "";
  }

  draw(recording, step) {
    const canvas = find("eye");
    const { width, height, scale } = sizeCanvas(canvas);
    const wanted = [recording.saved.seed, step, this.hasArrows, width, height, scale].join();
    if (wanted === this.drawn) return;
    this.drawn = wanted;
    const pen = canvas.getContext("2d");
    pen.setTransform(scale, 0, 0, scale, 0, 0);
    pen.clearRect(0, 0, width, height);
    const unit = Math.min(width / 28, height / 32);
    const first = step * this.across.length;
    const spots = this.across.map((right, column) => [
      width / 2 + right * unit,
      height / 2 - this.high[column] * unit,
    ]);
    spots.forEach(([x, y], column) => {
      const shade = recording.light[first + column];
      pen.fillStyle = `rgb(${shade},${shade},${shade})`;
      pen.beginPath();
      for (let corner = 0; corner < HEX_POINTS; corner += 1) {
        const angle = (corner * 2 * Math.PI) / HEX_POINTS;
        pen.lineTo(x + Math.cos(angle) * unit * 0.6, y + Math.sin(angle) * unit * 0.6);
      }
      pen.fill();
    });
    if (this.hasArrows) this.drawArrows(pen, { recording, first, spots, unit });
  }

  drawArrows(pen, { recording, first, spots, unit }) {
    const { flowTop } = recording.saved;
    pen.strokeStyle = COLORS.said;
    pen.lineWidth = Math.max(1.2, unit * 0.16);
    pen.lineCap = "round";
    spots.forEach(([x, y], column) => {
      const right = recording.right[first + column] * flowTop;
      const up = recording.up[first + column] * flowTop;
      const size = Math.hypot(right, up);
      if (size < LEAST_ARROW) return;
      const reach = (Math.min(LONGEST_ARROW, size * ARROW_LENGTH) * unit) / size;
      pen.beginPath();
      pen.moveTo(x, y);
      pen.lineTo(x + right * reach, y - up * reach);
      pen.stroke();
    });
  }
}
