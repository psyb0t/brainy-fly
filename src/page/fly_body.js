// The flybody fruit fly model in three.js: its parts hung together the way the model file says.
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  Quaternion,
  SRGBColorSpace,
  Vector3,
} from "three";

const POINT_STEPS = 65535;
// Real wings beat about 200 times a second, far too fast for a screen.
const FLAPS_PER_SECOND = 13;
const FLAP_REACH = 1.15;
const FLAP_TWIST = 0.7;
const NOSE_UP = 0.38;
const LEAN = 0.4;
const LEAN_SECONDS = 0.12;
const SPINS_PER_SECOND = 1.6;
// Folding wings and moving legs or the mouth takes about this long.
const LIMB_SECONDS = 0.09;
const LEGS = /_T[123]_/;
const MOUTH = ["rostrum", "haustellum"];
const SIPS_PER_SECOND = 2.5;
const SHINE = {
  red: { roughness: 0.25, clearcoat: 0.8 },
  membrane: { roughness: 0.3, transparent: true, opacity: 0.42, iridescence: 1, side: DoubleSide },
};

const words = (text) => {
  const bytes = Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));
  return new Uint16Array(bytes.buffer);
};

const geometryOf = ({ low, size, points, faces }) => {
  const steps = words(points);
  const places = new Float32Array(steps.length);
  steps.forEach((step, number) => {
    const axis = number % 3;
    places[number] = low[axis] + (step / POINT_STEPS) * size[axis];
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(places, 3));
  geometry.setIndex(new BufferAttribute(words(faces), 1));
  geometry.computeVertexNormals();
  return geometry;
};

// The model file writes a turn as w, x, y, z.
const turnOf = ([w, x, y, z]) => new Quaternion(x, y, z, w);

export class FlyBody {
  constructor(saved) {
    const geometries = saved.meshes.map(geometryOf);
    this.root = new Group();
    this.parts = new Map();
    this.lean = [0, 0];
    this.spin = 0;
    // From 0 to 1: legs put down, wings folded, mouth put out.
    this.limbs = { legs: 0, wings: 0, mouth: 0 };
    const groups = [];
    for (const { name, parent, at, turn, joints, meshes } of saved.bodies) {
      const group = new Group();
      group.position.set(...at);
      const part = { group, turn: turnOf(turn), joints };
      for (const { mesh, at: place, turn: tilt, color, material } of meshes) {
        const [red, green, blue, opacity] = color;
        const paint = new MeshPhysicalMaterial({
          color: new Color().setRGB(red, green, blue, SRGBColorSpace),
          roughness: 0.5,
          clearcoat: 0.3,
          transparent: opacity < 1,
          opacity,
          ...SHINE[material],
        });
        const piece = new Mesh(geometries[mesh], paint);
        piece.position.set(...place);
        piece.quaternion.copy(turnOf(tilt));
        group.add(piece);
      }
      groups.push(group);
      this.parts.set(name, part);
      (parent < 0 ? this.root : groups[parent]).add(group);
      this.bend(name);
    }
  }

  // Set a part's joints, by default to the model's resting angles, which tuck the legs in.
  bend(name, angles = []) {
    const { group, turn, joints } = this.parts.get(name);
    group.quaternion.copy(turn);
    joints.forEach(({ axis, rest }, number) => {
      const angle = angles[number] ?? rest;
      group.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(...axis), angle));
    });
  }

  // Move the legs, wings and mouth toward how far they should be out by now.
  stretch(wanted, seconds) {
    const part = 1 - Math.exp(-seconds / LIMB_SECONDS);
    for (const name of Object.keys(this.limbs)) {
      this.limbs[name] += part * ((wanted[name] ?? 0) - this.limbs[name]);
    }
  }

  bendLimbs(clock) {
    const { legs, mouth } = this.limbs;
    const sip = mouth * (0.8 + 0.2 * Math.sin(clock * SIPS_PER_SECOND * 2 * Math.PI));
    for (const [name, { joints }] of this.parts) {
      const isMouth = MOUTH.includes(name);
      if (!isMouth && !LEGS.test(name)) continue;
      // The model stands with every leg joint at 0.
      const out = isMouth ? sip : legs;
      this.bend(
        name,
        joints.map(({ rest }) => rest * (1 - out)),
      );
    }
  }

  // Pose the fly for this moment. seconds has passed since the last call. limbs says how far the
  // legs, wings and mouth should be out, from 0 to 1.
  pose({ clock, seconds, speed, isFalling, heading = 0, limbs = {} }) {
    this.stretch(limbs, seconds);
    this.bendLimbs(clock);
    const { legs, wings } = this.limbs;
    const phase = clock * FLAPS_PER_SECOND * 2 * Math.PI;
    const sweep = isFalling ? 0.4 : FLAP_REACH * Math.sin(phase);
    const twist = isFalling ? 0 : FLAP_TWIST * Math.cos(phase);
    const beat = [sweep, 0.1, twist];
    for (const name of ["wing_left", "wing_right"]) {
      const { joints } = this.parts.get(name);
      this.bend(
        name,
        joints.map(({ rest }, joint) => beat[joint] * (1 - wings) + rest * wings),
      );
    }
    const part = 1 - Math.exp(-seconds / LEAN_SECONDS);
    this.lean[0] += part * (LEAN * speed[1] - this.lean[0]);
    this.lean[1] += part * ((NOSE_UP + LEAN * 0.5 * speed[2]) * (1 - legs) - this.lean[1]);
    this.spin = isFalling ? this.spin + seconds * SPINS_PER_SECOND * 2 * Math.PI : 0;
    this.root.rotation.set(
      Math.max(-1, Math.min(1, this.lean[0])),
      this.spin - Math.max(-0.5, Math.min(1, this.lean[1])),
      heading,
      "ZYX",
    );
  }
}
