import { describe, test, expect } from "bun:test";
import { compileSync } from "../packages/compiler/tw/index.ts";
import { check } from "../packages/compiler/tw/semantic/checker.ts";

// Five codes were emitted by two different rules each. Now one code is one
// rule: the parser points at the code whose message already fits, and the
// three remaining rules got numbers of their own (TW023, TW024, TW031).

const codesOf = (src: string): string[] =>
  (compileSync(src, { filePath: "home/page.tw" }).diagnostics ?? []).map((d: any) => d.code);

const program = (body: any[]) => ({ type: "Program", body, directives: [], imports: [], exports: [] });
const semanticCodes = (body: any[]): string[] => {
  const r: any = check(program(body));
  return [...r.errors, ...r.warnings, ...r.infos, ...r.hints].map((e: any) => e.code);
};

describe("a shared code now names one rule", () => {
  test("an invalid render mode is TW011, not TW004", () => {
    const codes = codesOf('page { title "t" render bogus }\n\nh1 "x"\n');
    expect(codes).toContain("TW011");
    expect(codes).not.toContain("TW004");
  });

  test("an unknown directive is TW035, not TW006", () => {
    const codes = codesOf('page { title "t" render static }\n\n@bogus "x"\n');
    expect(codes).toContain("TW035");
    expect(codes).not.toContain("TW006");
  });

  test("a component used but not defined is TW022, not TW041", () => {
    const codes = semanticCodes([
      { type: "Element", tag: "div", line: 1, col: 0, attrs: [], children: [
        { type: "Component", name: "Missing", line: 2, col: 0, props: [], children: [] },
      ] },
    ]);
    expect(codes).toContain("TW022");
    expect(codes).not.toContain("TW041");
  });

  test("a slot outside a component is TW023, not TW040", () => {
    const codes = semanticCodes([{ type: "Slot", name: "x", line: 1, col: 0, children: [] }]);
    expect(codes).toContain("TW023");
    expect(codes).not.toContain("TW040");
  });
});
