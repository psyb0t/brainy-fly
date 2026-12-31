// A fly left alone in the open meadow. Its body gets hungry, tired and full, which only turns its
// senses up or down. What it does then is read from the cells of its two brains.
"use strict";

const { Flight } = require("./flight.js");
const { Nearness } = require("../eye/nearness.js");
const { gapTo } = require("./places.js");
const { Senses } = require("../eye/senses.js");
const { landOn } = require("./world.js");

const STEP_SECONDS = 0.02;
const STATES = { flying: "flying", landing: "landing", standing: "standing", leaving: "leaving" };

// The body. A fly's whole day is squeezed into a minute or so.
const START = { hunger: 0.75, tired: 0.25, bowel: 0.55 };
const HUNGRY_SECONDS = 70;
const TIRED_SECONDS = 32;
const REST_SECONDS = 7;
const EAT_SECONDS = 6;
const DIGEST_SECONDS = 8;
const SHIT_AFTER_SECONDS = 1.2;

// Flight.
const CRUISE_SPEED = 1.1;
const CRUISE_HEIGHT = 2.2;
const LEVELLING = 0.8;
const STEERING = 0.5;
const CLEARANCE = 0.35;
const LANDING_SPEED = [0.55, 0, -0.9];
const LEAVING_SPEED = [0.4, 0, 2];
const JUMPING_SPEED = [0.6, 0, 5];
// A takeoff ends this far above whatever is below.
const TAKEOFF_HEIGHT = 1.6;
// The lowest claw of the body model is this far below its middle when it stands.
const STAND_HEIGHT = 0.132;

// Flies turn in quick jerks and are blind to motion meanwhile.
const TURN_EVERY_SECONDS = 0.45;
const TURN_SECONDS = 0.12;
const BLIND_SECONDS = 0.16;
const LEAST_TURN = 0.12;
const LARGEST_TURN = 1.1;
const TURN_PER_SMELL_HZ = 0.022;
const TURN_PER_NEAR_HZ = 0.012;
// Between these the pull of a smell fades and turns into a push.
const TOO_STRONG_HZ = [35, 75];
// The readout of the smell's side leans right by this much without any smell, measured over a
// flight, and the lean is gone once both sides together smell this much.
const SIDE_LEAN_HZ = 13;
const LEAN_GONE_HZ = 60;

// Senses into brain cells, in Hz. The two sides of the nose differ far more than on a real fly.
const NOSE_SIDES = 0.6;
const NOSE_HIGHEST_HZ = 150;
const NOSE_USED_TO_SECONDS = 7;
const NOSE_USED_TO = 0.5;
const NEAR_FROM = 0.2;
const NEAR_HZ = 260;
// Between these food smells raise a hungry fly's wish to land from nothing to all of it.
const TEMPTING_HZ = [20, 50];
const NEAR_HIGHEST_HZ = 80;
const SUDDEN_FROM = 0.05;
const SUDDEN_HZ = 900;
const SUDDEN_HIGHEST_HZ = 80;
const BREEZE_HZ = 40;
const BREEZE_EVERY_SECONDS = 6;
const BREEZE_SECONDS = 1.6;
const LOOM_SMOOTH = 0.35;

// How loud the brain's cells must get before the body follows, in Hz.
const LAND_HZ = 60;
// A landing is called off when the landing cell falls below this well above the surface.
const KEEP_LANDING_HZ = 12;
const TOO_LATE_HEIGHT = 0.7;
const JUMP_HZ = 40;
const EAT_HZ = 2;
// Between the command cells of a still standing fly (about 190 Hz) and one in a breeze (about 460).
const GO_HZ = 300;
const SETTLE_SECONDS = 1.8;
// The eye brain twitches when it starts.
const WAKING_SECONDS = 1;

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

class Wanderer {
  // parts that are switched off in `without` ("nose", "landing") show what the brain does with them.
  constructor({ eye, calibration, near, world, at, without = [] }) {
    this.world = world;
    this.eye = eye;
    this.calibration = calibration;
    this.without = without;
    this.cells = { types: ["T4a", "T4b", "T4c", "T4d", "T5a", "T5b", "T5c", "T5d"] };
    this.cells.columns = eye.columns;
    this.senses = new Senses(eye, this.cells, landOn);
    this.nearness = new Nearness(near);
    this.flight = new Flight({ z: CRUISE_HEIGHT, heading: 0, ...at }, STAND_HEIGHT);
    this.body = { ...START };
    this.state = STATES.flying;
    this.time = 0;
    this.since = 0;
    this.on = null;
    this.above = CRUISE_HEIGHT;
    this.usedTo = [0, 0];
    this.near = [0, 0];
    this.matched = [0, 0, 0];
    this.said = [0, 0, 0];
    this.arms = [0, 0, 0, 0];
    this.loom = 0;
    this.turnRate = 0;
    this.turnUntil = 0;
    this.nextTurn = 0;
    this.blindUntil = WAKING_SECONDS;
    this.isEating = false;
    this.hasJumped = false;
    this.brain = {};
    this.events = [];
    this.turds = [];
  }

