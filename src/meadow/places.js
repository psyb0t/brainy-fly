// An open meadow with food, dung and mushrooms in it. Lengths are in centimetres, as in world.js.
"use strict";

const { TILE, VIEW_REACH, World, nearestCopy, randomFrom } = require("./world.js");

const ROWS = 3;
const SPACING = TILE / ROWS;
const JITTER = 2.5;
// Plants stay below the fly's cruising height and leave room around every place.
const TALLEST_PLANT = 1.3;
const CLEAR_AROUND = 1.9;
const PLANTS = ["grass", "pebble"];
const PLACE_SEED_STEP = 1000;

// smell is the drive of the smell cells right at the place, in Hz, and carry how many centimetres
// it takes to fade to about a third. sugar is the drive of the taste cells.
const KINDS = {
  fruit: { name: "a rotten fruit", smell: 60, carry: 5.5, sugar: 150 },
  vinegar: { name: "a drop of vinegar", smell: 65, carry: 6, sugar: 110 },
  strong: { name: "a puddle of strong vinegar", smell: 160, carry: 5, sugar: 110 },
  dung: { name: "a pile of shit", smell: 45, carry: 4.5, sugar: 90 },
  mushroom: { name: "a mushroom", smell: 0, carry: 1, sugar: 0 },
};
const GROUND = { kind: "ground", name: "the ground", smell: 0, carry: 1, sugar: 0 };
const LAYOUT = [
  "fruit",
  "mushroom",
  "vinegar",
  "mushroom",
  "dung",
  "strong",
  "fruit",
  "vinegar",
  "mushroom",
];

// Parts sit at a height above their place. Blobs are round, stretched up or down by `tall`.
const PARTS = {
  fruit: [
    { kind: "blob", look: "fruit", z: 0.8, radius: 1.1, tall: 0.9, shade: 0.3 },
    { kind: "post", look: "stalk", bottom: 1.7, height: 0.45, radius: 0.05, tip: 0.04, shade: 0.2 },
  ],
  vinegar: [{ kind: "blob", look: "vinegar", z: 0.1, radius: 1.2, tall: 1.05, shade: 0.62 }],
  strong: [{ kind: "blob", look: "strong", z: 0.1, radius: 1.35, tall: 1.05, shade: 0.16 }],
  dung: [
    { kind: "blob", look: "dung", z: 0.2, radius: 1.2, tall: 0.6, shade: 0.13 },
    { kind: "blob", look: "dung", z: 0.75, radius: 0.85, tall: 0.6, shade: 0.15 },
    { kind: "blob", look: "dung", z: 1.2, radius: 0.48, tall: 0.75, shade: 0.17 },
  ],
  mushroom: [
    { kind: "post", look: "stalk", bottom: 0, height: 1.35, radius: 0.26, tip: 0.2, shade: 0.85 },
    { kind: "blob", look: "cap", z: 1.25, radius: 1.1, tall: 0.6, shade: 0.3 },
  ],
};

function shuffled(items, random) {
  const left = [...items];
  return items.map(() => left.splice(Math.floor(random() * left.length), 1)[0]);
}

// The way from one spot to the nearest copy of another.
function gapTo(from, to) {
  const x = nearestCopy(to.x, from.x) - from.x;
  const y = nearestCopy(to.y, from.y) - from.y;
  return { x, y, distance: Math.hypot(x, y) };
}

class OpenMeadow extends World {
  constructor(seed) {
    super(seed);
    const random = randomFrom(seed + PLACE_SEED_STEP);
    const middle = (step) => (step + 0.5) * SPACING + (random() * 2 - 1) * JITTER;
    this.places = shuffled(LAYOUT, random).map((kind, number) => {
      const spot = { x: middle(number % ROWS), y: middle(Math.floor(number / ROWS)) };
      const parts = PARTS[kind].map((part) => ({ ...part, ...spot }));
      return { kind, ...spot, ...KINDS[kind], parts };
    });
    const isClear = (thing) =>
      this.places.every((place) => gapTo(place, thing).distance > CLEAR_AROUND);
    const plants = this.things
      .filter((thing) => PLANTS.includes(thing.look) && isClear(thing))
      .map((thing) =>
        thing.kind === "post"
          ? { ...thing, height: Math.min(thing.height, TALLEST_PLANT * (0.5 + thing.shade)) }
          : thing,
      );
    this.things = [...plants, ...this.places.flatMap(({ parts }) => parts)];
  }

  around(fly) {
    return this.things
      .map((thing) => ({
        ...thing,
        x: nearestCopy(thing.x, fly.x),
        y: nearestCopy(thing.y, fly.y),
      }))
      .filter((thing) => Math.hypot(thing.x - fly.x, thing.y - fly.y) <= VIEW_REACH);
  }

  // How high the ground or the thing standing on it is here, and which place that is.
  surface(at) {
    let best = { height: 0, place: GROUND };
    for (const place of this.places) {
      for (const part of place.parts) {
        const { distance } = gapTo(at, part);
        if (part.kind !== "blob" || distance >= part.radius) continue;
        const height = part.z + part.tall * Math.sqrt(part.radius ** 2 - distance ** 2);
        if (height > best.height) best = { height, place };
      }
    }
    return best;
  }
}

module.exports = { OpenMeadow, gapTo };
