import { describe, test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SignalHub, loadPageSignals } from "../packages/server/tw/routing/signal-stream";

// A fresh connect (since=0) always gets one snapshot frame, even when the hub
// holds no value yet. Names the hub has no entry for fall back to the page's
// own default (__tw_state in the built page).

const declared = (names: string[]) => new Map(names.map((n) => [n, "public"]));

describe("first snapshot on connect", () => {
  test("an empty hub still sends a snapshot frame", () => {
    const hub = new SignalHub();
    const out = hub.connectPayloads(0, declared(["price"]));
    expect(out.length).toBe(1);
    const frame = JSON.parse(out[0]);
    expect(frame.v).toBe(1);
    expect(frame.snapshot).toEqual({});
  });

  test("a hub value wins over the page default", async () => {
    const hub = new SignalHub();
    hub.setSignal("price", 150.25);
    await new Promise((r) => setTimeout(r, 160));
    const out = hub.connectPayloads(0, declared(["price"]), undefined, {
      defaults: { price: 0, trend: "neutral" },
      kinds: { price: "public", trend: "public" },
    });
    expect(JSON.parse(out[0]).snapshot).toEqual({ price: 150.25, trend: "neutral" });
  });

  test("the page default fills a name the hub has not seen", () => {
    const hub = new SignalHub();
    const out = hub.connectPayloads(0, declared(["price", "trend"]), undefined, {
      defaults: { price: 150.25, trend: "neutral" },
    });
    expect(JSON.parse(out[0]).snapshot).toEqual({ price: 150.25, trend: "neutral" });
  });

  test("a private default reaches only a client that declares it", () => {
    const hub = new SignalHub();
    const page = { defaults: { balance: 5 }, kinds: { balance: "private" } };
    const withIt = hub.connectPayloads(0, declared(["balance"]), undefined, page);
    const without = hub.connectPayloads(0, declared(["other"]), undefined, page);
    expect(JSON.parse(withIt[0]).snapshot).toEqual({ balance: 5 });
    expect(JSON.parse(without[0]).snapshot).toEqual({});
  });

  test("a resume (since > 0) is unchanged", async () => {
    const hub = new SignalHub();
    hub.setSignal("price", 1);
    await new Promise((r) => setTimeout(r, 160));
    const out = hub.connectPayloads(1, declared(["price"]), undefined, { defaults: { price: 0 } });
    expect(out.length).toBe(0);
  });
});

describe("loadPageSignals", () => {
  test("reads __tw_state and __TW_SIGNALS__ from the built page", () => {
    const dir = mkdtempSync(join(tmpdir(), "tw-signals-"));
    mkdirSync(join(dir, "pricing"), { recursive: true });
    writeFileSync(
      join(dir, "pricing", "index.html"),
      '<html><body><script id="__tw_state" type="application/json">{"price":150.25,"trend":"neutral"}</script>' +
        '<script id="__TW_SIGNALS__" type="application/json">{"v":1,"route":"/pricing","signals":{"price":"public","trend":"public"}}</script></body></html>',
    );
    const got = loadPageSignals(dir, "/pricing");
    rmSync(dir, { recursive: true, force: true });
    expect(got?.defaults).toEqual({ price: 150.25, trend: "neutral" });
    expect(got?.kinds).toEqual({ price: "public", trend: "public" });
  });

  test("a route with no built page returns undefined", () => {
    const dir = mkdtempSync(join(tmpdir(), "tw-signals-"));
    const got = loadPageSignals(dir, "/missing");
    rmSync(dir, { recursive: true, force: true });
    expect(got).toBeUndefined();
  });
});
