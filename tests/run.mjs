const { runPf1PhpSelfTest } = await import("./php/pf1-php-selftest.mjs");
await runPf1PhpSelfTest();

await import("./damage-suite-item-sheet.test.mjs");
await import("./item-hints.test.mjs");
await import("./phm/run.mjs");
await import("./damage-recorder/run.mjs");
await import("./health-over-time/run.mjs");

console.log("All PF1 Damage Suite tests passed.");
