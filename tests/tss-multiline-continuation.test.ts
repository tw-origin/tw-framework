import { describe, test, expect } from "bun:test";
import { compileTSS, compileTSSWithMap, joinContinuations } from "@tw/compiler";

// Multi-line TSS values: a line continues the previous one when the line
// before it ends on a comma, leaves a parenthesis open, or ends with a
// backslash outside a string. An indented line on its own does not continue
// anything -- it compiles to nothing and is reported as TW319.

const one = (src: string) => String(compileTSS(src));

describe("joinContinuations", () => {
  test("comma continues", () => {
    expect(joinContinuations(["tr a 1s,", "b 1s"])).toEqual(["tr a 1s, b 1s"]);
  });
  test("open parenthesis continues", () => {
    expect(joinContinuations(["bg linear-gradient(", "red, blue)"])).toEqual(["bg linear-gradient( red, blue)"]);
  });
  test("parenthesis left open mid-line continues", () => {
    expect(joinContinuations(["bg linear-gradient(red", "blue)"])).toEqual(["bg linear-gradient(red blue)"]);
  });
  test("backslash continues and is dropped", () => {
    expect(joinContinuations(["p 10px \\", "12px"])).toEqual(["p 10px 12px"]);
  });
  test("a bare indented line does not continue", () => {
    expect(joinContinuations(["p 10px", "12px"])).toEqual(["p 10px", "12px"]);
  });
  test("backslash inside a string does not continue", () => {
    expect(joinContinuations(['content "a\\', 'b"'])).toEqual(['content "a\\', 'b"']);
  });
});

describe("multi-line values compile", () => {
  test("comma", () => expect(one(".a {\n  tr a 1s,\n  b 1s\n}")).toBe(".a { transition: a 1s, b 1s }"));
  test("open parenthesis", () => expect(one(".a {\n  bg linear-gradient(\n  red, blue)\n}")).toBe(".a { background: linear-gradient( red, blue) }"));
  test("mid-line parenthesis", () => expect(one(".a {\n  bg linear-gradient(red\n  blue)\n}")).toBe(".a { background: linear-gradient(red blue) }"));
  test("backslash", () => expect(one(".a {\n  p 10px \\\n  12px\n}")).toBe(".a { padding: 10px 12px }"));
  test("two declarations without semicolons", () => expect(one(".a {\n  p 10px\n  m 5px\n}")).toBe(".a { padding: 10px; margin: 5px }"));
  test("string with a semicolon inside", () => expect(one('.a {\n  content "a;b"\n  p 0\n}')).toBe('.a { content: "a;b"; padding: 0 }'));
  test("url with a comma", () => expect(one(".a {\n  bg url(a,b.png)\n}")).toBe(".a { background: url(a,b.png) }"));
  test("at-rule with parentheses", () => expect(one("@media (min-width: 600px) {\n  .a { p 1px }\n}")).toBe("@media (min-width: 600px) { .a { padding: 1px } }"));
  test("nested", () => expect(one(".card {\n  .inner {\n    p 10px\n  }\n}")).toBe(".card .inner { padding: 10px }"));
  test("multi-line selector list", () => expect(one(".a,\n.b { p 0 }")).toBe(".a,\n.b { padding: 0 }"));
});

describe("TW319: a line that produced no CSS", () => {
  test("bare indented line is reported with its position", () => {
    const r = compileTSSWithMap(".a {\n  p 10px\n  12px\n}");
    expect(r.css).toBe(".a { padding: 10px }");
    expect(r.ignored).toEqual([{ line: 3, column: 3, text: "12px" }]);
  });
  test("a value keyword on its own line is reported", () => {
    const r = compileTSSWithMap(".a {\n  bd 1px solid\n  red\n}");
    expect(r.ignored).toEqual([{ line: 3, column: 3, text: "red" }]);
  });
  test("a declaration on the rule-header line is reported", () => {
    const r = compileTSSWithMap(".a { p 10px\n  12px }");
    expect(r.ignored).toEqual([{ line: 2, column: 3, text: "12px" }]);
  });
  test("joined lines are not reported", () => {
    expect(compileTSSWithMap(".a {\n  p 10px \\\n  12px\n}").ignored).toEqual([]);
    expect(compileTSSWithMap(".a {\n  tr a 1s,\n  b 1s\n}").ignored).toEqual([]);
  });
  test("blank lines and lone semicolons are not reported", () => {
    expect(compileTSSWithMap(".a {\n  p 10px\n\n  ;\n}").ignored).toEqual([]);
  });
});