  tell(what, about) {
    this.events.push({ time: this.time, what, about });
  }

  enter(state) {
    this.state = state;
    this.since = this.time;
  }

  // Move for one step and return the picture on the eye.
  fly() {
    this.time += STEP_SECONDS;
    const { flight } = this;
    if (this.time < this.turnUntil) flight.fly.heading += this.turnRate * STEP_SECONDS;
    if (this.state !== STATES.standing) flight.move(this.wantedSpeed(), STEP_SECONDS);
    this.touch();
    this.live();
    this.light = this.eye.look(this.world, flight.fly);
    return this.light;
  }

  wantedSpeed() {
    if (this.state === STATES.landing) return LANDING_SPEED;
    if (this.state === STATES.leaving) return this.hasJumped ? JUMPING_SPEED : LEAVING_SPEED;
    const levelling = LEVELLING * Math.log(CRUISE_HEIGHT / this.flight.fly.z);
    return [CRUISE_SPEED, -STEERING * this.said[1], levelling - STEERING * this.said[2]];
  }

  // Keep the fly on top of things, and stop it there when it is landing.
  touch() {
    const { fly, speed } = this.flight;
    const { height, place } = this.world.surface(fly);
    if (this.state === STATES.landing && fly.z <= height + STAND_HEIGHT) {
      fly.z = height + STAND_HEIGHT;
      speed.fill(0);
      this.on = place;
      this.enter(STATES.standing);
      this.tell("landed", place.name);
      return;
    }
    if (this.state === STATES.flying) fly.z = Math.max(fly.z, height + CLEARANCE);
    this.above = fly.z - height;
  }

  // The body's own clockwork, none of it from the brain: hunger, tiredness and the gut.
  live() {
    const { body } = this;
    const isStanding = this.state === STATES.standing;
    const tiring = isStanding ? -1 / REST_SECONDS : 1 / TIRED_SECONDS;
    body.tired = clamp(body.tired + tiring * STEP_SECONDS, 0, 1);
    const hungering = this.isEating ? -1 / EAT_SECONDS : 1 / HUNGRY_SECONDS;
    body.hunger = clamp(body.hunger + hungering * STEP_SECONDS, 0, 1);
    if (this.isEating) body.bowel = clamp(body.bowel + STEP_SECONDS / DIGEST_SECONDS, 0, 1);
    if (!isStanding || body.bowel < 1 || this.time - this.since < SHIT_AFTER_SECONDS) return;
    body.bowel = 0;
    const { heading, x, y, z } = this.flight.fly;
    this.turds.push({ x, y, z: z - STAND_HEIGHT, heading, time: this.time });
    this.tell("shat", this.on.name);
  }

  // Take the eye brain's answer and return how hard every sense drives the whole brain.
  feel({ flow, firing }) {
    this.flow = flow;
    this.cells.firing = firing;
    const near = this.nearness.read(firing);
    const isBlind = this.time < this.blindUntil || this.state === STATES.standing;
    if (!isBlind) {
      this.near = near;
      this.listen(flow);
    }
    const { hunger, tired } = this.body;
    const isStanding = this.state === STATES.standing;
    const awake = isStanding ? (1 - tired) ** 2 : 1;
    const smells = this.sniff().map((hz) => hz * hunger * awake);
    // Landing cells only listen in flight, and more so for a tired fly or a hungry one near food.
    const [dull, tempting] = TEMPTING_HZ;
    const tempted = clamp((Math.max(...smells) - dull) / (tempting - dull), 0, 1);
    const want = Math.max(tired ** 2, hunger * tempted);
    const isInFlight = this.state === STATES.flying || this.state === STATES.landing;
    const isFlying = isInFlight && !this.without.includes("landing");
    const [nearLeft, nearRight] = this.near.map((value) =>
      isFlying ? clamp((value - NEAR_FROM) * NEAR_HZ * want, 0, NEAR_HIGHEST_HZ) : 0,
    );
    const sudden = isStanding ? 0 : (this.loom - SUDDEN_FROM) * SUDDEN_HZ;
    const isBreezy = this.time % BREEZE_EVERY_SECONDS < BREEZE_SECONDS;
    this.felt = {
      smellLeft: smells[0],
      smellRight: smells[1],
      nearLeft,
      nearRight,
      sudden: clamp(sudden, 0, SUDDEN_HIGHEST_HZ),
      sugar: isStanding ? this.on.sugar * hunger : 0,
      bitter: 0,
      wind: isStanding && isBreezy ? BREEZE_HZ * awake : 0,
    };
    return this.felt;
  }

