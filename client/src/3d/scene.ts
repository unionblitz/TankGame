// The low-poly 3D world: arena, tanks, missiles and explosions, built from
// simple shapes in Three.js.
//
// The game itself is still 2D (see shared/sim.ts). A point (x, y) on the field
// is (x, 0, y) here, with y up, and one pixel of the 2D game is one unit. A
// tank's `rot` faces it towards (-sin rot, cos rot) on the field, so its
// model, which is built facing +z, turns by -rot about the y axis.

import * as THREE from "three";
import { EXPLOSION_MS, MISSILE_LENGTH, TANK_HEIGHT, TANK_WIDTH, WORLD_HEIGHT, WORLD_WIDTH, type TankColor } from "../../../shared/constants.ts";
import { isDestroyed, type TankState } from "../../../shared/sim.ts";
import type { DrawnExplosion, DrawnMissile } from "../interpolation.ts";

/** Height of the first-person camera, just above the turret. */
export const EYE_HEIGHT = 68;
/** Height missiles fly at: out of the barrel. */
export const GUN_HEIGHT = 44;

const PAINT: Record<TankColor, number> = {
  red: 0xc23b2e,
  blue: 0x2f68c8,
  green: 0x3e943c,
  yellow: 0xd6b02a,
};

const WALL_HEIGHT = 28;
const WALL_THICKNESS = 24;
const SKY = 0x9fc9ec;

/** The model's yaw for a 2D rotation. */
export function yawOf(rot: number): number {
  return -rot;
}

/** Same numbers every time, so the scenery doesn't move between visits. */
function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function lambert(color: number): THREE.MeshLambertMaterial {
  return new THREE.MeshLambertMaterial({ color, flatShading: true });
}

function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, shadows = true): THREE.Mesh {
  const m = new THREE.Mesh(geometry, material);
  m.castShadow = shadows;
  m.receiveShadow = shadows;
  return m;
}

//#region tanks

const trackMaterial = lambert(0x2b2b2b);
const charredMaterial = lambert(0x262321);
const fireMaterial = new THREE.MeshBasicMaterial({ color: 0xff7a1a });

// shared shapes, sized from the 2D tank so the collision box matches what you see
const hullGeometry = new THREE.BoxGeometry(TANK_WIDTH - 22, 20, TANK_HEIGHT - 10);
const trackGeometry = new THREE.BoxGeometry(16, 22, TANK_HEIGHT);
const turretGeometry = new THREE.CylinderGeometry(20, 26, 16, 7);
const barrelGeometry = new THREE.CylinderGeometry(2.6, 3.6, 58, 6).rotateX(Math.PI / 2).translate(0, 0, 29);
const fireGeometry = new THREE.ConeGeometry(9, 26, 5);

/** A tank's model and its floating name tag. */
export class TankModel {
  readonly group = new THREE.Group();
  private readonly paint: THREE.MeshLambertMaterial;
  private readonly hull: THREE.Mesh;
  private readonly turret = new THREE.Group();
  private readonly turretBody: THREE.Mesh;
  private readonly barrel: THREE.Mesh;
  private readonly fires: THREE.Mesh[] = [];
  private readonly tag: THREE.Sprite;
  private readonly tagCanvas = document.createElement("canvas");
  private readonly tagTexture: THREE.CanvasTexture;
  private tagText = "";
  private wrecked = false;

