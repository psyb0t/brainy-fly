// A small meadow and the fly's eye in it. The page draws the same objects this file traces rays at.
// Lengths are in centimetres. x points forward, y to the left and z up. The meadow repeats.
"use strict";

const TILE = 48;
const TEXTURE_SIZE = 512;
const VIEW_REACH = 16;
// Neighbouring eye columns look 5.8 degrees apart.
const COLUMN_RADIANS = (5.8 * Math.PI) / 180;
const RAYS_PER_COLUMN = 7;
// Each column averages over a disc of about its own width.
const RAY_SPREAD = 0.4;
const SUN = [-0.35, 0.45, 0.82];
const AMBIENT = 0.6;
const SKY_SHADE = 0.72;
const SKY_CONTRAST = 0.09;
const GROUND_SHADE = 0.4;
const GROUND_CONTRAST = 0.17;
const CLOUD_SCALE = 6;
const COUNTS = { grass: 520, daisies: 60, mushrooms: 26, pebbles: 150 };
// Plants closer to the flight line than this lie flat, so the fly never flies through one.
const FLAT_WITHIN = 0.45;
const UPRIGHT_FROM = 1.1;
const FAR = 1e9;

// A small seeded random generator (mulberry32), so every meadow can be drawn again.
function randomFrom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

const wrap = (value, size) => ((value % size) + size) % size;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

// Square texture that repeats without a seam: patches of every size, the larger ones stronger.
function makePatches(random) {
  const size = TEXTURE_SIZE;
  const total = new Float32Array(size * size);
  for (let cells = 8, strength = 1; cells <= size / 2; cells *= 2, strength *= 0.62) {
    const corners = Float32Array.from({ length: cells * cells }, () => random() - 0.5);
    const at = (row, aside) => corners[(row % cells) * cells + (aside % cells)];
    for (let row = 0; row < size; row += 1) {
      const down = (row / size) * cells;
      const top = Math.floor(down);
      const low = down - top;
      const rowPart = low * low * (3 - 2 * low);
      for (let aside = 0; aside < size; aside += 1) {
        const across = (aside / size) * cells;
        const left = Math.floor(across);
        const part = across - left;
        const asidePart = part * part * (3 - 2 * part);
        const upper = at(top, left) * (1 - asidePart) + at(top, left + 1) * asidePart;
        const lower = at(top + 1, left) * (1 - asidePart) + at(top + 1, left + 1) * asidePart;
        total[row * size + aside] += strength * (upper * (1 - rowPart) + lower * rowPart);
      }
    }
  }
  const mean = total.reduce((sum, value) => sum + value, 0) / total.length;
  const spread = Math.sqrt(
    total.reduce((sum, value) => sum + (value - mean) ** 2, 0) / total.length,
  );
  return total.map((value) => clamp((value - mean) / spread, -2.5, 2.5));
}

// The texture and its halved copies, so far ground blurs instead of flickering.
class Texture {
  constructor(values) {
    this.levels = [{ size: TEXTURE_SIZE, values }];
    while (this.levels.at(-1).size > 4) {
      const { size, values: fine } = this.levels.at(-1);
      const half = size / 2;
      const coarse = new Float32Array(half * half);
      for (let row = 0; row < half; row += 1) {
        for (let aside = 0; aside < half; aside += 1) {
          const corner = 2 * row * size + 2 * aside;
          coarse[row * half + aside] =
            (fine[corner] + fine[corner + 1] + fine[corner + size] + fine[corner + size + 1]) / 4;
        }
      }
      this.levels.push({ size: half, values: coarse });
    }
  }

  // Value at a place given in tiles, averaged over about width tiles.
  at(across, down, width) {
    const wanted = Math.log2(Math.max(width * TEXTURE_SIZE, 1));
    const level = Math.min(Math.round(wanted), this.levels.length - 1);
    const { size, values } = this.levels[level];
    const column = wrap(across, 1) * size - 0.5;
    const row = wrap(down, 1) * size - 0.5;
    const left = Math.floor(column);
    const top = Math.floor(row);
    const right = column - left;
    const low = row - top;
    const pick = (y, x) => values[wrap(y, size) * size + wrap(x, size)];
    return (
      (pick(top, left) * (1 - right) + pick(top, left + 1) * right) * (1 - low) +
      (pick(top + 1, left) * (1 - right) + pick(top + 1, left + 1) * right) * low
    );
  }
}

