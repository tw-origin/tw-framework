import { describe, test, expect } from "bun:test";
import { SignalHub } from "../packages/server/tw/routing/signal-stream.ts";

// The value cap is 64 KB of UTF-8, not 64k string characters: a multi-byte
// string is far bigger on the wire than its length says.

describe("signal value size is measured in bytes", () => {
  test("a multi-byte string under 64 KB is accepted", () => {
    const hub = new SignalHub();
    const value = "€".repeat(20000); // 60 000 bytes
    expect(hub.setSignal("price", value).queued).toBe(true);
  });

  test("a multi-byte string over 64 KB is rejected", () => {
    const hub = new SignalHub();
    const value = "€".repeat(22000); // 66 000 bytes, only 22k characters
    const r = hub.setSignal("price", value);
    expect(r.queued).toBe(false);
    expect(String(r.error)).toContain("bytes");
  });

  test("an object is measured by its JSON bytes", () => {
    const hub = new SignalHub();
    const big = { text: "€".repeat(22000) };
    expect(hub.setSignal("price", big).queued).toBe(false);
  });
});