  // Smell at the left and right antenna. A nose gets used to a smell that stays.
  sniff() {
    if (this.without.includes("nose")) return [0, 0];
    const { fly } = this.flight;
    const smells = [0, 0];
    for (const place of this.world.places) {
      const { distance, x, y } = gapTo(fly, place);
      const level = place.smell * Math.exp(-distance / place.carry);
      const left = (y * Math.cos(fly.heading) - x * Math.sin(fly.heading)) / Math.max(distance, 1);
      smells[0] += level * (1 + NOSE_SIDES * left);
      smells[1] += level * (1 - NOSE_SIDES * left);
    }
    return smells.map((level, side) => {
      this.usedTo[side] += (STEP_SECONDS / NOSE_USED_TO_SECONDS) * (level - this.usedTo[side]);
      return clamp(level - NOSE_USED_TO * this.usedTo[side], 0, NOSE_HIGHEST_HZ);
    });
  }

  // The fly's own drift and anything rushing at it, as in pilot.js.
  listen(flow) {
    const { smooth, stillLevels, weights } = this.calibration;
    this.senses.match(flow).forEach((value, place) => {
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

  // Do what the whole brain's cells say.
  act(answer) {
    const smell = this.felt.smellLeft + this.felt.smellRight;
    const lean = SIDE_LEAN_HZ * Math.max(0, 1 - smell / LEAN_GONE_HZ);
    const brain = { ...answer, smellSide: answer.smellSide - lean };
    this.brain = brain;
    const passed = this.time - this.since;
    const eats = this.state === STATES.standing && brain.eat >= EAT_HZ && this.on.sugar > 0;
    const hasEatenHere = this.events.some(({ time, what }) => what === "ate" && time >= this.since);
    if (eats && !hasEatenHere) this.tell("ate", this.on.name);
    this.isEating = eats;
    if (this.state === STATES.leaving && this.above >= TAKEOFF_HEIGHT) this.enter(STATES.flying);
    const isTooLate = this.above < TOO_LATE_HEIGHT;
    if (this.state === STATES.landing && brain.land < KEEP_LANDING_HZ && !isTooLate) {
      this.enter(STATES.flying);
    }
    if (this.state === STATES.standing) {
      const wantsToGo = brain.commands >= GO_HZ && !eats && passed >= SETTLE_SECONDS;
      if (!wantsToGo) return;
      this.tell("left", this.on.name);
      this.hasJumped = false;
      this.enter(STATES.leaving);
      return;
    }
    if (brain.jump >= JUMP_HZ && this.state !== STATES.leaving) {
      this.tell("jumped", "something rushing at it");
      this.hasJumped = true;
      this.enter(STATES.leaving);
      return;
    }
    if (this.state !== STATES.flying) return;
    if (brain.land >= LAND_HZ) {
      this.enter(STATES.landing);
      return;
    }
    this.steer(brain);
  }

  steer({ nearSide, smellSide, tooStrong }) {
    if (this.time < this.nextTurn) return;
    const [fades, pushes] = TOO_STRONG_HZ;
    const pull = 1 - (2 * clamp(tooStrong - fades, 0, pushes - fades)) / (pushes - fades);
    const turn = TURN_PER_SMELL_HZ * smellSide * pull + TURN_PER_NEAR_HZ * nearSide;
    if (Math.abs(turn) < LEAST_TURN) return;
    // Right is positive for the brain, left for the heading.
    this.turnRate = -clamp(turn, -LARGEST_TURN, LARGEST_TURN) / TURN_SECONDS;
    this.turnUntil = this.time + TURN_SECONDS;
    this.blindUntil = this.turnUntil + BLIND_SECONDS;
    this.nextTurn = this.time + TURN_EVERY_SECONDS;
  }
}

module.exports = { GO_HZ, EAT_HZ, JUMP_HZ, LAND_HZ, STATES, STEP_SECONDS, Wanderer };
