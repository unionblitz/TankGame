// First-person 3D client. It plays on the same server as the 2D game, so 2D
// and 3D players can share a match. The tank drives like a real tank (A/D
// turn the hull, W/S go forward and back) and the turret follows the mouse,
// or a drag on a touch screen.

import "../style.css";
import "./style.css";
import * as THREE from "three";
import { FIRE_COOLDOWN_MS, TANK_COLORS, TICK_MS, type TankColor } from "../../../shared/constants.ts";
import { isDestroyed, Keys, wrapAngle, type Input, type TankState } from "../../../shared/sim.ts";
import { Sfx } from "../audio.ts";
import { Connection } from "../connection.ts";
import { SnapshotBuffer } from "../interpolation.ts";
import { Keyboard, type Bindings } from "../keyboard.ts";
import { cleanName } from "../menus.ts";
import { lockLandscape } from "../orientation.ts";
import { Predictor } from "../prediction.ts";
import { COLORS } from "../scoreboard.ts";
import { LocalGun, playSoundEvents, soundEvents } from "../sound-events.ts";
import { isTouchDevice, TouchControls } from "../touch.ts";
import { Hud } from "./hud.ts";
import { EYE_HEIGHT, World3D } from "./scene.ts";

/** Radians of turret turn per pixel of mouse movement. */
const MOUSE_SENSITIVITY = 0.0025;
/** Radians per pixel of a finger dragged across the screen. */
const TOUCH_SENSITIVITY = 0.006;
/** Radians per second the arrow keys turn the turret. */
const ARROW_TURN_SPEED = 2.2;
/** Slight downward tilt of the camera, so the field fills more of the view. */
const CAMERA_PITCH = -0.06;
const SEND_INTERVAL_MS = 1000 / 30;

// Arrow left/right turn the turret instead (see frame()), for playing without a mouse.
const BINDINGS: Bindings = {
  KeyW: Keys.Up,
  ArrowUp: Keys.Up,
  KeyS: Keys.Down,
  ArrowDown: Keys.Down,
  KeyA: Keys.Left,
  KeyD: Keys.Right,
  ShiftLeft: Keys.Boost,
  ShiftRight: Keys.Boost,
  Space: Keys.Fire,
};

const params = new URLSearchParams(location.search);
const view = document.getElementById("view") as HTMLCanvasElement;
const hudCanvas = document.getElementById("hud") as HTMLCanvasElement;
const crosshair = document.getElementById("crosshair")!;
const hitFlash = document.getElementById("hit-flash")!;
const hint = document.getElementById("hint")!;
const menu = document.getElementById("menu") as HTMLFormElement;
const nameInput = document.getElementById("name") as HTMLInputElement;
const colorsBox = document.getElementById("colors")!;
const playButton = document.getElementById("play") as HTMLButtonElement;
const menuError = document.getElementById("menu-error")!;
const respawnButton = document.getElementById("respawn") as HTMLButtonElement;

const touch = isTouchDevice();
const keyboard = new Keyboard(window, BINDINGS);
const touchControls = new TouchControls();
const connection = new Connection(params);
const snapshots = new SnapshotBuffer();
const predictor = new Predictor();
const hud = new Hud(hudCanvas);
const sfx = new Sfx();
sfx.addMuteButton(document.body);
const gun = new LocalGun();

const groundTexture = await new THREE.TextureLoader().loadAsync("/img/mud_bg.jpg").catch(() => null);
const world = new World3D(view, { lowPower: touch }, groundTexture);

let screen: "menu" | "joining" | "playing" = "menu";
let myId: string | null = null;
/** World rotation the turret points at; see Input.aim. */
let aim = 0;
let mouseFire = false;
let unsent: Input[] = [];
let lastSent = 0;
let stepTime = 0;
let lastFrame = performance.now();
let fps = 60;
let lastDamage = 0;
let wasDestroyed = false;
let flash = 0;
/** Sim time of our own fixed steps, for the local gun cooldown. */
let stepClock = 0;
let throttle = 0;

//#region menu

let color: TankColor = (localStorage.getItem("tank3d.color") as TankColor) ?? "red";
if (!TANK_COLORS.includes(color)) color = "red";
nameInput.value = localStorage.getItem("tank3d.name") ?? "";

for (const c of TANK_COLORS) {
  const button = document.createElement("button");
  button.type = "button";
  button.role = "radio";
  button.ariaLabel = c;
  button.style.background = COLORS[c];
  button.addEventListener("click", () => {
    color = c;
    updateColors();
  });
  colorsBox.append(button);
}
function updateColors(): void {
  [...colorsBox.children].forEach((b, i) => b.setAttribute("aria-checked", String(TANK_COLORS[i] === color)));
}
updateColors();

nameInput.addEventListener("input", () => {
  const cleaned = cleanName(nameInput.value);
  if (cleaned !== nameInput.value) nameInput.value = cleaned;
});

