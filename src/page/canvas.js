// What every drawing on the page shares: colours, sizes and finding things.
export const COLORS = {
  seen: "#338ced",
  said: "#d28e05",
  plan: "#3fbf7f",
  line: "#24304a",
  faint: "#8a97b1",
  ink: "#e8edf7",
  band: "#172036",
  bandNow: "#22304d",
};
export const SHARPEST = 1.5;

export const find = (id) => document.getElementById(id);

export const make = (tag, className, text = "") => {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
};

// Match a canvas to its size on the page.
export const sizeCanvas = (canvas) => {
  const scale = Math.min(SHARPEST, window.devicePixelRatio);
  const { clientWidth, clientHeight } = canvas;
  const [width, height] = [clientWidth, clientHeight].map((value) => Math.round(value * scale));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  return { width: clientWidth, height: clientHeight, scale };
};