  constructor(color: TankColor) {
    this.paint = lambert(PAINT[color]);

    this.hull = mesh(hullGeometry, this.paint);
    this.hull.position.y = 22;
    const left = mesh(trackGeometry, trackMaterial);
    left.position.set(TANK_WIDTH / 2 - 8, 11, 0);
    const right = left.clone();
    right.position.x = -left.position.x;

    this.turretBody = mesh(turretGeometry, this.paint);
    this.barrel = mesh(barrelGeometry, this.paint);
    this.barrel.position.set(0, 2, 14);
    this.turret.add(this.turretBody, this.barrel);
    this.turret.position.y = GUN_HEIGHT - 2;

    for (const [x, z] of [
      [-12, 20],
      [14, -18],
      [0, -40],
    ] as const) {
      const fire = new THREE.Mesh(fireGeometry, fireMaterial);
      fire.position.set(x, 44, z);
      fire.visible = false;
      this.fires.push(fire);
    }

    this.tagCanvas.width = 256;
    this.tagCanvas.height = 64;
    this.tagTexture = new THREE.CanvasTexture(this.tagCanvas);
    this.tagTexture.colorSpace = THREE.SRGBColorSpace;
    this.tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tagTexture, transparent: true, depthWrite: false }));
    this.tag.scale.set(120, 30, 1);
    this.tag.position.y = 105;

    this.group.add(this.hull, left, right, this.turret, ...this.fires, this.tag);
  }

  /**
   * Place the model. `firstPerson` hides the turret and name tag of our own
   * tank, since the camera sits inside the turret; the barrel stays in view.
   */
  update(tank: TankState, now: number, firstPerson = false): void {
    this.group.position.set(tank.x, 0, tank.y);
    this.group.rotation.y = yawOf(tank.rot);

    const wrecked = isDestroyed(tank);
    if (wrecked !== this.wrecked) {
      this.wrecked = wrecked;
      const material = wrecked ? charredMaterial : this.paint;
      this.hull.material = material;
      this.turretBody.material = material;
      this.barrel.material = material;
      // the turret is knocked askew
      this.turret.rotation.z = wrecked ? 0.35 : 0;
      this.turret.position.x = wrecked ? 10 : 0;
      for (const fire of this.fires) fire.visible = wrecked;
    }
    if (!wrecked) this.turret.rotation.y = yawOf((tank.turret ?? tank.rot) - tank.rot);
    if (wrecked) {
      this.fires.forEach((fire, i) => {
        const flicker = 0.75 + 0.35 * Math.sin(now / 70 + i * 2.1) * Math.sin(now / 113 + i);
        fire.scale.set(flicker, flicker * (1.1 + 0.3 * Math.sin(now / 90 + i)), flicker);
      });
    }

    this.turretBody.visible = !firstPerson || wrecked;
    this.tag.visible = !firstPerson && !wrecked;
    if (this.tag.visible) this.drawTag(tank);
  }

  private drawTag(tank: TankState): void {
    const text = `${tank.name}|${tank.damage}`;
    if (text === this.tagText) return;
    this.tagText = text;
    const ctx = this.tagCanvas.getContext("2d")!;
    ctx.clearRect(0, 0, 256, 64);
    ctx.font = "bold 28px Arial";
    ctx.textAlign = "center";
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#000";
    ctx.fillStyle = "rgb(255,140,40)";
    ctx.strokeText(tank.name, 128, 30);
    ctx.fillText(tank.name, 128, 30);
    ctx.fillStyle = "rgba(0,0,0,0.6)";
    ctx.fillRect(38, 40, 180, 14);
    ctx.fillStyle = "#3d3";
    ctx.fillRect(40, 42, 176 * (1 - tank.damage), 10);
    ctx.fillStyle = "#e33";
    ctx.fillRect(40 + 176 * (1 - tank.damage), 42, 176 * tank.damage, 10);
    this.tagTexture.needsUpdate = true;
  }

  dispose(): void {
    this.paint.dispose();
    this.tagTexture.dispose();
    (this.tag.material as THREE.SpriteMaterial).dispose();
  }
}

//#endregion

//#region missiles and explosions

const missileBodyGeometry = new THREE.CylinderGeometry(3, 3, MISSILE_LENGTH - 10, 6).rotateX(Math.PI / 2).translate(0, 0, (MISSILE_LENGTH - 10) / 2);
const missileNoseGeometry = new THREE.ConeGeometry(3, 10, 6).rotateX(Math.PI / 2).translate(0, 0, MISSILE_LENGTH - 5);
const missileMaterial = lambert(0xd8d8d0);
const explosionGeometry = new THREE.IcosahedronGeometry(1, 0);

