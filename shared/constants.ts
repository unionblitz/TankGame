// Numbers both the server and the client simulate with. Anything that changes
// how a tank moves has to be the same on both sides, or prediction drifts.

export const WORLD_WIDTH = 1000;
export const WORLD_HEIGHT = 800;

/** The simulation runs in fixed steps of this length on the server and client. */
export const TICK_HZ = 60;
export const TICK_MS = 1000 / TICK_HZ;

/** How often the server sends the world to clients. */
export const SNAPSHOT_HZ = 20;
export const TICKS_PER_SNAPSHOT = TICK_HZ / SNAPSHOT_HZ;

export const TANK_WIDTH = 84;
export const TANK_HEIGHT = 112;
/** Pixels per second; the original game moved 1px a frame at 60fps. */
export const TANK_SPEED = 60;
export const BOOST_MULTIPLIER = 3;
/** Radians per second a tank turns with tank-style driving (the 3D client). */
export const TURN_SPEED = Math.PI * 0.6;

/** Pixels per second; the original moved 4.5px per 66Hz tick. */
export const MISSILE_SPEED = 297;
export const MISSILE_LENGTH = 36;
export const MISSILE_THICKNESS = 14;
/** Holding fire shoots once per this many ms. */
export const FIRE_COOLDOWN_MS = 400;
export const DAMAGE_PER_HIT = 0.15;

export const EXPLOSION_MS = 600;

export const MAX_NAME_LENGTH = 10;
export const TANK_COLORS = ["red", "blue", "green", "yellow"] as const;
export type TankColor = (typeof TANK_COLORS)[number];

/** A destroyed tank can respawn after this long. */
export const RESPAWN_DELAY_MS = 3000;
/** Default round length; the server's ROUND_MINUTES setting overrides it, and 0 turns rounds off. */
export const ROUND_MINUTES = 5;
/** How long the final scores show between rounds. */
export const INTERMISSION_MS = 10_000;
