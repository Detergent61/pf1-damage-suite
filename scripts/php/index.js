/**
 * pf1-php  —  index.js
 *
 * Staged initialisation:
 *   • "init"  — patch foundry base-class evaluate (stops display errors immediately)
 *   • "pf1PostReady" — register PF1 hooks once the system's async startup is complete
 */

import { LEGACY_MODULE_IDS, SUITE_MODULE_ID, exposeSuiteApi } from "../shared/module-ids.js";
import { registerEarlyPatches, registerHooks } from "./hooks.js";
import { hasPhp, parseTerms, resolveTerms, simplifyPctExpr } from "./php-terms.js";

const MODULE_ID = SUITE_MODULE_ID;
const FEATURE_ID = LEGACY_MODULE_IDS.php;
let pf1PhpHooksRegistered = false;

function isDebugLoggingEnabled() {
  try {
    return game.settings.get(MODULE_ID, "debugLogging") === true;
  } catch (_) {
    return false;
  }
}

function debugLog(...args) {
  if (!isDebugLoggingEnabled()) return;
  console.log(...args);
}

function registerSettings() {
  game.settings.register(MODULE_ID, "debugLogging", {
    name: "PF1PHP.Settings.DebugLogging.Name",
    hint: "PF1PHP.Settings.DebugLogging.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: false,
  });
}

function registerPf1HooksOnce() {
  if (pf1PhpHooksRegistered) return;
  pf1PhpHooksRegistered = true;

  try {
    registerHooks();
    debugLog("PF1-PHP | Hooks registered.");
  } catch (err) {
    console.error("PF1-PHP | Hook registration error:", err);
  }
}

// Stage 1: patches that only need foundry globals (available at "init")
Hooks.once("init", () => {
  try {
    registerSettings();
    registerEarlyPatches();
    exposeSuiteApi("php", {
      featureId: FEATURE_ID,
      hasPhp,
      parseTerms,
      resolveTerms,
      simplifyPctExpr,
    });
    debugLog("PF1-PHP | Early patches applied.");
  } catch (err) {
    console.error("PF1-PHP | Early patch error:", err);
  }
});

// Stage 2: PF1 hooks that need pf1.* APIs.
// PF1's own async startup guarantees readiness at pf1PostReady, not generic ready.
Hooks.once("pf1PostReady", () => {
  registerPf1HooksOnce();
});

// Fallback for unexpected environments where pf1PostReady does not fire.
Hooks.once("ready", () => {
  globalThis.setTimeout(() => {
    if (game.system?.id !== "pf1") return;
    registerPf1HooksOnce();
  }, 0);
});
