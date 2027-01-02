import assert from "node:assert/strict";
import { setFlagData } from "../scripts/shared/flags.js";

const saved = globalThis.foundry;
class ForcedReplacement {
  constructor(value) { this.value = value; }
  static create(value) { return new this(value); }
}
globalThis.foundry = { data: { operators: { ForcedReplacement } } };
globalThis.Hooks ??= { once() {} };

try {
  // Foundry merges plain objects, which would keep every omitted setting.
  const updates = [];
  const item = { update: async (data) => updates.push(data), system: {} };
  await setFlagData(item, "scope", "config", { enabled: true });
  const stored = updates[0]["flags.scope.config"];
  assert.ok(stored instanceof ForcedReplacement);
  assert.deepEqual(stored.value, { enabled: true });
  console.log("PASS saving settings replaces the stored object");

  const { buildFlagUpdate } = await import("../src/health-over-time/item-config-ui.mjs");
  const { dot } = buildFlagUpdate(item, "dot", { formula: "1d6" }).flags["pf1-health-over-time"];
  assert.ok(dot instanceof ForcedReplacement);
  assert.deepEqual(dot.value, { formula: "1d6" });
  assert.equal(buildFlagUpdate(item, "regen", "5").flags["pf1-health-over-time"].regen, "5");
  console.log("PASS clearing damage over time types replaces the stored types");
} finally {
  globalThis.foundry = saved;
}
