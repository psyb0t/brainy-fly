// What the GPU was doing at this moment of the replay: power, temperature, how busy it was, its
// memory, and the energy used so far, from the readings the recorder took while the brains ran.
import { find, make } from "./canvas.js";

const HUNDRED = 100;
const HOTTEST_CELSIUS = 100;
const WATT_DECIMALS = 0;
const WATT_HOUR_DECIMALS = 2;
const GIB_DECIMALS = 1;
const MIB_PER_GIB = 1024;
const MISSING = "not reported";

const gib = (mib) => (mib / MIB_PER_GIB).toFixed(GIB_DECIMALS);

// The last reading taken at or before the step, by binary search over the readings' steps.
const readingAt = (steps, step) => {
  let low = 0;
  let high = steps.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (steps[middle] <= step) low = middle;
    else high = middle - 1;
  }
  return low;
};

export class GpuPanel {
  constructor() {
    this.section = find("gpu").closest("section");
    this.rows = {};
    const names = ["power", "temperature", "busy", "memory"];
    find("gpu").replaceChildren(...names.map((name) => this.row(name)));
    this.energy = make("p", "note");
    find("gpu").append(this.energy);
  }

  row(name) {
    const row = make("div", "gauge");
    const label = make("span", "");
    const track = make("b", "");
    const fill = make("i", "");
    track.append(fill);
    row.append(label, track);
    this.rows[name] = { label, fill };
    return row;
  }

  set(name, text, part) {
    const { label, fill } = this.rows[name];
    label.textContent = text;
    fill.style.width = `${Math.min(1, Math.max(0, part ?? 0)) * HUNDRED}%`;
  }

  // A recording made before the GPU was watched has no readings, and the panel stays hidden.
  show(recording, step) {
    const { gpu } = recording.saved;
    this.section.hidden = !gpu;
    if (!gpu) return;
    gpu.mostWatts ??= Math.max(...gpu.watts.filter((watts) => watts !== null), 1);
    const at = readingAt(gpu.step, step);
    const watts = gpu.watts[at];
    const celsius = gpu.celsius[at];
    const busy = gpu.busy[at];
    const used = gpu.vramMiB[at];
    this.set(
      "power",
      watts === null ? `power ${MISSING}` : `power ${watts.toFixed(WATT_DECIMALS)} W`,
      watts / gpu.mostWatts,
    );
    this.set("temperature", `temperature ${celsius} °C`, celsius / HOTTEST_CELSIUS);
    this.set("busy", `busy ${busy} %`, busy / HUNDRED);
    this.set(
      "memory",
      `memory ${gib(used)} of ${gib(gpu.vramTotalMiB)} GiB`,
      used / gpu.vramTotalMiB,
    );
    const energy = gpu.wattHours[at].toFixed(WATT_HOUR_DECIMALS);
    this.energy.textContent = `${energy} Wh used so far on ${gpu.name}, read every ${gpu.sampleMs} ms`;
  }
}
