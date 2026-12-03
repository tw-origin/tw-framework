import { describe, test, expect } from "bun:test";
import { compileTSS, findUnknownProperties, suggestShorthand } from "@tw/compiler";

// A token that is neither a TSS shorthand nor a CSS property compiles to
// `<token>: value`, which the browser drops without a word. This is how
// `fd column`, `radius 8px` and `list none` shipped in the examples and in the
// scaffold template.

const check = (decl: string) => findUnknownProperties(`.x { ${decl} }`);

describe("TW318: unknown TSS tokens", () => {
  test("fd is flagged and suggests fx-d, not fs or fw", () => {
    const [hit] = check("fd column");
    expect(hit.property).toBe("fd");
    // `fd` is one edit from `fs` and `fw`, so distance alone picks the wrong
    // one. The alias map has to run first.
    expect(hit.suggestion).toBe("fx-d");
  });

  test("radius suggests br", () => {
    expect(check("radius 8px")[0].suggestion).toBe("br");
  });

  test("list suggests list-style", () => {
    expect(check("list none")[0].suggestion).toBe("list-style");
  });

  test("c-inherit is flagged but gets no suggestion", () => {
    // There is no shorthand it stands for: the token was deleted from the two
    // example rules rather than mapped, because the same rule exists elsewhere
    // without it. Suggesting `c` would have implied it meant `color`.
    const [hit] = check("c-inherit none");
    expect(hit.property).toBe("c-inherit");
    expect(hit.suggestion).toBeNull();
  });

  test("custom properties are not flagged", () => {
    expect(check("--my-var 1px")).toEqual([]);
  });

  test("vendor-prefixed properties are not flagged", () => {
    expect(check("-webkit-box-orient vertical")).toEqual([]);
  });

  test("a valid raw CSS property is not flagged", () => {
    expect(check("flex 1")).toEqual([]);
  });

  test("a random token gets no suggestion", () => {
    const [hit] = check("zzz 2px");
    expect(hit.property).toBe("zzz");
    expect(hit.suggestion).toBeNull();
  });

  test("TW318 is a warning: compileTSS still succeeds", () => {
    // Existing projects must not start failing to build because of a token the
    // property list does not know -- it may be newer than the pinned mdn-data.
    const css = String(compileTSS(".x { fd column; color red }"));
    expect(css).toContain("fd: column");
    expect(css).toContain("color: red");
  });

  test("suggestShorthand is the alias map first", () => {
    expect(suggestShorthand("fd")).toBe("fx-d");
    expect(suggestShorthand("zzz")).toBeNull();
  });
});