function glowTexture(): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, "rgba(255,255,220,1)");
  gradient.addColorStop(0.3, "rgba(255,170,60,0.9)");
  gradient.addColorStop(1, "rgba(255,80,0,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Reuses a handful of objects for things that come and go every frame. */
class Pool<T extends THREE.Object3D> {
  private readonly items: T[] = [];
  private used = 0;
  private readonly parent: THREE.Object3D;
  private readonly make: () => T;

  constructor(parent: THREE.Object3D, make: () => T) {
    this.parent = parent;
    this.make = make;
  }

  begin(): void {
    this.used = 0;
  }

  next(): T {
    let item = this.items[this.used];
    if (!item) {
      item = this.make();
      this.items.push(item);
      this.parent.add(item);
    }
    item.visible = true;
    this.used++;
    return item;
  }

  end(): void {
    for (let i = this.used; i < this.items.length; i++) this.items[i]!.visible = false;
  }
}

//#endregion

//#region arena

function buildArena(scene: THREE.Scene, groundTexture: THREE.Texture | null): void {
  const cx = WORLD_WIDTH / 2;
  const cz = WORLD_HEIGHT / 2;

  const outside = new THREE.Mesh(new THREE.PlaneGeometry(8000, 8000).rotateX(-Math.PI / 2), lambert(0x6f7f45));
  outside.position.set(cx, -0.5, cz);
  outside.receiveShadow = true;
  scene.add(outside);

  const fieldMaterial = new THREE.MeshLambertMaterial({ color: groundTexture ? 0xffffff : 0x7a6244 });
  if (groundTexture) {
    // the 2D game's ground, stretched over the field once; the strip along
    // the photo's bottom edge has a copyright line on it, so leave that off
    groundTexture.repeat.set(1, 0.94);
    groundTexture.offset.set(0, 0.06);
    groundTexture.colorSpace = THREE.SRGBColorSpace;
    groundTexture.anisotropy = 4;
    fieldMaterial.map = groundTexture;
  }
  const field = new THREE.Mesh(new THREE.PlaneGeometry(WORLD_WIDTH, WORLD_HEIGHT).rotateX(-Math.PI / 2), fieldMaterial);
  field.position.set(cx, 0, cz);
  field.receiveShadow = true;
  scene.add(field);

  // low walls just outside the edge of the field, where tanks stop
  const wallMaterial = lambert(0x9a958a);
  const capMaterial = lambert(0xb7b1a4);
  const t = WALL_THICKNESS;
  for (const [x, z, w, d] of [
    [cx, -t / 2, WORLD_WIDTH + 2 * t, t],
    [cx, WORLD_HEIGHT + t / 2, WORLD_WIDTH + 2 * t, t],
    [-t / 2, cz, t, WORLD_HEIGHT],
    [WORLD_WIDTH + t / 2, cz, t, WORLD_HEIGHT],
  ] as const) {
    const wall = mesh(new THREE.BoxGeometry(w, WALL_HEIGHT, d), wallMaterial);
    wall.position.set(x, WALL_HEIGHT / 2, z);
    const cap = mesh(new THREE.BoxGeometry(w + 4, 4, d + 4), capMaterial);
    cap.position.set(x, WALL_HEIGHT + 2, z);
    scene.add(wall, cap);
  }

  // scenery around the outside
  const random = seededRandom(7);
  const rockMaterial = lambert(0x8a8478);
  const trunkMaterial = lambert(0x5b3b22);
  const leafMaterials = [lambert(0x2f6b34), lambert(0x3d7d3a), lambert(0x285a2c)];
  const rock = new THREE.DodecahedronGeometry(1, 0);
  const trunk = new THREE.CylinderGeometry(5, 7, 30, 5).translate(0, 15, 0);
  const leaves = new THREE.ConeGeometry(1, 1, 7).translate(0, 0.5, 0);
  for (let i = 0; i < 140; i++) {
    const angle = random() * Math.PI * 2;
    const distance = 80 + random() ** 1.5 * 1300;
    // out from the edge of the field's rectangle, in that direction
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);
    const edge = Math.min(Math.abs(cx / dx), Math.abs(cz / dz));
    const x = cx + dx * (edge + distance);
    const z = cz + dz * (edge + distance);
    if (random() < 0.35) {
      const r = mesh(rock, rockMaterial);
      const size = 12 + random() * 40;
      r.scale.set(size * (0.8 + random() * 0.6), size * (0.5 + random() * 0.5), size * (0.8 + random() * 0.6));
      r.rotation.set(random() * 3, random() * 3, random() * 3);
      r.position.set(x, size * 0.2, z);
      scene.add(r);
    } else {
      const tree = new THREE.Group();
      const height = 90 + random() * 110;
      tree.add(mesh(trunk, trunkMaterial));
      const crown = mesh(leaves, leafMaterials[Math.floor(random() * leafMaterials.length)]!);
      crown.scale.set(height * 0.32, height, height * 0.32);
      crown.position.y = 22;
      tree.add(crown);
      tree.position.set(x, 0, z);
      tree.rotation.y = random() * Math.PI;
      scene.add(tree);
    }
  }
}

//#endregion

export interface SceneOptions {
  /** Cheaper settings for phones: smaller shadows, fewer pixels. */
  lowPower: boolean;
}

