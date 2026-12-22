import assert from "node:assert/strict";
import { captureHealthState, getDamageTaken } from "../../scripts/damage-recorder/health.js";

function run(name, test) {
  try {
    test();
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

run("records normal HP and temporary HP loss", () => {
  const previous = {
    useWoundsAndVigor: false,
    hpValue: 30,
    hpTemp: 5,
    hpNonlethal: 0,
  };
  const current = {
    useWoundsAndVigor: false,
    hpValue: 27,
    hpTemp: 0,
    hpNonlethal: 0,
  };

  assert.equal(getDamageTaken(previous, current), 8);
});

run("records nonlethal increases as damage", () => {
  const previous = {
    useWoundsAndVigor: false,
    hpValue: 30,
    hpTemp: 0,
    hpNonlethal: 2,
  };
  const current = {
    useWoundsAndVigor: false,
    hpValue: 30,
    hpTemp: 0,
    hpNonlethal: 9,
  };

  assert.equal(getDamageTaken(previous, current), 7);
});

run("ignores healing", () => {
  const previous = {
    useWoundsAndVigor: false,
    hpValue: 10,
    hpTemp: 0,
    hpNonlethal: 6,
  };
  const current = {
    useWoundsAndVigor: false,
    hpValue: 18,
    hpTemp: 0,
    hpNonlethal: 0,
  };

  assert.equal(getDamageTaken(previous, current), 0);
});

run("records wounds and vigor losses", () => {
  const previous = {
    useWoundsAndVigor: true,
    vigorValue: 18,
    vigorTemp: 4,
    woundsValue: 8,
  };
  const current = {
    useWoundsAndVigor: true,
    vigorValue: 10,
    vigorTemp: 0,
    woundsValue: 6,
  };

  assert.equal(getDamageTaken(previous, current), 14);
});

run("captures PF1 health state from an actor", () => {
  const actor = {
    system: {
      attributes: {
        hp: {
          value: "12",
          temp: "3",
          nonlethal: "4",
        },
      },
    },
  };

  assert.deepEqual(captureHealthState(actor), {
    useWoundsAndVigor: false,
    hpValue: 12,
    hpTemp: 3,
    hpNonlethal: 4,
    vigorValue: 0,
    vigorTemp: 0,
    woundsValue: 0,
  });
});
