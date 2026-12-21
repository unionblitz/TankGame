import "./style.css";
import { FIRE_COOLDOWN_MS, TICK_MS, WORLD_HEIGHT, WORLD_WIDTH } from "../../shared/constants.ts";
import { isDestroyed, Keys, type Input, type TankState } from "../../shared/sim.ts";
import { Sfx } from "./audio.ts";
import { loadAssets, type Assets } from "./assets.ts";
import { Connection } from "./connection.ts";
import { SnapshotBuffer } from "./interpolation.ts";
import { Keyboard } from "./keyboard.ts";
import { ChooseTankScreen, cleanName, drawLoading, NAME_BOX, NameScreen } from "./menus.ts";
import { lockLandscape } from "./orientation.ts";
import { Predictor } from "./prediction.ts";
import { drawRoundClock, drawScoreboard } from "./scoreboard.ts";
import { LocalGun, playSoundEvents, soundEvents } from "./sound-events.ts";
import { drawExplosion, drawField, drawMissile, drawStats, drawTank } from "./render.ts";
import { isTouchDevice, TouchControls } from "./touch.ts";

const params = new URLSearchParams(location.search);
const canvas = document.getElementById("canvas") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;
const nameForm = document.getElementById("name-form") as HTMLFormElement;
const nameInput = document.getElementById("name-input") as HTMLInputElement;
const respawnButton = document.getElementById("respawn") as HTMLButtonElement;

const keyboard = new Keyboard();
const touch = new TouchControls();
const connection = new Connection(params);
const snapshots = new SnapshotBuffer();
const predictor = new Predictor();
const sfx = new Sfx();
sfx.addMuteButton(document.getElementById("stage")!);
const gun = new LocalGun();

/** Send inputs about 30 times a second rather than every step. */
const SEND_INTERVAL_MS = 1000 / 30;

let debug = params.has("debug");
let assets: Assets | null = null;
let loaded = 0;
let screen: "name" | "choose" | "joining" | "playing" = "name";
const nameScreen = new NameScreen(isTouchDevice);
let chooseScreen: ChooseTankScreen | null = null;
let myId: string | null = null;
let unsent: Input[] = [];
let lastSent = 0;
let stepTime = 0;
let lastFrame = performance.now();
let fps = 0;
/** Sim time of our own fixed steps, for the local gun cooldown. */
let stepClock = 0;
let throttle = 0;

function showScreen(next: typeof screen): void {
  screen = next;
  const naming = next === "name";
  nameForm.hidden = !naming;
  if (!naming) nameInput.blur(); // put the phone keyboard away
  touch.show(next === "playing" && isTouchDevice());
  if (next !== "playing") respawnButton.hidden = true;
}

function respawn(): void {
  if (screen === "playing" && !respawnButton.hidden && !respawnButton.disabled) connection.respawn();
}
respawnButton.addEventListener("click", () => {
  respawn();
  respawnButton.blur(); // so Space fires again instead of pressing the button
});

function afterNameInput(): void {
  if (!nameScreen.done) return;
  showScreen("choose");
  chooseScreen = new ChooseTankScreen(isTouchDevice);
}

function afterChooseInput(): void {
  if (chooseScreen?.done && screen === "choose") {
    void lockLandscape();
    void join();
  }
}

keyboard.onPress = (ev) => {
  if (ev.code === "Backquote" && ev.target !== nameInput) debug = !debug;
  if (screen === "name") {
    // typing into the text field arrives as "input" events; only keys typed elsewhere are handled here
    if (ev.target === nameInput) return;
    nameScreen.key(ev);
    nameInput.value = nameScreen.name;
    afterNameInput();
  } else if (screen === "choose" && chooseScreen) {
    chooseScreen.key(ev);
    afterChooseInput();
  } else if (screen === "playing" && (ev.code === "Enter" || ev.code === "KeyR")) {
    respawn();
  }
};

// The name screen's text field. It's invisible, over the drawn name, so that
// tapping the name on a phone opens the on-screen keyboard. Desktop typing goes
// through it too while it has focus.
nameInput.addEventListener("input", () => {
  nameScreen.name = cleanName(nameInput.value);
  if (nameInput.value !== nameScreen.name) nameInput.value = nameScreen.name;
});
nameForm.addEventListener("submit", (ev) => {
  ev.preventDefault(); // Enter, or the keyboard's Go key
  nameScreen.submit();
  afterNameInput();
});
Object.assign(nameForm.style, {
  left: `${(NAME_BOX.x / WORLD_WIDTH) * 100}%`,
  top: `${(NAME_BOX.y / WORLD_HEIGHT) * 100}%`,
  width: `${(NAME_BOX.w / WORLD_WIDTH) * 100}%`,
  height: `${(NAME_BOX.h / WORLD_HEIGHT) * 100}%`,
});
if (!isTouchDevice()) nameInput.focus();

/** A tap or click on the canvas, in the canvas's own 1000x800 coordinates. */
canvas.addEventListener("click", (ev) => {
  const rect = canvas.getBoundingClientRect();
  const x = ((ev.clientX - rect.left) / rect.width) * WORLD_WIDTH;
  const y = ((ev.clientY - rect.top) / rect.height) * WORLD_HEIGHT;
  if (screen === "name") {
    nameScreen.tap(x, y);
    if (nameScreen.done) afterNameInput();
    else nameInput.focus(); // anywhere else on the name screen brings the keyboard up
  } else if (screen === "choose" && chooseScreen) {
    chooseScreen.tap(x, y);
    afterChooseInput();
  }
});