menu.addEventListener("submit", (ev) => {
  ev.preventDefault();
  const name = cleanName(nameInput.value).trim();
  if (!name) {
    menuError.textContent = "Type a name first";
    nameInput.focus();
    return;
  }
  localStorage.setItem("tank3d.name", name);
  localStorage.setItem("tank3d.color", color);
  void lockLandscape();
  void join();
});

if (!touch) nameInput.focus();

async function join(): Promise<void> {
  screen = "joining";
  playButton.disabled = true;
  menuError.textContent = "";
  const result = await connection.join({ name: cleanName(nameInput.value).trim(), color });
  playButton.disabled = false;
  if (!result.ok) {
    menuError.textContent = result.error;
    showScreen("menu");
    return;
  }
  myId = result.id;
  predictor.reset();
  gun.reset();
  unsent = [];
  wasDestroyed = false;
  aimFromHull = true;
  showScreen("playing");
  if (!touch) void lockPointer();
}

function showScreen(next: typeof screen): void {
  screen = next;
  const playing = next === "playing";
  menu.hidden = playing;
  crosshair.hidden = !playing;
  touchControls.show(playing && touch);
  if (!playing) {
    respawnButton.hidden = true;
    hud.clear();
  }
  if (playing) nameInput.blur();
}

connection.onReconnect = () => {
  if (screen === "playing" || screen === "joining") void join();
};

//#endregion

//#region aiming

/** Point the turret along the hull once our tank has appeared (after joining or respawning). */
let aimFromHull = true;

async function lockPointer(): Promise<void> {
  try {
    await view.requestPointerLock();
  } catch {
    // needs a click first in some browsers; the hint says so
  }
}

const pointerLocked = () => document.pointerLockElement === view;

document.addEventListener("pointerlockchange", () => {
  if (!pointerLocked()) mouseFire = false;
});

view.addEventListener("mousedown", (ev) => {
  if (screen !== "playing" || ev.button !== 0) return;
  if (!pointerLocked() && !touch) {
    void lockPointer();
    return;
  }
  if (pointerLocked()) mouseFire = true;
});
window.addEventListener("mouseup", (ev) => {
  if (ev.button === 0) mouseFire = false;
});
document.addEventListener("mousemove", (ev) => {
  if (pointerLocked() && screen === "playing") aim = wrapAngle(aim + ev.movementX * MOUSE_SENSITIVITY);
});

// touch: drag anywhere on the view (not on the controls) to turn the turret
const drags = new Map<number, number>();
view.addEventListener("pointerdown", (ev) => {
  if (ev.pointerType === "mouse") return;
  drags.set(ev.pointerId, ev.clientX);
  view.setPointerCapture(ev.pointerId);
});
view.addEventListener("pointermove", (ev) => {
  const last = drags.get(ev.pointerId);
  if (last === undefined || screen !== "playing") return;
  aim = wrapAngle(aim + (ev.clientX - last) * TOUCH_SENSITIVITY);
  drags.set(ev.pointerId, ev.clientX);
});
for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
  view.addEventListener(type, (ev) => drags.delete(ev.pointerId));
}

//#endregion

//#region respawn

function respawn(): void {
  if (screen === "playing" && !respawnButton.hidden && !respawnButton.disabled) connection.respawn();
}
respawnButton.addEventListener("click", () => {
  respawn();
  respawnButton.blur();
});
keyboard.onPress = (ev) => {
  if (screen === "playing" && (ev.code === "Enter" || ev.code === "KeyR")) respawn();
};

function updateRespawnButton(serverNow: number): void {
  const latest = snapshots.latest;
  const me = latest?.tanks.find((tank) => tank.id === myId);
  const show = !!me && me.respawnAt !== null && !latest?.round.over;
  respawnButton.hidden = !show;
  if (!show) return;
  const wait = Math.ceil((me.respawnAt! - serverNow) / 1000);
  const label = wait > 0 ? `RESPAWN IN ${wait}` : touch ? "RESPAWN" : "RESPAWN (ENTER)";
  if (respawnButton.textContent !== label) respawnButton.textContent = label;
  respawnButton.disabled = wait > 0;
}

//#endregion

function otherTanks(): TankState[] {
  return (snapshots.latest?.tanks ?? []).filter((tank) => tank.id !== myId);
}

connection.onSnapshot = (snapshot) => {
  if (screen === "playing") playSoundEvents(sfx, soundEvents(snapshots.latest, snapshot, myId));
  snapshots.add(snapshot);
  const mine = snapshot.tanks.find((tank) => tank.id === myId);
  if (mine) predictor.reconcile(mine, otherTanks());
};

function resize(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  world.resize(w, h);
  hud.resize(w, h);
}
window.addEventListener("resize", resize);
resize();

