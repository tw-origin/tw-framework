import { describe, test, expect } from "bun:test";
import { renderServerComponent } from "@tw/compiler";
import { streamServerComponent } from "../packages/compiler/tw/server-components.ts";

// The island extractor looked for <tw-island data-component=... data-id=...
// data-props='...' data-hydrate=...>, which the code generator never writes:
// islandWrapper writes data-tw-island / data-tw-props. The regex never
// matched, so islands was always empty, clientComponents was 0 and the
// hydration script was never emitted.

const ctx = { url: new URL("http://localhost:3000/test") } as any;

const islandSource = (attrs: string) =>
  `<tw-island data-tw-island="Counter" ${attrs} style="display:contents"><button>1</button></tw-island>`;

describe("islands in renderServerComponent", () => {
  test("an island wrapper is read back", async () => {
    const r = await renderServerComponent(islandSource(`data-tw-props="{JSON.stringify({ n: 1 })}"`), ctx);
    expect(r.islands.length).toBe(1);
    expect(r.islands[0].component).toBe("Counter");
    expect(r.islands[0].props).toEqual({ n: 1 });
    expect(r.islands[0].selector).toBe('tw-island[data-tw-island="Counter"]');
    expect(r.meta.clientComponents).toBe(1);
  });

  test("props survive the HTML-escaped attribute", async () => {
    const src = `<tw-island data-tw-island="Counter" data-tw-props='{JSON.stringify({ a: "a&b" })}' style="display:contents"><button>1</button></tw-island>`;
    const r = await renderServerComponent(src, ctx);
    expect(r.islands[0].props).toEqual({ a: "a&b" });
  });

  test("a deferred island hydrates when visible", async () => {
    const r = await renderServerComponent(islandSource(`data-tw-defer="visible"`), ctx);
    expect(r.islands[0].hydrate).toBe("visible");
  });

  test("a page with no island reports none", async () => {
    const r = await renderServerComponent("<div>plain</div>", ctx);
    expect(r.islands.length).toBe(0);
    expect(r.meta.clientComponents).toBe(0);
  });
});

describe("islands in streamServerComponent", () => {
  test("the hydration script is emitted for an island page", async () => {
    const out: string[] = [];
    for await (const chunk of streamServerComponent(islandSource(`data-tw-props="{JSON.stringify({ n: 1 })}"`), ctx)) out.push(chunk);
    const all = out.join("");
    expect(all).toContain("window.__TW_ISLANDS__");
    expect(all).toContain("Counter");
  });

  test("no hydration script without an island", async () => {
    const out: string[] = [];
    for await (const chunk of streamServerComponent("<div>plain</div>", ctx)) out.push(chunk);
    expect(out.join("")).not.toContain("__TW_ISLANDS__");
  });
});
