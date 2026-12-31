// Open a recorded flight from the page and look up any moment in it.

// flight.json keeps its numbers in this order. day.json names its own.
const FLIGHT_TRACKS = [
  "x",
  "y",
  "z",
  "speedAhead",
  "speedRight",
  "speedUp",
  "saidRight",
  "saidUp",
  "loom",
];

const mix = (one, other, part) => one + (other - one) * part;
const bytes = (text) => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));

// The page holds each recording gzipped and in base64.
export const unpack = async (id) => {
  const packed = new Blob([bytes(document.getElementById(id).textContent.trim())]);
  const stream = packed.stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).json();
};

export class Recording {
  constructor(saved) {
    this.saved = saved;
    this.tracks = saved.tracks ?? FLIGHT_TRACKS;
    this.steps = saved.numbers.length;
    this.length = this.steps * saved.stepSeconds;
    this.end = this.length - saved.stepSeconds;
    this.light = bytes(saved.light);
    this.right = new Int8Array(bytes(saved.right).buffer);
    this.up = new Int8Array(bytes(saved.up).buffer);
  }

  // Every step's value of one track.
  curve(track) {
    const place = this.tracks.indexOf(track);
    return this.saved.numbers.map((numbers) => numbers[place]);
  }

  // Everything recorded, at a moment between two steps.
  at(time) {
    const { balls, numbers, states, stepSeconds, tryouts } = this.saved;
    const place = Math.min(this.steps - 1, Math.max(0, time / stepSeconds));
    const step = Math.floor(place);
    const next = Math.min(this.steps - 1, step + 1);
    const part = place - step;
    const values = this.tracks.map((track, number) => [
      track,
      mix(numbers[step][number], numbers[next][number], part),
    ]);
    const ball = balls?.[step];
    const later = balls?.[next] ?? ball;
    const [x, y, z, shade] = ball?.map((value, axis) => mix(value, later[axis], part)) ?? [];
    return {
      heading: 0,
      ...Object.fromEntries(values),
      time,
      step,
      state: states?.[step],
      tryout: tryouts?.[step],
      ball: ball && { x, y, z, shade, radius: 1 },
    };
  }
}