async function join(): Promise<void> {
  if (!chooseScreen) return;
  showScreen("joining");
  const result = await connection.join({ name: nameScreen.name, color: chooseScreen.color });
  if (!result.ok) {
    console.warn(result.error);
    nameScreen.done = false;
    showScreen("name");
    return;
  }
  myId = result.id;
  predictor.reset();
  gun.reset();
  unsent = [];
  showScreen("playing");
}

// after a dropped connection the server has forgotten us: join again
connection.onReconnect = () => {
  if (screen === "playing" || screen === "joining") void join();
};

function otherTanks(): TankState[] {
  return (snapshots.latest?.tanks ?? []).filter((tank) => tank.id !== myId);
}

connection.onSnapshot = (snapshot) => {
  if (screen === "playing") playSoundEvents(sfx, soundEvents(snapshots.latest, snapshot, myId));
  snapshots.add(snapshot);
  const mine = snapshot.tanks.find((tank) => tank.id === myId);
  if (mine) predictor.reconcile(mine, otherTanks());
};

function frame(now: number): void {
  const frameMs = Math.min(now - lastFrame, 250);
  lastFrame = now;
  fps += (1000 / Math.max(frameMs, 1) - fps) * 0.1;

  if (!assets) {
    drawLoading(ctx, WORLD_WIDTH, WORLD_HEIGHT, loaded);
  } else if (screen === "name") {
    nameScreen.draw(ctx, assets, WORLD_WIDTH, WORLD_HEIGHT, now);
  } else if (screen === "choose" || screen === "joining") {
    chooseScreen?.draw(ctx, assets, nameScreen.name);
  } else {
    play(assets, now, frameMs);
  }
  if (screen !== "playing") sfx.engineUpdate(0, false);

  requestAnimationFrame(frame);
}

/** Show the respawn button while our tank is a wreck, with a countdown until it's allowed. */
function updateRespawnButton(serverNow: number): void {
  const latest = snapshots.latest;
  const me = latest?.tanks.find((tank) => tank.id === myId);
  const show = !!me && me.respawnAt !== null && !latest?.round.over;
  respawnButton.hidden = !show;
  if (!show) return;
  const wait = Math.ceil((me.respawnAt! - serverNow) / 1000);
  const label = wait > 0 ? `RESPAWN IN ${wait}` : isTouchDevice() ? "RESPAWN" : "RESPAWN (ENTER)";
  if (respawnButton.textContent !== label) respawnButton.textContent = label;
  respawnButton.disabled = wait > 0;
}

function play(assets: Assets, now: number, frameMs: number): void {
  const round = snapshots.latest?.round ?? { endsAt: null, over: false, nextAt: null };
  // fixed steps, so movement is the same at any frame rate and matches the server
  stepTime += frameMs;
  while (stepTime >= TICK_MS) {
    stepTime -= TICK_MS;
    // between rounds nothing moves, so don't predict any movement either
    const keys = round.over ? 0 : keyboard.bits() | touch.bits();
    const input = predictor.step(keys, otherTanks());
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
  const world = snapshots.sample(renderTime);
  const mine = predictor.drawn();
  sfx.setListener(mine);
  sfx.engineUpdate(throttle, !!mine && !isDestroyed(mine));

  drawField(ctx, assets);
  ctx.strokeStyle = "#000";
  ctx.lineWidth = 1;
  ctx.strokeRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

  const tanks = world.tanks.filter((tank) => tank.id !== myId) as TankState[];
  if (mine) tanks.push(mine);
  // wrecks underneath, living tanks on top
  tanks.sort((a, b) => Number(b.damage >= 1) - Number(a.damage >= 1));
  for (const tank of tanks) drawTank(ctx, assets, tank, debug);
  for (const m of world.missiles) drawMissile(ctx, assets, m, debug);
  for (const e of world.explosions) drawExplosion(ctx, assets, e);

  if (debug) {
    // where the server last had us, for comparing with the predicted tank
    const server = snapshots.latest?.tanks.find((tank) => tank.id === myId);
    if (server) {
      ctx.globalAlpha = 0.35;
      drawTank(ctx, assets, server, false);
      ctx.globalAlpha = 1;
    }
  }

  const lines = [`${Math.round(fps)} fps`];
  if (connection.pingMs !== null) lines.push(`${Math.round(connection.pingMs)}ms ping${connection.simulatedLag ? " (simulated)" : ""}`);
  if (debug) lines.push(`${Math.round(connection.clock.delay)}ms interp`, `${predictor.unconfirmed} unconfirmed`);
  drawStats(ctx, WORLD_WIDTH, lines);

  const serverNow = connection.clock.serverNow(now);
  drawRoundClock(ctx, WORLD_WIDTH, round, serverNow);
  if (round.over || keyboard.isHeld("Tab") || touch.scoresOpen) {
    drawScoreboard(ctx, WORLD_WIDTH, WORLD_HEIGHT, snapshots.latest?.tanks ?? [], myId, round, serverNow);
  }
  updateRespawnButton(serverNow);
}

requestAnimationFrame(frame);

await document.fonts.load(`10px "Press Start 2P"`).catch(() => undefined);
assets = await loadAssets(WORLD_WIDTH, WORLD_HEIGHT, (fraction) => (loaded = fraction));
