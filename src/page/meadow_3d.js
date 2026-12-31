// Draw world.js's meadow in three.js: the same ground, sky, plants and balls the fly's eye sees.
import {
  AmbientLight,
  BackSide,
  Color,
  CylinderGeometry,
  DataTexture,
  DirectionalLight,
  Fog,
  FloatType,
  InstancedMesh,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshPhysicalMaterial,
  PlaneGeometry,
  Quaternion,
  RedFormat,
  RepeatWrapping,
  SRGBColorSpace,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from "three";
import {
  AMBIENT,
  GROUND_CONTRAST,
  GROUND_SHADE,
  SKY_CONTRAST,
  SKY_SHADE,
  CLOUD_SCALE,
  SUN,
  TEXTURE_SIZE,
  TILE,
  VIEW_REACH,
  nearestCopy,
  randomFrom,
  uprightness,
} from "../meadow/world.js";

const HAZE = 0xc3d3e2;
const HAZE_FROM = 11;
const HAZE_TO = 34;
const SKY_RADIUS = 60;
const GROUND_TILES = 3;
const GROUND_PIXELS = 1024;
const GRAIN = 0.16;
// Each look's colour at full brightness. The plant's own shade scales it.
const TINTS = {
  grass: [0.75, 1.35, 0.35],
  stem: [0.8, 1.3, 0.4],
  daisy: [1.04, 1.04, 1.0],
  stalk: [1.08, 1.0, 0.86],
  cap: [2.4, 0.45, 0.35],
  pebble: [1.05, 1.0, 0.93],
  fruit: [2.9, 0.75, 0.45],
  vinegar: [1.45, 1.0, 0.35],
  strong: [3.2, 1.6, 0.5],
  dung: [2.3, 1.45, 0.75],
  // Candles: the fly sees only how bright they are, people also see green and red.
  rise: [0.62, 1.15, 0.78],
  fall: [3.4, 1.05, 0.95],
  wick: [1.0, 1.0, 1.05],
};
// A live world's things change every moment; these looks are laid out again each time it is drawn.
const LIVE_LOOKS = ["wick", "rise", "fall"];
const GROUND_TINT = [0.95, 1.12, 0.5];
const WET = { roughness: 0.15, clearcoat: 1, clearcoatRoughness: 0.1 };
const FINISHES = {
  fruit: { roughness: 0.4, clearcoat: 0.6 },
  vinegar: { ...WET, transparent: true, opacity: 0.82 },
  strong: { ...WET, transparent: true, opacity: 0.88 },
  dung: { roughness: 0.75, clearcoat: 0.25 },
};
const TURD = { color: 0x2a1708, radius: 0.02, long: 1.9 };
const HEART = { size: 0.42, rise: 0.4, color: 0xf2b92c };

const SKY_VERTEX = `
varying vec3 direction;
void main() {
  direction = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const SKY_FRAGMENT = `
uniform sampler2D clouds;
varying vec3 direction;
void main() {
  vec3 ray = normalize(direction);
  vec2 place = ray.xy / (max(ray.z, 0.0) + 0.35) / ${CLOUD_SCALE.toFixed(1)};
  float shade = ${SKY_SHADE.toFixed(3)} + ${SKY_CONTRAST.toFixed(3)} * texture2D(clouds, place).r;
  vec3 blue = shade * vec3(0.62, 0.98, 1.38);
  vec3 cloud = shade * vec3(1.12);
  vec3 color = mix(blue, cloud, smoothstep(0.62, 0.88, shade));
  color = mix(vec3(0.76, 0.83, 0.89), color, smoothstep(-0.02, 0.3, ray.z));
  gl_FragColor = vec4(min(color, 1.0), 1.0);
}`;

const upright = (geometry) => geometry.translate(0, 0.5, 0).rotateX(Math.PI / 2);

const SHAPES = {
  grass: () => upright(new CylinderGeometry(0.05, 1, 1, 5)),
  stem: () => upright(new CylinderGeometry(0.75, 1, 1, 7)),
  stalk: () => upright(new CylinderGeometry(0.72, 1, 1, 14)),
  daisy: () => new SphereGeometry(1, 20, 14),
  cap: () => new SphereGeometry(1, 28, 18),
  pebble: () => new SphereGeometry(1, 14, 10),
  fruit: () => new SphereGeometry(1, 40, 28),
  vinegar: () => new SphereGeometry(1, 40, 28),
  strong: () => new SphereGeometry(1, 40, 28),
  dung: () => new SphereGeometry(1, 28, 20),
  rise: () => upright(new CylinderGeometry(1, 1, 1, 14)),
  fall: () => upright(new CylinderGeometry(1, 1, 1, 14)),
  wick: () => upright(new CylinderGeometry(1, 1, 1, 8)),
};

// The eye's ground texture with fine grain added, too small for the fly to make out.
const paintGround = (world) => {
  const random = randomFrom(1);
  const pixels = new Uint8Array(GROUND_PIXELS * GROUND_PIXELS * 4);
  for (let row = 0; row < GROUND_PIXELS; row += 1) {
    for (let aside = 0; aside < GROUND_PIXELS; aside += 1) {
      const patch = world.ground.at(aside / GROUND_PIXELS, row / GROUND_PIXELS, 1 / TEXTURE_SIZE);
      const shade = GROUND_SHADE + GROUND_CONTRAST * patch + GRAIN * (random() - 0.5);
      const first = (row * GROUND_PIXELS + aside) * 4;
      GROUND_TINT.forEach((tint, part) => {
        pixels[first + part] = Math.max(0, Math.min(255, 255 * shade * tint));
      });
      pixels[first + 3] = 255;
    }
  }
  const texture = new DataTexture(pixels, GROUND_PIXELS, GROUND_PIXELS);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.repeat.set(GROUND_TILES, GROUND_TILES);
  texture.needsUpdate = true;
  return texture;
};

const cloudTexture = (world) => {
  const { size, values } = world.clouds.levels[0];
  const texture = new DataTexture(values, size, size, RedFormat, FloatType);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
};

const paintOf = ({ look, shade }) =>
  new Color().setRGB(...TINTS[look].map((tint) => Math.min(1, tint * shade)), SRGBColorSpace);

export class Meadow {
  constructor() {
    this.scene = new Scene();
    this.scene.fog = new Fog(HAZE, HAZE_FROM, HAZE_TO);
    this.scene.add(new AmbientLight(0xffffff, AMBIENT * Math.PI));
    const sun = new DirectionalLight(0xfff4e0, (1 - AMBIENT) * Math.PI);
    sun.position.set(...SUN);
    this.scene.add(sun);
    const width = GROUND_TILES * TILE;
    this.ground = new Mesh(new PlaneGeometry(width, width), new MeshBasicMaterial());
    this.sky = new Mesh(
      new SphereGeometry(SKY_RADIUS, 48, 32),
      new ShaderMaterial({
        vertexShader: SKY_VERTEX,
        fragmentShader: SKY_FRAGMENT,
        uniforms: { clouds: { value: null } },
        side: BackSide,
        depthWrite: false,
      }),
    );
    this.ball = new Mesh(new SphereGeometry(1, 40, 28), new MeshLambertMaterial());
    this.ball.visible = false;
    this.scene.add(this.ground, this.sky, this.ball);
    this.crowds = [];
  }

  // Show another world. turds are what the fly drops there, each with its time.
  plant(world, turds = []) {
    this.isOpen = Boolean(world.places) || Boolean(world.isLive);
    this.live = world.isLive ? world : null;
    this.dropTurds(turds);
    this.ground.material.map?.dispose();
    this.ground.material.map = paintGround(world);
    this.ground.material.needsUpdate = true;
    this.sky.material.uniforms.clouds.value?.dispose();
    this.sky.material.uniforms.clouds.value = cloudTexture(world);
    for (const { mesh } of this.crowds) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
      mesh.dispose();
    }
    this.crowds = Object.keys(SHAPES).map((look) => ({
      look,
      ...this.crowd(
        world.things.filter((thing) => thing.look === look),
        SHAPES[look](),
        FINISHES[look],
        this.live && LIVE_LOOKS.includes(look) ? world.things.length : 0,
      ),
    }));
    const daisies = world.things.filter(({ look }) => look === "daisy");
    const hearts = this.crowd(daisies, SHAPES.daisy());
    hearts.isHeart = true;
    daisies.forEach((_, number) => hearts.mesh.setColorAt(number, new Color(HEART.color)));
    this.crowds.push(hearts);
  }

  dropTurds(turds) {
    this.turds?.forEach(({ mesh }) => this.scene.remove(mesh));
    const shape = new SphereGeometry(TURD.radius, 14, 10).scale(TURD.long, 1, 1);
    const paint = new MeshPhysicalMaterial({ color: TURD.color, ...WET });
    this.turds = turds.map(({ x, y, z, heading, time }) => {
      const mesh = new Mesh(shape, paint);
      mesh.position.set(x, y, z + TURD.radius);
      mesh.rotation.z = heading;
      this.scene.add(mesh);
      return { mesh, time };
    });
  }

  // room: how many things a live crowd can hold, 0 for a crowd that never changes.
  crowd(things, geometry, finish, room = 0) {
    const paint = finish ? new MeshPhysicalMaterial(finish) : new MeshLambertMaterial();
    const mesh = new InstancedMesh(geometry, paint, Math.max(room, things.length));
    mesh.frustumCulled = false;
    mesh.count = things.length;
    things.forEach((thing, number) => mesh.setColorAt(number, paintOf(thing)));
    this.scene.add(mesh);
    return { things, mesh, isHeart: false, isLive: room > 0 };
  }

  // Take a live world's things as they are now.
  relay() {
    for (const crowd of this.crowds) {
      if (!crowd.isLive) continue;
      crowd.things = this.live.things.filter((thing) => thing.look === crowd.look);
      crowd.mesh.count = crowd.things.length;
      crowd.things.forEach((thing, number) => crowd.mesh.setColorAt(number, paintOf(thing)));
      if (crowd.mesh.instanceColor) crowd.mesh.instanceColor.needsUpdate = true;
    }
  }

  // Move the meadow's repeating copies around the fly and lay down the plants in its way.
  follow(fly, ball, time = 0) {
    this.turds.forEach((turd) => {
      turd.mesh.visible = time >= turd.time;
    });
    const half = TILE / 2;
    this.ground.position.set(
      Math.floor(fly.x / TILE) * TILE + half,
      Math.floor(fly.y / TILE) * TILE + half,
      0,
    );
    this.sky.position.set(fly.x, fly.y, fly.z);
    this.ball.visible = Boolean(ball);
    if (ball) {
      this.ball.position.set(ball.x, ball.y, ball.z);
      this.ball.scale.setScalar(ball.radius);
      this.ball.material.color.setRGB(ball.shade, ball.shade, ball.shade, SRGBColorSpace);
    }
    if (this.live) this.relay();
    const matrix = new Matrix4();
    const place = new Vector3();
    const size = new Vector3();
    const straight = new Quaternion();
    for (const { things, mesh, isHeart } of this.crowds) {
      things.forEach((thing, number) => {
        const x = nearestCopy(thing.x, fly.x);
        const y = nearestCopy(thing.y, fly.y);
        const isNear = Math.hypot(x - fly.x, y - fly.y) <= VIEW_REACH;
        const stands = this.isOpen ? 1 : uprightness(y - fly.y);
        const kept = isNear ? stands : 0;
        if (thing.kind === "post") {
          place.set(x, y, thing.bottom);
          size.set(isNear ? thing.radius : 0, isNear ? thing.radius : 0, thing.height * kept);
        }
        if (thing.kind === "blob") {
          const radius = thing.radius * kept;
          const part = isHeart ? HEART.size : 1;
          place.set(x, y, thing.z * kept + (isHeart ? HEART.rise * radius * thing.tall : 0));
          size.set(radius * part, radius * part, radius * thing.tall * (isHeart ? 0.7 : 1));
        }
        mesh.setMatrixAt(number, matrix.compose(place, straight, size));
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
