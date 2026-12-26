// The fly's body as a moving point. Speeds are in heights per second, so the ground always slides
// over the eye at the same pace whatever the height.
"use strict";

// How long the body takes to follow a push.
const FOLLOW_SECONDS = 0.1;
const LOWEST = 0.6;
const HIGHEST = 7;
const START_HEIGHT = 1.8;
const BALL_RADIUS = 1;
// Radius over closing speed, the usual measure of how sudden a looming object is.
const BALL_SUDDENNESS = 0.12;
const BALL_FIRST_DEGREES = 10;
// The ball stops this many radii short of the eye.
const BALL_NEAREST = 1.25;

const ballStart = () => BALL_RADIUS / Math.sin((BALL_FIRST_DEGREES / 2) * (Math.PI / 180));

class Flight {
  constructor(at = {}, lowest = LOWEST) {
    this.lowest = lowest;
    this.fly = { x: 0, y: 0, z: START_HEIGHT, bank: 0, ...at };
    this.speed = [0, 0, 0];
  }

  // Move for a moment toward the wanted speeds: ahead, to the right, up.
  move(wanted, seconds) {
    const { fly, speed } = this;
    const part = 1 - Math.exp(-seconds / FOLLOW_SECONDS);
    wanted.forEach((value, axis) => {
      speed[axis] += part * (value - speed[axis]);
    });
    const height = fly.z;
    const { heading = 0 } = fly;
    const [ahead, right] = [speed[0] * height * seconds, speed[1] * height * seconds];
    fly.x += ahead * Math.cos(heading) + right * Math.sin(heading);
    fly.y += ahead * Math.sin(heading) - right * Math.cos(heading);
    const climbed = height * Math.exp(speed[2] * seconds);
    fly.z = Math.min(HIGHEST, Math.max(this.lowest, climbed));
    if (fly.z !== climbed) speed[2] = 0;
  }
}

// A ball thrown at the fly's face, seconds after the throw. It keeps up with the fly.
function ballAhead(fly, seconds, { shade = 0.05, leaving = false, aside = 0 } = {}) {
  const travelled = (seconds * BALL_RADIUS) / BALL_SUDDENNESS;
  const nearest = BALL_NEAREST * BALL_RADIUS;
  const distance = leaving ? nearest + travelled : Math.max(nearest, ballStart() - travelled);
  return {
    kind: "blob",
    look: "ball",
    x: fly.x + distance,
    y: fly.y - aside,
    z: fly.z,
    radius: BALL_RADIUS,
    tall: 1,
    shade,
  };
}

const BALL_SECONDS = ((ballStart() - BALL_NEAREST * BALL_RADIUS) * BALL_SUDDENNESS) / BALL_RADIUS;

if (typeof module !== "undefined") {
  module.exports = {
    BALL_RADIUS,
    BALL_SECONDS,
    BALL_SUDDENNESS,
    Flight,
    HIGHEST,
    LOWEST,
    START_HEIGHT,
    ballAhead,
    ballStart,
  };
}
