import { describe, test, expect } from "bun:test";
import {
  SignalHub,
  getSignalHub,
  resolveAllowedSignals,
  createSignalStream,
} from "../packages/server/tw/routing/signal-stream.ts";
import { createSignalLongPoll, attachSignalSocket } from "../packages/server/tw/routing/signal-transports.ts";

// signalStream.guard: a per-signal access check. Deny is silent -- that one
// signal is filtered out, the rest of the stream carries on.

const req = (url = "http://x/_tw/stream?s=price,secret") => new Request(url);

describe("resolveAllowedSignals", () => {
  test("no guard leaves every signal allowed", async () => {
    expect(await resolveAllowedSignals(undefined, req(), ["price", "secret"])).toBeUndefined();
  });

  test("a guard that returns false denies that name only", async () => {
    const guard = (name: string) => name !== "secret";
    const allowed = await resolveAllowedSignals(guard, req(), ["price", "secret"]);
    expect(allowed?.has("price")).toBe(true);
    expect(allowed?.has("secret")).toBe(false);
  });

  test("an async guard returning false denies (a Promise is not truthy here)", async () => {
    const guard = async (name: string) => name !== "secret";
    const allowed = await resolveAllowedSignals(guard, req(), ["price", "secret"]);
    expect(allowed?.has("secret")).toBe(false);
  });

  test("a throwing guard denies instead of crashing", async () => {
    const guard = () => { throw new Error("boom"); };
    const allowed = await resolveAllowedSignals(guard, req(), ["price"]);
    expect(allowed?.size).toBe(0);
  });

  test("onDeny reports the name that was withheld", async () => {
    const denied: string[] = [];
    await resolveAllowedSignals((n: string) => n === "price", req(), ["price", "secret"], (n) => denied.push(n));
    expect(denied).toEqual(["secret"]);
  });
});

describe("the hub honours the allowed set", () => {
  test("a snapshot omits a denied signal and keeps the rest", async () => {
    const hub = new SignalHub();
    hub.setSignal("price", 10);
    hub.setSignal("secret", 99);
    await new Promise((r) => setTimeout(r, 160));
    const declared = new Map([["price", "public"], ["secret", "public"]]);
    const out = hub.connectPayloads(0, declared, undefined, undefined, new Set(["price"]));
    const snap = JSON.parse(out[0]).snapshot;
    expect(snap).toEqual({ price: 10 });
  });

  test("an update for a denied signal is not flushed to that client", async () => {
    const hub = new SignalHub();
    const got: string[] = [];
    const client = hub.register(new Map([["price", "public"], ["secret", "public"]]));
    client.allowed = new Set(["price"]);
    client.send = (p) => got.push(p);
    hub.setSignal("secret", 5);
    await new Promise((r) => setTimeout(r, 160));
    expect(got.length).toBe(0);
    hub.setSignal("price", 7);
    await new Promise((r) => setTimeout(r, 160));
    expect(got.length).toBe(1);
  });

  test("with no allowed set the old behaviour stands", async () => {
    const hub = new SignalHub();
    const got: string[] = [];
    const client = hub.register(new Map([["secret", "public"]]));
    client.send = (p) => got.push(p);
    hub.setSignal("secret", 5);
    await new Promise((r) => setTimeout(r, 160));
    expect(got.length).toBe(1);
  });
});

describe("every transport applies the guard", () => {
  const guard = async (name: string) => name !== "secret";

  // The transports share the singleton hub, so give it both values first.
  const seed = async () => {
    const hub = getSignalHub();
    hub.setSignal("price", 10);
    hub.setSignal("secret", 99);
    await new Promise((r) => setTimeout(r, 160));
  };

  test("SSE: the first snapshot frame omits the denied signal", async () => {
    await seed();
    const res = createSignalStream(req(), new URL("http://x/_tw/stream?s=price,secret"), { guard });
    const reader = res.body!.getReader();
    const { value } = await reader.read();
    const text = new TextDecoder().decode(value);
    await reader.cancel();
    expect(text).toContain("price");
    expect(text).not.toContain("secret");
  });

  test("long-poll: the snapshot frame omits the denied signal", async () => {
    await seed();
    const res = await createSignalLongPoll(req(), new URL("http://x/_tw/poll?s=price,secret"), { guard, maxWaitMs: 50 });
    const body = await res.json();
    const text = JSON.stringify(body);
    expect(text).toContain("price");
    expect(text).not.toContain("secret");
  });

  test("websocket: the snapshot frame omits the denied signal", async () => {
    await seed();
    const sent: string[] = [];
    const ws = { send: (d: string) => sent.push(d), close: () => {} };
    const client = attachSignalSocket(ws, new URL("http://x/_tw/ws?s=price,secret"), undefined, guard);
    // the guard is async, so the snapshot lands a tick later
    await new Promise((r) => setTimeout(r, 50));
    expect(sent.join("")).toContain("price");
    expect(sent.join("")).not.toContain("secret");
    expect(client.allowed?.has("secret")).toBe(false);
  });
});
