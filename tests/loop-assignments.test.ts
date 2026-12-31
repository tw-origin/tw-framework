import { describe, test, expect } from "bun:test";
import { compileSync } from "@tw/compiler";

// A loop body can change state at build time: the assignment runs, the
// condition is checked again, and nothing of the assignment reaches the HTML.

const page = (body: string) =>
  `state { n = 0 }\n\npage { title "t" render static }\n\n${body}\n`;

const bodyOf = (html: string) => (html.match(/<body>([\s\S]*)<\/body>/) || [])[1] ?? "";
const codes = (r: any) => (r.diagnostics ?? []).map((d: any) => d.code);

describe("assignment inside a loop body", () => {
  test("while with `n = n + 1` renders every pass, with no leaked text", () => {
    const r = compileSync(page('while n < 3 {\n  p "n is {n}"\n  n = n + 1\n}'), { filePath: "page.tw" });
    expect(bodyOf(r.html)).toContain("<p>n is 0</p><p>n is 1</p><p>n is 2</p>");
    expect(bodyOf(r.html)).not.toContain("n n");
    expect(codes(r)).not.toContain("TW097");
  });

  test("`n += 1` works the same way", () => {
    const r = compileSync(page('while n < 3 {\n  p "n {n}"\n  n += 1\n}'), { filePath: "page.tw" });
    expect(bodyOf(r.html)).toContain("<p>n 0</p><p>n 1</p><p>n 2</p>");
  });

  test("a for body assignment updates the state per item", () => {
    const r = compileSync(page('for x in [1,2,3] {\n  p "x {x} n {n}"\n  n = n + 1\n}'), { filePath: "page.tw" });
    expect(bodyOf(r.html)).toContain("<p>x 1 n 0</p><p>x 2 n 1</p><p>x 3 n 2</p>");
  });

  test("a while with no assignment still renders once and warns TW097", () => {
    const r = compileSync(page('while n < 3 {\n  p "n {n}"\n}'), { filePath: "page.tw" });
    expect(bodyOf(r.html)).toContain("<p>n 0</p>");
    expect(codes(r)).toContain("TW097");
  });

  test("an assignment with no value is an error", () => {
    const r = compileSync(page("while n < 3 {\n  n =\n}"), { filePath: "page.tw" });
    expect(r.errors?.length ?? codes(r).length).toBeGreaterThan(0);
  });

  test("assigning a name that is not state is an error", () => {
    const r = compileSync(page("while n < 3 {\n  m = 1\n  n = n + 1\n}"), { filePath: "page.tw" });
    const errs = (r.diagnostics ?? []).filter((d: any) => d.severity === "error");
    expect(errs.length).toBe(1);
    expect(String(errs[0].message)).toContain("not a state variable");
  });

  test("a loop whose condition never turns false stops at the cap", () => {
    const r = compileSync(page('while n < 3 {\n  p "x"\n  n = n\n}'), { filePath: "page.tw" });
    const errs = (r.diagnostics ?? []).filter((d: any) => d.severity === "error");
    expect(errs.length).toBe(1);
    expect(String(errs[0].message)).toContain("10000");
  });
});
