import { describe, expect, it } from "vitest";
import { greet } from "../src/index.js";

describe("greet", () => {
  it("greets the given name", () => {
    expect(greet("tinyAgent")).toBe("Hello, tinyAgent!");
  });
});
