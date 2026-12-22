import assert from 'node:assert/strict';

let rollEvaluations = 0;
globalThis.Roll = {
	defaultImplementation: class {
		constructor(formula) {
			this.formula = formula;
		}

		async evaluate() {
			rollEvaluations += 1;
			return { formula: this.formula, total: 7 };
		}
	},
};

const { HealthChangeInstance } = await import('../../src/health-over-time/data/regen-data.mjs');

const numeric = new HealthChangeInstance(' 5 ', 'numeric');
await numeric.parse();
assert.equal(numeric.value, 5);
assert.equal(rollEvaluations, 0);

const decimal = new HealthChangeInstance('.5', 'decimal');
await decimal.parse();
assert.equal(decimal.value, 0.5);
assert.equal(rollEvaluations, 0);

const formula = new HealthChangeInstance('1d6 + 1', 'formula');
await formula.parse();
assert.equal(formula.value, 7);
assert.equal(rollEvaluations, 1);

console.log('All regen data tests passed.');
