export const SUITE_MODULE_ID = "pf1-damage-suite";
export const SUITE_MODULE_TITLE = "PF1 Damage Suite";

export const LEGACY_MODULE_IDS = Object.freeze({
  php: "pf1-php",
  phm: "pf1-phm",
  healthOverTime: "pf1-health-over-time",
  damageRecorder: "pf1-damage-recorder",
});

export function getSuiteModule() {
  return globalThis.game?.modules?.get?.(SUITE_MODULE_ID) ?? null;
}

export function exposeSuiteApi(featureKey, api = {}) {
  const moduleRecord = getSuiteModule();
  if (!moduleRecord) return null;
  moduleRecord.api ??= {};
  moduleRecord.api[featureKey] = api;
  return moduleRecord;
}
