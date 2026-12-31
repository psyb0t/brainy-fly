// Draw the 3D meadow with the fly in it, and what lies in front of the fly in a corner.
import { PerspectiveCamera, SRGBColorSpace, Vector3, WebGLRenderer } from "three";
import { SHARPEST, find } from "./canvas.js";
import { FlyBody } from "./fly_body.js";
import { Meadow } from "./meadow_3d.js";

const CHASE = { turn: 0.5, lift: 0.3, away: 0.95 };
const FOLLOW_SECONDS = 0.5;
const LOWEST_CAMERA = 0.1;
const LOOK_AHEAD = 0.12;
const EYE_AHEAD = 0.09;
const INSET = { part: 0.27, gap: 12, angle: 115 };
const LIMBS = {
  landing: { legs: 1 },
  standing: { legs: 1, wings: 1 },
  eating: { legs: 1, wings: 1, mouth: 1 },
};

const sky = (camera) => {
  camera.up.set(0, 0, 1);
  return camera;
};

export class Stage {
  constructor(savedBody) {
    this.renderer = new WebGLRenderer({ canvas: find("world"), antialias: true });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.autoClear = false;
    this.meadow = new Meadow();
    this.body = new FlyBody(savedBody);
    this.meadow.scene.add(this.body.root);
    this.camera = sky(new PerspectiveCamera(42, 1, 0.02, 90));
    this.eyeCamera = sky(new PerspectiveCamera(INSET.angle, 1, 0.02, 90));
    this.chase = { ...CHASE };
    this.behind = 0;
    this.listen();
  }

  show(world, turds) {
    this.meadow.plant(world, turds);
    this.chase = { ...CHASE };
    this.behind = null;
  }

  listen() {
    const world = find("world");
    world.addEventListener("pointerdown", ({ pointerId }) => world.setPointerCapture(pointerId));
    world.addEventListener("pointermove", ({ buttons, movementX, movementY }) => {
      if (buttons !== 1) return;
      this.chase.turn += movementX * 0.006;
      this.chase.lift = Math.min(1.4, Math.max(-0.9, this.chase.lift + movementY * 0.005));
    });
    world.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        const away = this.chase.away * Math.exp(event.deltaY * 0.001);
        this.chase.away = Math.min(6, Math.max(0.4, away));
      },
      { passive: false },
    );
  }

  // seconds has passed in the recording since the last drawing, real seconds for the viewer.
  draw(moment, seconds, real) {
    const { x, y, z, heading, speedRight, speedUp, state, ball, time } = moment;
    this.meadow.follow({ x, y, z }, ball, time);
    this.body.root.position.set(x, y, z);
    this.body.pose({
      clock: time,
      seconds,
      speed: [0, speedRight, speedUp],
      isFalling: state === "falling",
      heading,
      limbs: LIMBS[state],
    });
    this.behind ??= heading;
    this.behind += (1 - Math.exp(-real / FOLLOW_SECONDS)) * (heading - this.behind);
    this.drawWorld({ x, y, z });
    this.drawInset({ x, y, z, heading });
  }

  drawWorld({ x, y, z }) {
    const { renderer, camera, chase, behind } = this;
    const { clientWidth: width, clientHeight: height } = renderer.domElement;
    renderer.setPixelRatio(Math.min(SHARPEST, window.devicePixelRatio));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    const flat = Math.cos(chase.lift) * chase.away;
    const angle = behind - chase.turn;
    camera.position.set(
      x - Math.cos(angle) * flat,
      y - Math.sin(angle) * flat,
      Math.max(LOWEST_CAMERA, z + Math.sin(chase.lift) * chase.away),
    );
    const [ahead, aside] = [Math.cos(behind) * LOOK_AHEAD, Math.sin(behind) * LOOK_AHEAD];
    camera.lookAt(new Vector3(x + ahead, y + aside, z));
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, width, height);
    renderer.clear();
    renderer.render(this.meadow.scene, camera);
  }

  drawInset({ x, y, z, heading }) {
    const { renderer, eyeCamera, body } = this;
    const { clientWidth: width, clientHeight: height } = renderer.domElement;
    const side = Math.round(Math.min(width, height * 1.4) * INSET.part);
    const place = [INSET.gap, INSET.gap, side, side];
    const [ahead, aside] = [Math.cos(heading), Math.sin(heading)];
    body.root.visible = false;
    eyeCamera.position.set(x + ahead * EYE_AHEAD, y + aside * EYE_AHEAD, z);
    eyeCamera.lookAt(new Vector3(x + ahead, y + aside, z));
    renderer.setScissorTest(true);
    renderer.setScissor(...place);
    renderer.setViewport(...place);
    renderer.clear();
    renderer.render(this.meadow.scene, eyeCamera);
    body.root.visible = true;
    find("inset").style.cssText =
      `width:${side}px;height:${side}px;left:${INSET.gap}px;bottom:${INSET.gap}px`;
  }
}