// Posts are upright and may taper to a point. Blobs are round, stretched up or down by `tall`.
function plant(random) {
  const things = [];
  const somewhere = () => ({ x: random() * TILE, y: random() * TILE });
  const between = (low, high) => low + random() * (high - low);
  for (let number = 0; number < COUNTS.grass; number += 1) {
    const height = between(0.6, 3.6);
    things.push({
      kind: "post",
      look: "grass",
      ...somewhere(),
      bottom: 0,
      height,
      radius: between(0.04, 0.09) * (1 + height / 4),
      tip: 0.004,
      shade: between(0.12, 0.5),
    });
  }
  for (let number = 0; number < COUNTS.daisies; number += 1) {
    const place = somewhere();
    const height = between(1, 3.4);
    const radius = between(0.2, 0.38);
    things.push(
      {
        kind: "post",
        look: "stem",
        ...place,
        bottom: 0,
        height,
        radius: 0.04,
        tip: 0.03,
        shade: 0.25,
      },
      { kind: "blob", look: "daisy", ...place, z: height, radius, tall: 0.45, shade: 0.95 },
    );
  }
  for (let number = 0; number < COUNTS.mushrooms; number += 1) {
    const place = somewhere();
    const height = between(0.5, 1.6);
    const radius = height * between(0.4, 0.6);
    things.push(
      {
        kind: "post",
        look: "stalk",
        ...place,
        bottom: 0,
        height,
        radius: height * 0.14,
        tip: height * 0.1,
        shade: 0.85,
      },
      { kind: "blob", look: "cap", ...place, z: height, radius, tall: 0.55, shade: 0.3 },
    );
  }
  for (let number = 0; number < COUNTS.pebbles; number += 1) {
    const radius = between(0.06, 0.3);
    things.push({
      kind: "blob",
      look: "pebble",
      ...somewhere(),
      z: 0,
      radius,
      tall: 0.7,
      shade: between(0.15, 0.85),
    });
  }
  return things;
}

// How much of its size a plant keeps this far to the side of the fly.
const uprightness = (aside) =>
  clamp((Math.abs(aside) - FLAT_WITHIN) / (UPRIGHT_FROM - FLAT_WITHIN), 0.02, 1);

// The nearest copy of a place in the repeating meadow.
const nearestCopy = (value, middle) => middle + wrap(value - middle + TILE / 2, TILE) - TILE / 2;

class World {
  constructor(seed) {
    const random = randomFrom(seed);
    this.ground = new Texture(makePatches(random));
    this.clouds = new Texture(makePatches(random));
    this.things = plant(random);
  }

  groundShade(x, y, width) {
    return GROUND_SHADE + GROUND_CONTRAST * this.ground.at(x / TILE, y / TILE, width / TILE);
  }

  skyShade(direction) {
    const flat = 1 / (direction[2] + 0.35);
    const across = (direction[0] * flat) / CLOUD_SCALE;
    const down = (direction[1] * flat) / CLOUD_SCALE;
    return SKY_SHADE + SKY_CONTRAST * this.clouds.at(across, down, (0.1 * flat) / CLOUD_SCALE);
  }

  // The plants around the fly, moved to their nearest copy and flattened along its path.
  around(fly) {
    const near = [];
    for (const thing of this.things) {
      const x = nearestCopy(thing.x, fly.x);
      const y = nearestCopy(thing.y, fly.y);
      if (Math.hypot(x - fly.x, y - fly.y) > VIEW_REACH) continue;
      const kept = uprightness(y - fly.y);
      near.push(
        thing.kind === "post"
          ? { ...thing, x, y, height: thing.height * kept }
          : { ...thing, x, y, z: thing.z * kept, radius: thing.radius * kept },
      );
    }
    return near;
  }
}

// Distance along the ray to a post and the outward side there, or null.
function hitPost(post, eye, ray) {
  const x = eye[0] - post.x;
  const y = eye[1] - post.y;
  const narrowing = (post.radius - post.tip) / post.height;
  const wide = post.radius - narrowing * (eye[2] - post.bottom);
  const a = ray[0] ** 2 + ray[1] ** 2 - (narrowing * ray[2]) ** 2;
  const b = x * ray[0] + y * ray[1] + wide * narrowing * ray[2];
  const c = x * x + y * y - wide * wide;
  const inside = b * b - a * c;
  if (inside < 0 || a <= 0) return null;
  const distance = (-b - Math.sqrt(inside)) / a;
  const height = eye[2] + distance * ray[2] - post.bottom;
  if (distance <= 0 || height < 0 || height > post.height) return null;
  const side = [x + distance * ray[0], y + distance * ray[1], 0];
  const length = Math.hypot(side[0], side[1]) || 1;
  return { distance, facing: (side[0] * SUN[0] + side[1] * SUN[1]) / length };
}

function hitBlob(blob, eye, ray) {
  const x = eye[0] - blob.x;
  const y = eye[1] - blob.y;
  const z = (eye[2] - blob.z) / blob.tall;
  const up = ray[2] / blob.tall;
  const a = ray[0] ** 2 + ray[1] ** 2 + up * up;
  const b = x * ray[0] + y * ray[1] + z * up;
  const c = x * x + y * y + z * z - blob.radius ** 2;
  const inside = b * b - a * c;
  if (inside < 0) return null;
  const distance = (-b - Math.sqrt(inside)) / a;
  if (distance <= 0) return null;
  const side = [x + distance * ray[0], y + distance * ray[1], (z + distance * up) / blob.tall];
  const length = Math.hypot(...side) || 1;
  return { distance, facing: (side[0] * SUN[0] + side[1] * SUN[1] + side[2] * SUN[2]) / length };
}

const lit = (shade, facing) => shade * (AMBIENT + (1 - AMBIENT) * Math.max(facing, 0));

