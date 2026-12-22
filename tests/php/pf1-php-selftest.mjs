/**
 * Lightweight PF1-PHP regression harness.
 *
 * Intended usage:
 *   - Foundry/browser console:
 *       await import("/modules/pf1-damage-suite/tests/php/pf1-php-selftest.mjs").then((m) => m.runPf1PhpSelfTest())
 *   - ESM-capable JS runtime with browser-like globals available.
 */

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`${message}\nExpected: ${expected}\nActual: ${actual}`);
  }
}

function assertDeepEqual(actual, expected, message) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    throw new Error(`${message}\nExpected: ${e}\nActual: ${a}`);
  }
}

function installMinimalGlobals() {
  globalThis.game ??= {
    i18n: { localize: (key) => key },
    modules: { get: () => null },
  };

  globalThis.foundry ??= {
    dice: {
      Roll: {
        safeEval: (expr) => Function(`"use strict"; return (${expr});`)(),
      },
    },
    utils: {
      randomID: () => "pf1phptest",
    },
  };
}

export async function runPf1PhpSelfTest() {
  installMinimalGlobals();

  const phpTerms = await import("../../scripts/php/php-terms.js");
  const hooks = await import("../../scripts/php/hooks.js");
  const { FLAG_KEY, FLAG_SCOPE, hasPhp, parseTerms, replacePhpFormulaData, resolveTerms } = phpTerms;
  const { __testHooks } = hooks;

  const results = [];
  const run = (name, fn) => {
    fn();
    results.push(name);
  };

  run("parseTerms computes arithmetic placeholder contribution", () => {
    const parsed = parseTerms("2*(10%hp.max)");
    assertEqual(parsed.cleaned, "2*(1)", "PHP formula should still clean to placeholder ones");
    assertEqual(parsed.placeholderValue, 2, "Placeholder contribution should reflect surrounding arithmetic");
    assertEqual(parsed.phpOnly, true, "Pure arithmetic PHP formula should still count as phpOnly");
  });

  run("parseTerms keeps mixed numeric formulas non-php-only", () => {
    const parsed = parseTerms("10%hp.max + 3");
    assertEqual(parsed.cleaned, "1 + 3", "Mixed formula should preserve the non-PHP numeric tail");
    assertEqual(parsed.placeholderValue, 1, "Single PHP term should contribute one placeholder point");
    assertEqual(parsed.phpOnly, false, "Mixed formula should not be flagged phpOnly");
  });

  run("parseTerms keeps flavored pure PHP formulas php-only", () => {
    const parsed = parseTerms("5%hp.value[Roll Bonus]");
    assertEqual(parsed.cleaned, "1[Roll Bonus]", "Flavored pure PHP formulas should preserve their flavor label");
    assertEqual(parsed.placeholderValue, 1, "Flavor labels should not affect placeholder contribution");
    assertEqual(parsed.phpOnly, true, "Flavor labels should not make pure PHP damage appear as real damage");
  });

  run("parseTerms keeps flavored mixed PHP formulas non-php-only", () => {
    const parsed = parseTerms("5%hp.value[Roll Bonus] + 3");
    assertEqual(parsed.cleaned, "1[Roll Bonus] + 3", "Flavored mixed formulas should preserve label and numeric tail");
    assertEqual(parsed.placeholderValue, 1, "Only the PHP placeholder should count as phantom damage");
    assertEqual(parsed.phpOnly, false, "Real numeric damage should still make the formula mixed");
  });

  run("parseTerms returns isolated term objects across cached calls", () => {
    const first = parseTerms("50%hp.max");
    first.terms[0].pctExpr = "999";

    const second = parseTerms("50%hp.max");
    assertEqual(second.terms[0].pctExpr, "50", "Cached parse results should clone terms before returning them");
  });

  run("tokenized PHP formulas round-trip through parser cache", () => {
    const tokenized = replacePhpFormulaData("10%hp.max + 2", {}, {}, null);
    assertEqual(tokenized, "pf1php.pf1phptest + 2", "Raw PHP terms should tokenize before Foundry formula replacement");
    assertEqual(hasPhp(tokenized), true, "Tokenized formulas should still be recognized as PHP formulas");

    const parsed = parseTerms(tokenized);
    assertEqual(parsed.cleaned, "1 + 2", "Tokenized PHP terms should clean to their placeholder value");
    assertDeepEqual(parsed.terms, [{ pctExpr: "10", hpType: "max" }], "Tokenized PHP terms should recover their stored PHP payload");
  });

  run("PHP resolution floors like PF1 while preserving minimum one", () => {
    const actor = {
      system: {
        attributes: {
          hp: { max: 15, value: 15 },
        },
      },
      getRollData: () => ({}),
    };

    assertEqual(
      resolveTerms(parseTerms("10%hp.max").terms, actor),
      1,
      "A 1.5 PHP result should floor instead of rounding up"
    );
    assertEqual(
      resolveTerms(parseTerms("1%hp.max").terms, actor),
      1,
      "A positive PHP result below 1 should still be promoted to 1"
    );
  });

  run("literal PHP damage avoids target roll data on the NAS path", () => {
    const actor = {
      system: { attributes: { hp: { max: 1000 } } },
      getRollData() { throw new Error("Literal PHP must not request roll data"); },
    };
    const attackPhp = {
      normalParts: [{ terms: parseTerms("(5+5)%hp.max").terms, damageType: ["fire"] }],
    };
    const applied = __testHooks.buildPhpNasApplyDataForActor(actor, {
      attackPhp, ratio: 1, isHealing: false, critMult: 1,
    });
    assertEqual(applied.value, 100, "Arithmetic percentages need only the HP snapshot");
  });

  run("dynamic PHP terms share one roll-data read per application", () => {
    let reads = 0;
    let percent = 10;
    const actor = {
      system: { attributes: { hp: { max: 1000 } } },
      getRollData() { reads++; return { percent }; },
    };
    const attackPhp = {
      normalParts: [
        { terms: parseTerms("(@percent)%hp.max").terms, damageType: ["fire"] },
        { terms: parseTerms("(@percent)%hp.max").terms, damageType: ["cold"] },
      ],
    };
    const context = { attackPhp, ratio: 1, isHealing: false, critMult: 1 };
    assertEqual(__testHooks.buildPhpNasApplyDataForActor(actor, context).value, 200, "Both types resolve");
    assertEqual(reads, 1, "All parts share one target roll-data snapshot");
    percent = 20;
    assertEqual(__testHooks.buildPhpNasApplyDataForActor(actor, context).value, 400, "Next application reads fresh inputs");
    assertEqual(reads, 2, "Snapshots must not persist between applications");
  });

  run("literal PHP resolution does not require roll data", () => {
    const actor = {
      system: { attributes: { hp: { max: 1000 } } },
      getRollData() { throw new Error("Literal PHP must not request roll data"); },
    };
    assertEqual(resolveTerms(parseTerms("10%hp.max").terms, actor), 100, "Direct resolution is lazy too");
  });

  run("PHP resolution preserves read-only caller contexts", () => {
    const actor = {
      system: { attributes: { hp: { max: 1000 } } },
      getRollData: () => ({ percent: 10 }),
    };
    const terms = parseTerms("(@percent)%hp.max").terms;
    const context = Object.freeze({ hp: { max: 500 } });
    assertEqual(resolveTerms(terms, actor, 1, context), 50, "A supplied HP snapshot stays authoritative");
    assertEqual(resolveTerms(terms, actor, 1, { ...context, rollData: { percent: 20 } }), 100, "Explicit roll data stays authoritative");
  });

  run("flavored pure PHP damage parts are marked as placeholders", () => {
    const action = {};
    const parts = [
      {
        base: "5%hp.value[Roll Bonus]",
        extra: [],
        damageType: ["fire"],
        type: "normal",
      },
    ];

    __testHooks.onPreDamageRoll(action, { attackCount: 0 }, parts);

    const attackState = action.__pf1phpAttacks?.[0];
    assertEqual(parts[1].base, "1[Roll Bonus]", "PF1 should still receive the labeled placeholder formula");
    assertEqual(attackState?.normalParts?.[0]?.phpOnly, true, "Flavored pure PHP rows should be hidden as placeholders");
    assertEqual(attackState?.normalParts?.[0]?.partIdx, 1, "Synthetic zero rows should not steal the PHP placeholder row");
    assertEqual(attackState?.normalParts?.[0]?.placeholderValue, 1, "Flavored placeholders should keep their phantom value");
  });

  run("late conditional PHP damage is captured after an earlier normal roll pass", () => {
    const action = {};
    __testHooks.onPreDamageRoll(action, { attackCount: 0 }, [
      {
        base: "1d8 + 4",
        extra: [],
        damageType: ["bludgeoning"],
        type: "normal",
      },
    ]);

    const parts = [
      {
        base: "1d8 + 4",
        extra: [],
        damageType: ["bludgeoning"],
        type: "normal",
      },
      {
        base: "5%hp.value[Roll Bonus]",
        extra: [],
        damageType: ["fire"],
        type: "normal",
      },
    ];
    __testHooks.onPreDamageRoll(action, { attackCount: 0 }, parts);

    const attackState = action.__pf1phpAttacks?.[0];
    assertEqual(parts[2].base, "1[Roll Bonus]", "Late conditional PHP should still be cleaned for PF1's roll");
    assertEqual(attackState?.normalParts?.length, 1, "Late conditional PHP should be captured once");
    assertEqual(attackState?.normalParts?.[0]?.phpOnly, true, "Late conditional PHP should still hide the placeholder row");
    assertEqual(attackState?.normalParts?.[0]?.partIdx, 2, "Late conditional PHP should use its actual generated roll row");
  });

  run("late conditional PHP metadata reaches serialized chat damage", () => {
    const action = {};
    __testHooks.onPreDamageRoll(action, { attackCount: 0 }, [
      {
        base: "1d8 + 4",
        extra: [],
        damageType: ["bludgeoning"],
        type: "normal",
      },
    ]);
    __testHooks.onPreDamageRoll(action, { attackCount: 0 }, [
      {
        base: "1d8 + 4",
        extra: [],
        damageType: ["bludgeoning"],
        type: "normal",
      },
      {
        base: "5%hp.value[Roll Bonus]",
        extra: [],
        damageType: ["fire"],
        type: "normal",
      },
    ]);

    const phpRoll = { total: 1, options: {} };
    const zeroRoll = { total: 0, options: {} };
    const actionUse = {
      action,
      shared: {
        rollData: { action: { ability: { critMult: 2 } }, critMultBonus: 0 },
        chatData: {
          system: {
            rolls: {
              attacks: [
                {
                  damage: [
                    { total: 12, options: {} },
                    zeroRoll,
                    phpRoll,
                  ],
                  critDamage: [],
                },
              ],
            },
          },
        },
        templateData: {},
      },
    };

    __testHooks.onPreDisplayActionUse(actionUse);

    const attackPhp = actionUse.shared.chatData.flags?.[FLAG_SCOPE]?.[FLAG_KEY]?.attacks?.[0];
    assertEqual(attackPhp?.normalParts?.length, 1, "Late conditional PHP should be written into chat metadata");
    assertEqual(zeroRoll.options._pf1phpSyntheticZeroBase, true, "Synthetic zero rows should be marked for hiding");
    assertEqual(phpRoll.options.phpPlaceholder, true, "Late conditional PHP roll should be marked as a placeholder");
    assertEqual(phpRoll.options.phpPhantomValue, 1, "Late conditional PHP roll should retain its phantom value");
  });

  run("repeated critical passes do not duplicate PHP metadata", () => {
    const action = {};
    const makeNormalParts = () => [
      {
        base: "1d8 + 4",
        extra: [],
        damageType: ["bludgeoning"],
        type: "normal",
      },
      {
        base: "5%hp.value[Roll Bonus]",
        extra: [],
        damageType: ["fire"],
        type: "normal",
      },
    ];
    const makeCritParts = () => [
      {
        base: "1d8 + 4",
        extra: [],
        damageType: ["bludgeoning"],
        type: "normal",
      },
      {
        base: "5%hp.value[Roll Bonus]",
        extra: [],
        damageType: ["fire"],
        type: "normal",
      },
      {
        base: "10%hp.max[Critical Roll Bonus]",
        extra: [],
        damageType: ["fire"],
        type: "crit",
      },
    ];

    __testHooks.onPreDamageRoll(action, { attackCount: 0 }, makeNormalParts());
    __testHooks.onPreDamageRoll(action, { attackCount: 0 }, makeCritParts());
    __testHooks.onPreDamageRoll(action, { attackCount: 0 }, makeCritParts());

    const attackState = action.__pf1phpAttacks?.[0];
    assertEqual(attackState?.normalParts?.length, 1, "Normal PHP should not duplicate across critical passes");
    assertEqual(attackState?.critParts?.length, 1, "Critical-only PHP should not duplicate across repeated crit rolls");
    assertEqual(attackState?.critParts?.[0]?.phpOnly, true, "Critical-only PHP should still hide its placeholder row");
  });

  run("serialized roll decomposition splits non-PHP and phantom values", () => {
    const breakdown = __testHooks.decomposeSerializedAttackRolls(
      {
        damage: [
          { total: 5, options: { phpPlaceholderValue: 2, phpPhantomValue: 2 } },
          { total: 4, options: {} },
        ],
      },
      {
        normalRollTypes: [["fire"], ["cold"]],
      },
      false
    );

    assertDeepEqual(
      breakdown.nonPhpEntries,
      [
        { raw: 3, typeIds: ["fire"] },
        { raw: 4, typeIds: ["cold"] },
      ],
      "Decomposition should preserve the non-PHP remainder per row"
    );
    assertDeepEqual(
      breakdown.phantomEntries,
      [
        { raw: 2, typeIds: ["fire"] },
      ],
      "Decomposition should preserve only the PHP placeholder portion as phantom damage"
    );
  });

  run("button multiplier prefers structured fields before text fallbacks", () => {
    assertEqual(__testHooks.getButtonMultiplier({ applyMultiplier: 0.5 }), 0.5, "Structured numeric multiplier should win");
    assertEqual(
      __testHooks.getButtonMultiplier({ element: { dataset: { action: "applyHalf" } } }),
      0.5,
      "Structured text tokens should still resolve half-apply"
    );
    assertEqual(
      __testHooks.getButtonMultiplier({
        element: {
          dataset: {
            action: "applyDamage",
            ratio: "0.5",
            tooltip: "PF1.ApplyHealing",
          },
        },
      }),
      0.5,
      "NAS healing clones should use their structured ratio even after replacing the half tooltip"
    );
  });

  run("native PF1 healing buttons remain healing through the NAS PHP handoff", () => {
    const attackPhp = {
      allPhp: true,
      hasNonlethal: false,
      normalParts: [],
      critParts: [],
      nonCritParts: [],
    };
    const button = {
      dataset: {
        action: "applyDamage",
        value: "-1",
        ratio: "1",
        tooltip: "PF1.ApplyHealth.Heal",
        tags: "nonlethal",
      },
      closest: () => ({ dataset: { index: "0" } }),
    };
    const context = __testHooks.buildPhpNasButtonContext(
      {
        actionSource: { actionType: "heal", isHealing: true },
        flags: {
          [FLAG_SCOPE]: {
            [FLAG_KEY]: {
              attacks: [attackPhp],
              critMult: 2,
            },
          },
        },
        system: { config: { nonlethal: true } },
      },
      { currentTarget: button }
    );

    assertEqual(context?.isHealing, true, "The native negative apply value should survive target-specific PHP rebuilding");
    assertEqual(context?.asNonlethal, undefined, "Healing actions must not inherit damage-only nonlethal handling");
    assertEqual(
      __testHooks.getSignedPhpApplyValue(10, context?.isHealing),
      -10,
      "The rebuilt PHP magnitude should be handed to NAS as healing"
    );
  });

  run("half scaling floors damage and healing identically", () => {
    assertEqual(__testHooks.finalizePhpAmount(3, 0.5, false), 1, "Half damage should floor the positive magnitude");
    assertEqual(__testHooks.finalizePhpAmount(3, 0.5, true), 1, "Half healing should floor before applying its sign");
    assertDeepEqual(
      __testHooks.scaleEntriesForApplyRatio(
        [
          { raw: 3, typeIds: ["fire"] },
          { raw: 1, typeIds: ["cold"] },
        ],
        0.5
      ),
      [{ raw: 1, typeIds: ["fire"] }],
      "NAS handoff should floor each instance before vulnerability and resistance processing"
    );
  });

  run("reduction helpers normalize numeric and object inputs", () => {
    assertEqual(__testHooks.getReductionAmount({ total: 4, hardness: 2 }), 4, "Reduction amount should prefer explicit total values");
    assertEqual(__testHooks.getReductionHardnessAmount({ total: 4, hardness: 2 }), 2, "Hardness extraction should prefer hardness when available");
    assertEqual(__testHooks.getReductionAmount(3), 3, "Plain numeric reduction should still be supported");
  });

  run("stored base entries are cloned before reuse", () => {
    const app = {
      _pf1phpBaseEntries: [{ raw: 7, typeIds: ["fire"] }],
    };

    const first = __testHooks.getApplyBaseEntries(app);
    first[0].raw = 99;
    first[0].typeIds.push("cold");

    const second = __testHooks.getApplyBaseEntries(app);
    assertDeepEqual(
      second,
      [{ raw: 7, typeIds: ["fire"] }],
      "Stored base entries should be defensively cloned for each rebuild"
    );
  });

  run("manual vulnerability amplification remains type-aware", () => {
    const lookup = {
      standard: new Set(["fire"]),
      custom: new Set(["holy"]),
    };

    const entries = [
      { raw: 5, typeIds: ["fire"] },
      { raw: 4, typeIds: ["slashing"] },
      { raw: 3, typeIds: ["Holy"] },
    ];

    assertDeepEqual(
      __testHooks.applyManualVulnerabilityToEntries(entries, lookup),
      [
        { raw: 7, typeIds: ["fire"] },
        { raw: 4, typeIds: ["slashing"] },
        { raw: 4, typeIds: ["Holy"] },
      ],
      "Manual vulnerability handling should still amplify only matching typed entries"
    );
  });

  run("fractional PHP uses PF1 rounding before ER and vulnerability", () => {
    globalThis.pf1 = {
      registry: {
        damageTypes: new Map([
          ["fire", { id: "fire", name: "Fire", isEnergy: true }],
        ]),
      },
      config: {},
    };

    const makeActor = (traits = {}) => ({
      uuid: "Actor.rounding",
      system: {
        attributes: {
          hp: { max: 25, value: 25 },
        },
        traits,
      },
      getRollData: () => ({}),
    });
    const attackPhp = {
      normalParts: [{ terms: parseTerms("10%hp.max").terms, damageType: ["fire"] }],
      critParts: [],
      nonCritParts: [],
      normalRollTypes: [["fire"]],
      critRollTypes: [],
      allPhp: true,
      hasNonlethal: false,
    };
    const makeOptions = () => ({
      message: {
        flags: {
          [FLAG_SCOPE]: {
            [FLAG_KEY]: {
              attacks: [attackPhp],
            },
          },
        },
        systemRolls: {
          attacks: [
            {
              damage: [
                {
                  total: 1,
                  options: {
                    phpPlaceholder: true,
                    phpPlaceholderValue: 1,
                    phpPhantomValue: 1,
                    damageType: ["fire"],
                  },
                },
              ],
              critDamage: [],
            },
          ],
        },
      },
      attackIndex: 0,
      value: 1,
      ratio: 1,
      reduction: 0,
    });

    const resistedOptions = makeOptions();
    __testHooks.onApplyDamage(makeActor({
      eres: {
        value: [{ amount: 1, operator: true, types: ["fire"] }],
      },
    }), resistedOptions);
    assertEqual(resistedOptions.value, 1, "A 2.5 PHP result should floor to 2 before fire resistance 1");

    const vulnerableOptions = makeOptions();
    __testHooks.onApplyDamage(makeActor({
      dv: {
        standard: new Set(["fire"]),
      },
    }), vulnerableOptions);
    assertEqual(vulnerableOptions.value, 3, "Vulnerability should add floor(2 * 0.5) after PHP floors to 2");

    const combinedOptions = makeOptions();
    __testHooks.onApplyDamage(makeActor({
      dv: {
        standard: new Set(["fire"]),
      },
      eres: {
        value: [{ amount: 1, operator: true, types: ["fire"] }],
      },
    }), combinedOptions);
    assertEqual(
      combinedOptions.value,
      2,
      "PF1 vulnerability should amplify the floored value before energy resistance is subtracted"
    );

    const immuneOptions = makeOptions();
    __testHooks.onApplyDamage(makeActor({
      dv: {
        standard: new Set(["fire"]),
      },
      di: {
        standard: new Set(["fire"]),
      },
      eres: {
        value: [{ amount: 1, operator: true, types: ["fire"] }],
      },
    }), immuneOptions);
    assertEqual(immuneOptions.value, 0, "Immunity should zero the amplified instance before reductions are applied");

    const healingOptions = makeOptions();
    healingOptions.value = -1;
    healingOptions.nasHealing = true;
    __testHooks.onApplyDamage(makeActor({
      dv: {
        standard: new Set(["fire"]),
      },
      eres: {
        value: [{ amount: 1, operator: true, types: ["fire"] }],
      },
    }), healingOptions);
    assertEqual(healingOptions.value, -2, "Healing should use the same floored PHP base while bypassing ER");
  });

  run("half bootstrap seed is consumed once", () => {
    const options = { _pf1phpHalfBootstrap: 1 };
    assertEqual(__testHooks.consumeHalfBootstrapSeed(options, 99), 1, "Explicit bootstrap seed should be returned");
    assert(!("_pf1phpHalfBootstrap" in options), "Bootstrap seed should be removed after consumption");
  });

  run("NAS half healing is never converted into a positive bootstrap seed", () => {
    const attackPhp = {
      normalParts: [],
      critParts: [],
      nonCritParts: [],
      allPhp: true,
      hasNonlethal: false,
    };
    const options = {
      message: {
        flags: {
          [FLAG_SCOPE]: {
            [FLAG_KEY]: {
              attacks: [attackPhp],
            },
          },
        },
      },
      attackIndex: 0,
      ratio: 0.5,
      nasHealing: true,
      element: {
        dataset: {
          action: "applyDamage",
          ratio: "0.5",
          nasHealingMode: "healing-clone",
        },
      },
    };

    const value = __testHooks.prepareStaticPhpApply(-2, options);
    assertEqual(value, -2, "A NAS half heal should retain its negative value");
    assertEqual(options._pf1phpIsHealing, true, "Healing intent should survive downstream wrappers");
    assert(!("_pf1phpHalfBootstrap" in options), "Healing must never receive the damage-only bootstrap seed");
  });

  run("multiple PHP rows apply consistent half damage and half healing", () => {
    globalThis.pf1 = {
      registry: {
        damageTypes: new Map([
          ["fire", { id: "fire", name: "Fire", isEnergy: true }],
          ["cold", { id: "cold", name: "Cold", isEnergy: true }],
        ]),
      },
    };

    const actor = {
      uuid: "Actor.multi-php",
      system: {
        attributes: {
          hp: { max: 100, value: 100 },
        },
        traits: {},
      },
      getRollData: () => ({}),
    };
    const attackPhp = {
      normalParts: [
        {
          terms: parseTerms("20%hp.max").terms,
          damageType: ["fire"],
          phpOnly: true,
          placeholderValue: 1,
          partIdx: 0,
        },
        {
          terms: parseTerms("30%hp.max").terms,
          damageType: ["cold"],
          phpOnly: true,
          placeholderValue: 1,
          partIdx: 1,
        },
      ],
      critParts: [],
      nonCritParts: [],
      normalRollTypes: [["fire"], ["cold"]],
      critRollTypes: [],
      allPhp: true,
      hasNonlethal: false,
    };
    const message = {
      flags: {
        [FLAG_SCOPE]: {
          [FLAG_KEY]: {
            attacks: [attackPhp],
            critMult: 2,
          },
        },
      },
      systemRolls: {
        attacks: [
          {
            damage: [
              {
                total: 1,
                options: {
                  phpPlaceholder: true,
                  phpPlaceholderValue: 1,
                  phpPhantomValue: 1,
                  damageType: ["fire"],
                },
              },
              {
                total: 1,
                options: {
                  phpPlaceholder: true,
                  phpPlaceholderValue: 1,
                  phpPhantomValue: 1,
                  damageType: ["cold"],
                },
              },
            ],
            critDamage: [],
          },
        ],
      },
    };
    const damageElement = {
      dataset: {
        action: "applyDamage",
        ratio: "0.5",
        tooltip: "PF1.ApplyHealth.Half",
      },
    };
    const healingElement = {
      dataset: {
        action: "applyDamage",
        ratio: "0.5",
        tooltip: "PF1.ApplyHealing",
        nasHealingMode: "healing-clone",
      },
    };

    const damageOptions = {
      message,
      attackIndex: 0,
      value: 1,
      ratio: 0.5,
      reduction: 0,
      element: damageElement,
    };
    __testHooks.onApplyDamage(actor, damageOptions);
    assertEqual(damageOptions.value, 25, "Two PHP rows totaling 50% HP should deal 25 damage when halved");

    const healingOptions = {
      message,
      attackIndex: 0,
      value: -2,
      ratio: 0.5,
      reduction: 0,
      nasHealing: true,
      element: healingElement,
    };
    __testHooks.onApplyDamage(actor, healingOptions);
    assertEqual(healingOptions.value, -25, "Two PHP rows totaling 50% HP should heal 25 HP when halved");
  });

  run("displayed phantom helper handles traitless actors", () => {
    const total = __testHooks.getAdjustedDisplayedPhantomFromEntries(
      [{ raw: 3, typeIds: ["fire"] }],
      {},
      0.5
    );
    assertEqual(total, 1, "Displayed phantom helper should still scale and floor traitless actors");
  });

  run("single-target apply seed promotes PHP damage into app value for downstream automation", () => {
    globalThis.pf1 = {
      registry: {
        damageTypes: new Map([
          ["fire", { id: "fire", name: "Fire", isEnergy: true }],
        ]),
      },
    };

    const actor = {
      system: {
        attributes: {
          hp: { max: 10, value: 10 },
        },
      },
      getRollData: () => ({}),
    };

    const attackPhp = {
      normalParts: [{ terms: parseTerms("50%hp.max").terms, damageType: ["fire"] }],
      critParts: [],
      nonCritParts: [],
      allPhp: false,
      hasNonlethal: false,
    };

    const message = {
      flags: {
        [FLAG_SCOPE]: {
          [FLAG_KEY]: {
            attacks: [attackPhp],
            critMult: 2,
          },
        },
      },
      systemRolls: {
        attacks: [
          {
            damage: [
              {
                total: 6,
                options: {
                  phpPlaceholderValue: 1,
                  phpPhantomValue: 1,
                  damageType: ["fire"],
                },
              },
            ],
            critDamage: [],
          },
        ],
      },
    };

    const target = {
      uuid: "Actor.test",
      actor,
      ratio: 1,
      defenses: null,
    };

    const app = {
      instances: [{ value: 6, types: ["fire"] }],
      value: 6,
      isHealing: false,
      damageOptions: { message, attackIndex: 0 },
      targets: new Map([[target.uuid, target]]),
      _refreshTarget: () => {},
    };

    const seeded = __testHooks.seedSingleTargetPhpApplyApp(app);
    assertEqual(seeded, true, "Single-target apply apps should be seedable when PHP metadata is present");
    assertEqual(app.value, 10, "Seeded app value should include the resolved PHP damage, not the placeholder");
    assertDeepEqual(
      __testHooks.getApplyBaseEntries(app),
      [{ raw: 6, typeIds: ["fire"] }],
      "Stored base entries should preserve the pre-rebuild placeholder damage"
    );
    assertDeepEqual(
      app.instances,
      [{ formula: "10", value: 10, types: ["fire"] }],
      "Seeded app instances should expose the rebuilt non-PHP plus PHP damage bundle"
    );
  });

  run("NAS handoff entries expose resolved PHP damage before NAS defenses", () => {
    globalThis.pf1 = {
      registry: {
        damageTypes: new Map([
          ["fire", { id: "fire", name: "Fire", isEnergy: true }],
        ]),
      },
    };

    const actor = {
      system: {
        attributes: {
          hp: { max: 10, value: 10 },
        },
      },
      getRollData: () => ({}),
    };

    const attackPhp = {
      normalParts: [{ terms: parseTerms("50%hp.max").terms, damageType: ["fire"] }],
      critParts: [],
      nonCritParts: [],
      normalRollTypes: [["fire"]],
      critRollTypes: [],
    };

    const message = {
      systemRolls: {
        attacks: [
          {
            damage: [
              {
                total: 6,
                options: {
                  phpPlaceholderValue: 1,
                  phpPhantomValue: 1,
                  damageType: ["fire"],
                },
              },
            ],
            critDamage: [],
          },
        ],
      },
    };

    assertDeepEqual(
      __testHooks.buildNasResolvedEntriesForActor(actor, attackPhp, message, 0, false, 1),
      [{ raw: 10, typeIds: ["fire"] }],
      "NAS handoff should replace the placeholder with target-resolved PHP damage while preserving non-PHP remainder"
    );
  });

  run("NAS half damage defers PHP scaling when PHM final order is available", () => {
    class PhmApplyDamage {}
    Object.defineProperty(PhmApplyDamage, "_pf1PhmPatched", { value: true });
    globalThis.pf1 = {
      applications: {
        ApplyDamage: PhmApplyDamage,
      },
      registry: {
        damageTypes: new Map([
          ["fire", { id: "fire", name: "Fire", isEnergy: true }],
        ]),
      },
    };

    const actor = {
      uuid: "Actor.php-half",
      system: {
        attributes: {
          hp: { max: 1000, value: 1000 },
        },
      },
      getRollData: () => ({}),
    };
    const attackPhp = {
      normalParts: [{ terms: parseTerms("10%hp.max").terms, damageType: ["fire"] }],
      critParts: [],
      nonCritParts: [],
      normalRollTypes: [["fire"]],
      critRollTypes: [],
      allPhp: true,
      hasNonlethal: false,
    };
    const message = {
      systemRolls: {
        attacks: [{
          damage: [{
            total: 1,
            options: {
              phpPlaceholderValue: 1,
              phpPhantomValue: 1,
              damageType: ["fire"],
            },
          }],
          critDamage: [],
        }],
      },
      uuid: "ChatMessage.php-half",
    };
    const context = {
      action: null,
      asNonlethal: false,
      attackIndex: 0,
      attackPhp,
      button: { dataset: { action: "applyDamage", ratio: "0.5" } },
      critMult: 1,
      isCritical: false,
      isHealing: false,
      item: null,
      message,
      ratio: 0.5,
      sourceEvent: null,
    };

    const deferred = __testHooks.buildPhpNasApplyDataForActor(actor, context);
    assertEqual(deferred.value, 100, "PHM final order should receive the full PHP value");
    assertEqual(deferred.options.ratio, 1, "The PF1 target should calculate full defenses before PHM applies half");
    assertEqual(deferred.options._pf1phpDeferredApplyRatio, 0.5, "The half ratio should be carried for PHM finalization");
    assertDeepEqual(
      deferred.options.instances.map((instance) => instance.value),
      [100],
      "Deferred PHP handoff should not pre-scale instances"
    );

    globalThis.pf1.applications.ApplyDamage = class ApplyDamage {};
    const fallback = __testHooks.buildPhpNasApplyDataForActor(actor, context);
    assertEqual(fallback.value, 50, "Without PHM final order, PHP should keep the old pre-scaled NAS payload");
    assertEqual(fallback.options._pf1phpDeferredApplyRatio, undefined, "Fallback payload should not carry PHM-only metadata");
    assertDeepEqual(
      fallback.options.instances.map((instance) => instance.value),
      [50],
      "Fallback PHP handoff should keep pre-scaled instances"
    );

    globalThis.pf1.applications.ApplyDamage = PhmApplyDamage;
    const healing = __testHooks.buildPhpNasApplyDataForActor(actor, {
      ...context,
      isHealing: true,
    });
    assertEqual(healing.value, -50, "Half healing should keep the existing pre-scaled PHP path");
    assertEqual(healing.options._pf1phpDeferredApplyRatio, undefined, "Healing should not use deferred damage metadata");
  });

  run("resolved apply value respects NAS absorption after PHP rebuild", () => {
    const attackPhp = {
      normalParts: [],
      critParts: [],
      nonCritParts: [],
      allPhp: false,
      hasNonlethal: false,
    };
    const message = {
      flags: {
        [FLAG_SCOPE]: {
          [FLAG_KEY]: {
            attacks: [attackPhp],
          },
        },
      },
    };

    const normalOptions = {
      message,
      attackIndex: 0,
      value: 7,
      reduction: 3,
      _pf1phpResolvedValue: 10,
    };
    __testHooks.onApplyDamage({}, normalOptions);
    assertEqual(normalOptions.value, 10, "Normal resolved apply should still use PHP's rebuilt target value");
    assertEqual(normalOptions.reduction, 0, "Normal resolved apply should clear already-applied PF1 reduction");

    const absorbedOptions = {
      message,
      attackIndex: 0,
      value: 7,
      reduction: 2,
      _pf1phpResolvedValue: 10,
      _nasAbsorptionApplied: true,
    };
    __testHooks.onApplyDamage({}, absorbedOptions);
    assertEqual(absorbedOptions.value, 7, "NAS-reduced damage should not be restored to the pre-absorption PHP value");
    assertEqual(absorbedOptions.reduction, 2, "NAS post-absorption reduction should remain available to PF1");

    const fullyAbsorbedOptions = {
      message,
      attackIndex: 0,
      value: 0,
      reduction: 2,
      _pf1phpResolvedValue: 10,
      _nasAbsorptionApplied: true,
    };
    __testHooks.onApplyDamage({}, fullyAbsorbedOptions);
    assertEqual(fullyAbsorbedOptions.value, 0, "A NAS no-op apply should not be resurrected by PHP metadata");
    assertEqual(fullyAbsorbedOptions.reduction, 2, "No-op NAS absorption should preserve the caller's reduction state");
  });

  run("NAS pre-resolved apply options are not resolved a second time", () => {
    const attackPhp = {
      normalParts: [{ terms: parseTerms("50%hp.max").terms, damageType: ["fire"] }],
      critParts: [],
      nonCritParts: [],
      allPhp: false,
      hasNonlethal: false,
    };
    const actor = {
      system: {
        attributes: {
          hp: { max: 10, value: 10 },
        },
      },
      getRollData: () => ({}),
    };
    const options = {
      message: {
        flags: {
          [FLAG_SCOPE]: {
            [FLAG_KEY]: {
              attacks: [attackPhp],
            },
          },
        },
      },
      attackIndex: 0,
      value: 5,
      ratio: 1,
      reduction: 0,
      _pf1phpNasResolved: true,
    };

    __testHooks.onApplyDamage(actor, options);
    assertEqual(options.value, 5, "Pre-resolved NAS damage should pass through unchanged");
  });

  const summary = `PF1-PHP self-test passed (${results.length} checks)`;
  console.log(summary, results);
  return { summary, results };
}
