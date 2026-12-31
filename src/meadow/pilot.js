// The fly in its meadow: outside pushes, what its brain says about them, and what it does then.
"use strict";

const { BALL_RADIUS, BALL_SUDDENNESS, Flight, START_HEIGHT, ballStart } = require("./flight.js");
const { MOTION_CELLS } = require("../eye/eye_gpu.js");
const { Senses } = require("../eye/senses.js");
const { World, landOn } = require("./world.js");

const BRAIN_STEP_SECONDS = 0.02;
const CRUISE = 0.5;
const PUSH = 1.2;
// How strongly the fly flies against the drift its own brain reports, sideways and up.
const STEERING = 0.7;
// How strongly it returns to its usual height while nothing pushes it.
const LEVELLING = 0.6;
const PASS_ASIDE = 4;
const BALL_GONE = -9;
const FLY_RADIUS = 0.12;
const LOOM_SMOOTH = 0.35;
// Halfway between the loudest false alarm and the quietest real ball of measure.js's meadows.
const LOOM_LEVEL = 0.05;
const JUMP_SECONDS = 0.35;
const JUMP_SPEED = [0, 3, 6];
const FALL_SECONDS = 0.8;
const FALL_SPEED = [-1.5, 0, -1.5];
const CLEAR_MOTION = 0.3;
const PUSH_SECONDS = 1.3;
const BALL_WATCH_SECONDS = 1.6;
// The brain needs a moment before its answer to a push counts.
const JUDGE_FROM_SECONDS = 0.2;

const SAYS = { up: "up", down: "down", left: "left", right: "right", ball: "ball", calm: "calm" };

// push is ahead, to the right, up. expect is what a fly that sees everything would say.
const TRYOUTS = [
  { name: "Push it up", push: [0, 0, PUSH], expect: SAYS.up },
  { name: "Push it down", push: [0, 0, -PUSH], expect: SAYS.down },
  { name: "Wind from the left", push: [0, PUSH, 0], expect: SAYS.right },
  { name: "Wind from the right", push: [0, -PUSH, 0], expect: SAYS.left },
  { name: "Black ball at its face", ball: { shade: 0.05 }, expect: SAYS.ball },
  { name: "White ball at its face", ball: { shade: 0.98 }, expect: SAYS.ball },
  { name: "Ball flying past", ball: { shade: 0.05, aside: PASS_ASIDE }, expect: SAYS.calm },
  { name: "Leave it alone", expect: SAYS.calm },
];

class Pilot {
  constructor(eye, calibration, seed) {
    this.eye = eye;
    this.calibration = calibration;
    const cells = MOTION_CELLS.length * eye.columns;
    this.brain = {
      types: MOTION_CELLS,
      columns: eye.columns,
      firing: new Float32Array(cells),
    };
    this.senses = new Senses(eye, this.brain, landOn);
    this.world = new World(seed);
    this.flight = new Flight();
    this.time = 0;
    this.matched = [0, 0, 0];
    this.arms = [0, 0, 0, 0];
    this.said = [0, 0, 0];
    this.loom = 0;
    this.event = null;
    this.ball = null;
    this.jumpUntil = 0;
    this.fallUntil = 0;
    this.jumpSide = 1;
  }

  begin(tryout) {
    this.event = {
      tryout,
      since: this.time,
      total: [0, 0],
      steps: 0,
      noticed: null,
      wasHit: false,
    };
    if (!tryout.ball) return;
    const { fly } = this.flight;
    const { aside = 0, shade } = tryout.ball;
    this.ball = {
      kind: "blob",
      look: "ball",
      ahead: ballStart(),
      x: fly.x + ballStart(),
      y: fly.y - aside,
      z: fly.z,
      radius: BALL_RADIUS,
      tall: 1,
      shade,
    };
  }

