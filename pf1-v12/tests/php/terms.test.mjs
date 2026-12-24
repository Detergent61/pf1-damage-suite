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
  const total = (actor, {attackPhp}) => hooks.percentageEntries({
    message: { flags: { [FLAG_SCOPE]: { [FLAG_KEY]: { attacks: [attackPhp] } } } }
  }, actor).reduce((sum, entry) => sum + entry.value, 0);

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


  run("Each percentage term is rounded separately, including minimums and criticals", () => {
    const actor = {system:{attributes:{hp:{max:107,value:53}}}};
    const terms = parseTerms("10%hp.max + 10%hp.value").terms;
    assertEqual(resolveTerms(terms, actor), 15, "10.7 and 5.3 individually floor to 10 and 5");
    assertEqual(resolveTerms(terms, actor, 2), 31, "Critical multiplication precedes each term's floor");
    actor.system.attributes.hp = {max:5,value:5};
    assertEqual(resolveTerms(terms, actor), 2, "Each positive term below one has a one-point minimum");
    actor.system.attributes.hp = {max:0,value:0};
    assertEqual(resolveTerms(terms, actor), 0, "Zero-valued terms remain zero");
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
    assertEqual(total(actor, context), 200, "Both types resolve");
    assertEqual(reads, 1, "All parts share one target roll-data snapshot");
    percent = 20;
    assertEqual(total(actor, context), 400, "Next application reads fresh inputs");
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

  for (const name of results) console.log("PASS", name);
}
await runPf1PhpSelfTest();
