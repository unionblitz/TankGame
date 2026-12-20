import { describe, expect, it } from "vitest";
import { Keys } from "../../shared/sim.ts";
import { cleanName } from "./menus.ts";
import { stickKeys } from "./touch.ts";

describe("stickKeys", () => {
  it("does nothing inside the dead zone", () => {
    expect(stickKeys(5, -5)).toBe(0);
  });

  it("snaps to the eight directions, with y pointing down", () => {
    expect(stickKeys(50, 0)).toBe(Keys.Right);
    expect(stickKeys(-50, 0)).toBe(Keys.Left);
    expect(stickKeys(0, -50)).toBe(Keys.Up);
    expect(stickKeys(0, 50)).toBe(Keys.Down);
    expect(stickKeys(40, -40)).toBe(Keys.Up | Keys.Right);
    expect(stickKeys(-40, 40)).toBe(Keys.Down | Keys.Left);
    expect(stickKeys(-40, -40)).toBe(Keys.Up | Keys.Left);
    expect(stickKeys(40, 40)).toBe(Keys.Down | Keys.Right);
    // a little off straight up is still straight up
    expect(stickKeys(10, -50)).toBe(Keys.Up);
  });
});

describe("cleanName", () => {
  it("keeps capital letters and single spaces, like the server", () => {
    expect(cleanName("  sam  the1 tank!")).toBe("SAM THE TA");
    expect(cleanName("Zoë")).toBe("ZO");
  });
});
