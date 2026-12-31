import { describe, test, expect } from "bun:test";
import { createDefaultConfig, validateConfig } from "../packages/shared/tw/config/index.ts";

// signalStream was read loosely from the config object, so a typo there was
// silently ignored. It is a typed section now and a wrong value is an error.

const withStream = (signalStream: any) => {
  const cfg: any = createDefaultConfig();
  cfg.signalStream = signalStream;
  return validateConfig(cfg).filter((e: any) => String(e.path).startsWith("signalStream"));
};

describe("signalStream config validation", () => {
  test("a valid section produces no error", () => {
    expect(withStream({ maxClients: 100, maxHistory: 50, clientWrites: true, guard: () => true })).toEqual([]);
  });

  test("a typo is named as an unknown option", () => {
    const errs = withStream({ maxClient: 10 });
    expect(errs.length).toBe(1);
    expect(String(errs[0].message)).toContain("unknown option");
  });

  test("maxClients and maxHistory must be positive numbers", () => {
    expect(withStream({ maxClients: 0 }).length).toBe(1);
    expect(withStream({ maxHistory: -5 }).length).toBe(1);
    expect(withStream({ maxClients: "10" }).length).toBe(1);
  });

  test("clientWrites must be a boolean", () => {
    expect(withStream({ clientWrites: "yes" }).length).toBe(1);
  });

  test("guard must be a function", () => {
    const errs = withStream({ guard: 42 });
    expect(errs.length).toBe(1);
    expect(String(errs[0].message)).toContain("must be a function");
  });
});