/** Camera inside our turret, or circling our wreck while we wait to respawn. */
function placeCamera(me: TankState | null, now: number): void {
  const camera = world.camera;
  if (me && !isDestroyed(me)) {
    // a little behind the turret's centre, so the barrel shows at the bottom of the view
    camera.position.set(me.x + Math.sin(aim) * 8, EYE_HEIGHT, me.y - Math.cos(aim) * 8);
    camera.rotation.set(CAMERA_PITCH, Math.PI - aim, 0);
  } else {
    const centre = me ?? { x: 500, y: 400 };
    const a = now / 6000;
    camera.position.set(centre.x + Math.sin(a) * 260, 190, centre.y + Math.cos(a) * 260);
    camera.lookAt(centre.x, 20, centre.y);
  }
}

function frame(now: number): void {
  const frameMs = Math.min(now - lastFrame, 250);
  lastFrame = now;
  fps += (1000 / Math.max(frameMs, 1) - fps) * 0.1;

  if (screen === "playing") play(now, frameMs);
  else {
    // the arena slowly turning behind the menu
    placeCamera(null, now);
    world.setTanks(snapshots.latest?.tanks ?? [], now, null);
    sfx.engineUpdate(0, false);
  }
  world.render();
  requestAnimationFrame(frame);
}

function play(now: number, frameMs: number): void {
  const round = snapshots.latest?.round ?? { endsAt: null, over: false, nextAt: null };

  const arrows = Number(keyboard.isHeld("ArrowRight")) - Number(keyboard.isHeld("ArrowLeft"));
  if (arrows !== 0) aim = wrapAngle(aim + (arrows * ARROW_TURN_SPEED * frameMs) / 1000);

  // once our tank is on the field, start out looking the way it faces
  const predicted = predictor.tank;
  if (predicted && aimFromHull) {
    aim = predicted.rot;
    aimFromHull = false;
  }

  stepTime += frameMs;
  while (stepTime >= TICK_MS) {
    stepTime -= TICK_MS;
    const keys = round.over ? 0 : keyboard.bits() | touchControls.bits() | (mouseFire ? Keys.Fire : 0);
    const input = predictor.step(keys, otherTanks(), aim);
    if (input) unsent.push(input);
    stepClock += TICK_MS;
    const alive = !!predictor.tank && !isDestroyed(predictor.tank);
    if (gun.step(stepClock, alive && (keys & Keys.Fire) !== 0, FIRE_COOLDOWN_MS)) sfx.fire(undefined, true);
    const driving = (keys & (Keys.Up | Keys.Down | Keys.Left | Keys.Right)) !== 0;
    throttle = driving ? ((keys & Keys.Boost) !== 0 ? 1.5 : 1) : 0;
  }
  if (unsent.length > 0 && now - lastSent >= SEND_INTERVAL_MS) {
    connection.sendInputs(unsent);
    unsent = [];
    lastSent = now;
  }
  predictor.smooth(frameMs);

  const renderTime = connection.clock.renderTime(now, frameMs);
  const sampled = snapshots.sample(renderTime);
  const drawn = predictor.drawn();
  const me = drawn && { ...drawn, turret: aim };

  const tanks: TankState[] = sampled.tanks.filter((tank) => tank.id !== myId);
  if (me) tanks.push(me);
  world.setTanks(tanks, now, myId);
  world.setMissiles(sampled.missiles);
  world.setExplosions(sampled.explosions);
  placeCamera(me, now);
  sfx.setListener(me && { x: me.x, y: me.y, facing: aim });
  sfx.engineUpdate(throttle, !!me && !isDestroyed(me));

  // red flash when we're hit; look along the hull again after respawning
  if (me) {
    if (me.damage > lastDamage) flash = 1;
    lastDamage = me.damage;
    const destroyed = isDestroyed(me);
    if (wasDestroyed && !destroyed) aimFromHull = true;
    wasDestroyed = destroyed;
  }
  flash = Math.max(0, flash - frameMs / 400);
  hitFlash.style.opacity = String(flash * 0.8);

  const alive = !!me && !isDestroyed(me);
  crosshair.hidden = !alive;
  hint.hidden = touch || pointerLocked() || !alive;

  const serverNow = connection.clock.serverNow(now);
  const stats = [`${Math.round(fps)} fps`];
  if (connection.pingMs !== null) stats.push(`${Math.round(connection.pingMs)}ms ping${connection.simulatedLag ? " (simulated)" : ""}`);
  hud.draw({
    me,
    aim,
    tanks,
    missiles: sampled.missiles,
    scores: snapshots.latest?.tanks ?? [],
    myId,
    round,
    serverNow,
    showScores: round.over || keyboard.isHeld("Tab") || touchControls.scoresOpen,
    stats,
  });
  updateRespawnButton(serverNow);
}

requestAnimationFrame(frame);
