import { describe, test, expect } from "bun:test";
import { compileTSSWithMap, findUnknownProperties } from "@tw/compiler";

// compileTSS is not line-preserving: nesting flattens and multi-line rules
// collapse, so a diagnostic reporting the compiled position points at a line
// the author never wrote. `radius` on source line 3 was reported as line 1.

const SRC = `.post-card {
  bd 1px solid #30363d
  radius 8px
  p 1rem
}`;

describe("compileTSSWithMap", () => {
  test("the output is not line-preserving, so a map is required", () => {
    const { css } = compileTSSWithMap(SRC);
    expect(css.split("\n").length).toBe(1);
    expect(SRC.split("\n").length).toBe(5);
  });

  test("a declaration on its own line keeps its source line", () => {
    const { declarations } = compileTSSWithMap(SRC);
    const radius = declarations.find((d) => d.token === "radius");
    expect(radius).toBeDefined();
    expect(radius!.line).toBe(3);
    expect(radius!.column).toBe(3);
    expect(radius!.property).toBe("radius");
  });

  test("a shorthand maps to the property it expands to", () => {
    const { declarations } = compileTSSWithMap(SRC);
    expect(declarations.find((d) => d.token === "bd")!.property).toBe("border");
    expect(declarations.find((d) => d.token === "p")!.property).toBe("padding");
  });

  test("nested rules keep the inner line", () => {
    const src = `.outer {
  m 0 auto
  .inner {
    radius 4px
  }
}`;
    const { declarations } = compileTSSWithMap(src);
    expect(declarations.find((d) => d.token === "radius")!.line).toBe(4);
  });

  test("TW318 and the map agree on the same line", () => {
    const { declarations } = compileTSSWithMap(SRC);
    const [hit] = findUnknownProperties(SRC);
    const mapped = declarations.find((d) => d.token === hit.property);
    expect(mapped!.line).toBe(hit.line);
  });
});
