import "./style.css";
import { TICK_MS, WORLD_HEIGHT, WORLD_WIDTH } from "../../shared/constants.ts";
import type { Input, TankState } from "../../shared/sim.ts";
import { loadAssets, type Assets } from "./assets.ts";
import { Connection } from "./connection.ts";
import { SnapshotBuffer } from "./interpolation.ts";
import { Keyboard } from "./keyboard.ts";
import { ChooseTankScreen, drawLoading, NameScreen } from "./menus.ts";
import { Predictor } from "./prediction.ts";
import { drawExplosion, drawField, drawMissile, drawStats, drawTank } from "./render.ts";

const params = new URLSearchParams(location.search);
const canvas = document.getElementById("canvas") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;

const keyboard = new Keyboard();
const connection = new Connection(params);
const snapshots = new SnapshotBuffer();
const predictor = new Predictor();

/** Send inputs about 30 times a second rather than every step. */
const SEND_INTERVAL_MS = 1000 / 30;

let debug = params.has("debug");
let assets: Assets | null = null;
let loaded = 0;
let screen: "name" | "choose" | "joining" | "playing" = "name";
const nameScreen = new NameScreen();
let chooseScreen: ChooseTankScreen | null = null;
let myId: string | null = null;
let unsent: Input[] = [];
let lastSent = 0;
let stepTime = 0;
let lastFrame = performance.now();
let fps = 0;

keyboard.onPress = (ev) => {
  if (ev.code === "Backquote") debug = !debug;
  if (screen === "name") {
    nameScreen.key(ev);
    if (nameScreen.done) {
      screen = "choose";
      chooseScreen = new ChooseTankScreen();
    }
  } else if (screen === "choose" && chooseScreen) {
    chooseScreen.key(ev);
    if (chooseScreen.done) void join();
  }
};

async function join(): Promise<void> {
  if (!chooseScreen) return;
  screen = "joining";
  const result = await connection.join({ name: nameScreen.name, color: chooseScreen.color });
  if (!result.ok) {
    console.warn(result.error);
    screen = "name";
    nameScreen.done = false;
    return;
  }
  myId = result.id;
  predictor.reset();
  unsent = [];
  screen = "playing";
}

// after a dropped connection the server has forgotten us: join again
connection.onReconnect = () => {
  if (screen === "playing" || screen === "joining") void join();
};

function otherTanks(): TankState[] {
  return (snapshots.latest?.tanks ?? []).filter((tank) => tank.id !== myId);
}

connection.onSnapshot = (snapshot) => {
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

  requestAnimationFrame(frame);
}

function play(assets: Assets, now: number, frameMs: number): void {
  // fixed steps, so movement is the same at any frame rate and matches the server
  stepTime += frameMs;
  while (stepTime >= TICK_MS) {
    stepTime -= TICK_MS;
    const input = predictor.step(keyboard.bits(), otherTanks());
    if (input) unsent.push(input);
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
}

requestAnimationFrame(frame);

await document.fonts.load(`10px "Press Start 2P"`).catch(() => undefined);
assets = await loadAssets(WORLD_WIDTH, WORLD_HEIGHT, (fraction) => (loaded = fraction));
