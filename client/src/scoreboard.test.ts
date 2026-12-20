import { describe, expect, it } from "vitest";
import { formatClock, rankScores, roundWinner } from "./scoreboard.ts";

const score = (name: string, kills: number, deaths: number) => ({ id: name, name, color: "red" as const, kills, deaths });

describe("scoreboard", () => {
  it("ranks by kills, then fewest deaths", () => {
    const ranked = rankScores([score("A", 1, 0), score("B", 3, 5), score("C", 3, 1)]);
    expect(ranked.map((s) => s.name)).toEqual(["C", "B", "A"]);
  });

  it("names a winner only when someone is clearly ahead", () => {
    expect(roundWinner([score("A", 2, 0), score("B", 1, 0)])?.name).toBe("A");
    expect(roundWinner([score("A", 2, 1), score("B", 2, 1)])).toBeNull();
    expect(roundWinner([score("A", 0, 0)])).toBeNull();
  });

  it("formats the round clock", () => {
    expect(formatClock(83_000)).toBe("1:23");
    expect(formatClock(300_000)).toBe("5:00");
    expect(formatClock(400)).toBe("0:01");
    expect(formatClock(-50)).toBe("0:00");
  });
});