  // Move for one step and return the picture on the eye.
  fly() {
    this.time += BRAIN_STEP_SECONDS;
    this.flight.move(this.wantedSpeed(), BRAIN_STEP_SECONDS);
    this.moveBall();
    this.light = this.eye.look(this.world, this.flight.fly, this.ball ? [this.ball] : []);
    return this.light;
  }

  // Take the brain's answer to that picture. Returns the verdict when a tryout ends.
  hear({ flow, firing }) {
    this.flow = flow;
    this.brain.firing = firing;
    this.listen();
    this.react();
    return this.judge();
  }

  wantedSpeed() {
    if (this.time < this.fallUntil) return FALL_SPEED;
    if (this.time < this.jumpUntil) {
      return [CRUISE, JUMP_SPEED[1] * this.jumpSide, JUMP_SPEED[2]];
    }
    const [ahead, right, up] = this.event?.tryout.push ?? [0, 0, 0];
    const levelling = up === 0 ? LEVELLING * Math.log(START_HEIGHT / this.flight.fly.z) : 0;
    return [
      CRUISE + ahead,
      right - STEERING * this.said[1],
      up - STEERING * this.said[2] + levelling,
    ];
  }

  moveBall() {
    const { ball } = this;
    if (!ball) return;
    const { fly } = this.flight;
    ball.ahead -= (BALL_RADIUS * BRAIN_STEP_SECONDS) / BALL_SUDDENNESS;
    ball.x = fly.x + ball.ahead;
    if (ball.ahead < BALL_GONE) {
      this.ball = null;
      return;
    }
    const gap = Math.hypot(ball.ahead, ball.y - fly.y, ball.z - fly.z);
    if (gap > ball.radius + FLY_RADIUS || this.fallUntil > this.time) return;
    this.fallUntil = this.time + FALL_SECONDS;
    if (this.event) this.event.wasHit = true;
  }

  // Read the brain: the ground's motion as the fly's own flight, and the four looming arms.
  listen() {
    const { smooth, stillLevels, weights } = this.calibration;
    this.senses.match(this.flow).forEach((value, place) => {
      this.matched[place] += smooth * (value - this.matched[place]);
    });
    const inputs = [...this.matched, 1];
    this.said = this.said.map((_, place) =>
      inputs.reduce((sum, value, row) => sum + value * weights[row][place], 0),
    );
    this.senses.spread().forEach((arm, place) => {
      this.arms[place] += LOOM_SMOOTH * (arm - stillLevels[place] - this.arms[place]);
    });
    this.loom = Math.max(0, Math.min(...this.arms));
  }

  react() {
    if (this.loom < LOOM_LEVEL || this.time < this.fallUntil) return;
    if (this.event) this.event.noticed ??= this.time - this.event.since;
    if (this.time < this.jumpUntil) return;
    this.jumpUntil = this.time + JUMP_SECONDS;
    this.jumpSide = -this.jumpSide;
  }

  judge() {
    const { event } = this;
    if (!event) return null;
    const since = this.time - event.since;
    if (since > JUDGE_FROM_SECONDS) {
      event.total[0] += this.said[1];
      event.total[1] += this.said[2];
      event.steps += 1;
    }
    if (since < (event.tryout.ball ? BALL_WATCH_SECONDS : PUSH_SECONDS)) return null;
    this.event = null;
    const { name, expect } = event.tryout;
    return { name, expect, said: this.answerOf(event), wasHit: event.wasHit, since: event.since };
  }

  answerOf({ noticed, steps, total }) {
    if (noticed !== null) return SAYS.ball;
    const [right, up] = total.map((value) => value / steps);
    if (Math.max(Math.abs(right), Math.abs(up)) < CLEAR_MOTION) return SAYS.calm;
    if (Math.abs(right) > Math.abs(up)) return right > 0 ? SAYS.right : SAYS.left;
    return up > 0 ? SAYS.up : SAYS.down;
  }
}

module.exports = { BRAIN_STEP_SECONDS, CLEAR_MOTION, LOOM_LEVEL, Pilot, TRYOUTS };
