import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const load = name => JSON.parse(readFileSync(new URL("../" + name, import.meta.url), "utf8"));
const manifest = load("module.json");
assert.equal(manifest.version, load("package.json").version);
assert.deepEqual(manifest.relationships.requires.map(r => r.id), ["lib-wrapper"]);

// The v14 server checks the full system version when saving moduleConfiguration.
// A bare major passes the management UI and rejects installed minor releases.
const { minimum, verified, maximum } = manifest.relationships.systems.find(r => r.id === "pf1").compatibility;
assert.equal(minimum, "12.1");
assert.equal(verified, "12.2");
assert.match(maximum, /^12\.\d+\.\d+$/);
const parts = maximum.split(".").map(Number);
assert.ok(parts[1] >= 99 && parts[2] >= 99, "The PF1 ceiling must cover v12 minor and patch releases");
console.log("PASS v12 manifest versions and required dependencies");