// The direction of a place on the eye, in columns to the right and up, for a level fly.
function lookThrough(right, up) {
  const away = Math.hypot(right, up);
  if (away === 0) return [1, 0, 0];
  const angle = away * COLUMN_RADIANS;
  const aside = Math.sin(angle) / away;
  return [Math.cos(angle), -right * aside, up * aside];
}

// Where on the eye a direction lands. The reverse of lookThrough.
function landOn(direction) {
  const length = Math.hypot(...direction);
  const angle = Math.acos(clamp(direction[0] / length, -1, 1));
  const side = Math.hypot(direction[1], direction[2]);
  const away = side === 0 ? 0 : angle / COLUMN_RADIANS / side;
  return [-direction[1] * away, direction[2] * away];
}

// Turn a direction with the fly's bank, right wing down positive, and then with its heading.
function turned(direction, { bank = 0, heading = 0 }) {
  const cos = Math.cos(bank);
  const sin = Math.sin(bank);
  const [ahead, left] = [direction[0], direction[1] * cos + direction[2] * sin];
  return [
    ahead * Math.cos(heading) - left * Math.sin(heading),
    ahead * Math.sin(heading) + left * Math.cos(heading),
    -direction[1] * sin + direction[2] * cos,
  ];
}

class Eye {
  constructor(u, v) {
    this.columns = u.length;
    this.right = v.map((value) => (value * Math.sqrt(3)) / 2);
    this.up = u.map((value, column) => -(value + v[column] / 2));
    this.middle = this.right.map((right, column) => lookThrough(right, this.up[column]));
    const spread = Array.from({ length: RAYS_PER_COLUMN }, (_, ray) => {
      if (ray === 0) return [0, 0];
      const angle = (ray / (RAYS_PER_COLUMN - 1)) * 2 * Math.PI;
      return [Math.cos(angle) * RAY_SPREAD, Math.sin(angle) * RAY_SPREAD];
    });
    this.rays = this.right.flatMap((right, column) =>
      spread.map(([aside, higher]) => lookThrough(right + aside, this.up[column] + higher)),
    );
    this.depth = new Float32Array(this.rays.length);
    this.shade = new Float32Array(this.rays.length);
  }

  // Brightness from 0 to 1 per column. balls are extra blobs, daylight scales everything.
  look(world, fly, balls = [], daylight = 1) {
    const eye = [fly.x, fly.y, fly.z];
    const rays = this.rays.map((ray) => turned(ray, fly));
    const middles = this.middle.map((ray) => turned(ray, fly));
    rays.forEach((ray, number) => {
      this.depth[number] = FAR;
      if (ray[2] >= -1e-3) {
        this.shade[number] = world.skyShade([ray[0], ray[1], Math.max(ray[2], 0)]);
        return;
      }
      const distance = eye[2] / -ray[2];
      const width = (distance * COLUMN_RADIANS * RAY_SPREAD) / -ray[2];
      this.depth[number] = distance;
      this.shade[number] = world.groundShade(
        eye[0] + distance * ray[0],
        eye[1] + distance * ray[1],
        width,
      );
    });
    for (const thing of [...world.around(fly), ...balls]) this.draw(thing, eye, rays, middles);
    const light = new Float32Array(this.columns);
    this.shade.forEach((shade, number) => {
      light[Math.floor(number / RAYS_PER_COLUMN)] += shade / RAYS_PER_COLUMN;
    });
    return light.map((value) => clamp(value * daylight, 0, 1));
  }

  draw(thing, eye, rays, middles) {
    const isPost = thing.kind === "post";
    const middle = isPost ? thing.bottom + thing.height / 2 : thing.z;
    const reach = isPost ? thing.height / 2 + thing.radius : thing.radius;
    const toward = [thing.x - eye[0], thing.y - eye[1], middle - eye[2]];
    const distance = Math.hypot(...toward);
    const halfWidth = distance > reach ? Math.asin(reach / distance) : Math.PI;
    const least = Math.cos(Math.min(halfWidth + COLUMN_RADIANS, Math.PI)) * distance;
    const hit = isPost ? hitPost : hitBlob;
    for (let column = 0; column < this.columns; column += 1) {
      const look = middles[column];
      if (look[0] * toward[0] + look[1] * toward[1] + look[2] * toward[2] < least) continue;
      const first = column * RAYS_PER_COLUMN;
      for (let number = first; number < first + RAYS_PER_COLUMN; number += 1) {
        const found = hit(thing, eye, rays[number]);
        if (!found || found.distance >= this.depth[number]) continue;
        this.depth[number] = found.distance;
        this.shade[number] = lit(thing.shade, found.facing);
      }
    }
  }
}

const shared = { World, Eye, lookThrough, landOn, uprightness, nearestCopy, randomFrom };
if (typeof module !== "undefined") {
  module.exports = {
    ...shared,
    AMBIENT,
    CLOUD_SCALE,
    COLUMN_RADIANS,
    GROUND_CONTRAST,
    GROUND_SHADE,
    SKY_CONTRAST,
    SKY_SHADE,
    SUN,
    TEXTURE_SIZE,
    TILE,
    VIEW_REACH,
  };
}