export class World3D {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(72, 1, 2, 4000);
  private readonly tanks = new Map<string, TankModel>();
  private readonly missiles: Pool<THREE.Group>;
  private readonly explosions: Pool<THREE.Group>;

  constructor(canvas: HTMLCanvasElement, options: SceneOptions, groundTexture: THREE.Texture | null) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !options.lowPower, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, options.lowPower ? 1.5 : 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene.background = new THREE.Color(SKY);
    this.scene.fog = new THREE.Fog(SKY, 900, 2600);
    this.camera.rotation.order = "YXZ";

    this.scene.add(new THREE.HemisphereLight(0xdcecff, 0x5a4a30, 1.6));
    const sun = new THREE.DirectionalLight(0xfff2dd, 2.2);
    sun.position.set(WORLD_WIDTH / 2 - 350, 700, WORLD_HEIGHT / 2 - 250);
    sun.target.position.set(WORLD_WIDTH / 2, 0, WORLD_HEIGHT / 2);
    sun.castShadow = true;
    const size = options.lowPower ? 1024 : 2048;
    sun.shadow.mapSize.set(size, size);
    Object.assign(sun.shadow.camera, { left: -700, right: 700, top: 700, bottom: -700, near: 100, far: 1800 });
    sun.shadow.bias = -0.0005;
    this.scene.add(sun, sun.target);

    buildArena(this.scene, groundTexture);

    const glow = new THREE.SpriteMaterial({ map: glowTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    this.missiles = new Pool(this.scene, () => {
      const g = new THREE.Group();
      g.add(mesh(missileBodyGeometry, missileMaterial, false), mesh(missileNoseGeometry, missileMaterial, false));
      const flame = new THREE.Sprite(glow);
      flame.scale.set(22, 22, 1);
      flame.position.z = -4;
      flame.name = "flame";
      g.add(flame);
      return g;
    });
    this.explosions = new Pool(this.scene, () => {
      const g = new THREE.Group();
      const outer = new THREE.Mesh(explosionGeometry, new THREE.MeshBasicMaterial({ color: 0xff6a10, transparent: true, depthWrite: false }));
      const inner = new THREE.Mesh(explosionGeometry, new THREE.MeshBasicMaterial({ color: 0xffe27a, transparent: true, depthWrite: false }));
      const flash = new THREE.Sprite(glow);
      g.add(outer, inner, flash);
      return g;
    });
  }

  resize(width: number, height: number): void {
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  /** Show these tanks, adding and removing models to match. `firstPersonId` is ours. */
  setTanks(tanks: readonly TankState[], now: number, firstPersonId: string | null): void {
    const seen = new Set<string>();
    for (const tank of tanks) {
      seen.add(tank.id);
      let model = this.tanks.get(tank.id);
      if (!model) {
        model = new TankModel(tank.color);
        this.tanks.set(tank.id, model);
        this.scene.add(model.group);
      }
      model.update(tank, now, tank.id === firstPersonId);
    }
    for (const [id, model] of this.tanks) {
      if (seen.has(id)) continue;
      this.scene.remove(model.group);
      model.dispose();
      this.tanks.delete(id);
    }
  }

  setMissiles(missiles: readonly DrawnMissile[]): void {
    this.missiles.begin();
    for (const m of missiles) {
      const g = this.missiles.next();
      g.position.set(m.x, GUN_HEIGHT, m.y);
      // the 2D missile points along (cos rot, sin rot)
      g.rotation.y = Math.atan2(Math.cos(m.rot), Math.sin(m.rot));
      // the exhaust lights once the missile is clear of the turret, as in 2D
      g.getObjectByName("flame")!.visible = m.age > 100;
    }
    this.missiles.end();
  }

  setExplosions(explosions: readonly DrawnExplosion[]): void {
    this.explosions.begin();
    for (const e of explosions) {
      const g = this.explosions.next();
      const p = e.age / EXPLOSION_MS;
      const [outer, inner, flash] = g.children as [THREE.Mesh, THREE.Mesh, THREE.Sprite];
      g.position.set(e.x, GUN_HEIGHT, e.y);
      g.rotation.set(e.age / 200, e.age / 300, 0);
      outer.scale.setScalar(12 + 48 * Math.sqrt(p));
      (outer.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - p);
      inner.scale.setScalar(8 + 26 * Math.sqrt(p));
      (inner.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - p * 1.6);
      flash.scale.setScalar(140 * Math.max(0, 1 - p * 2.5));
    }
    this.explosions.end();
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }
}
