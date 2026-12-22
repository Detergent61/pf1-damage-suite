import { SUITE_MODULE_ID } from "./module-ids.js";

const suiteWrappers = new Map();

export function registerSuiteWrapper(target, wrapper, type, { id = null, order = 100 } = {}) {
  const wrapperApi = globalThis.libWrapper;
  if (!wrapperApi?.register) return false;

  const wrapperType = type ?? wrapperApi.WRAPPER;
  let record = suiteWrappers.get(target);

  if (!record) {
    record = {
      entries: [],
      type: wrapperType,
    };
    suiteWrappers.set(target, record);

    wrapperApi.register(
      SUITE_MODULE_ID,
      target,
      function pf1DamageSuiteWrapper(wrapped, ...args) {
        let next = (...nextArgs) => wrapped.call(this, ...nextArgs);
        for (let index = record.entries.length - 1; index >= 0; index -= 1) {
          const entry = record.entries[index];
          const previous = next;
          next = (...nextArgs) => entry.wrapper.call(this, previous, ...nextArgs);
        }
        return next(...args);
      },
      wrapperType,
    );
  } else if (record.type !== wrapperType) {
    console.error(
      `PF1 Damage Suite | Cannot register ${target} as ${wrapperType}; already registered as ${record.type}.`,
    );
    return false;
  }

  if (id && record.entries.some((entry) => entry.id === id)) return true;
  record.entries.push({ id, order, wrapper });
  record.entries.sort((left, right) => left.order - right.order);
  return true;
}
