function toNumber(value) {
  return Number(value) || 0;
}

function getHealthConfig() {
  try {
    return globalThis.game?.settings?.get?.("pf1", "healthConfig") ?? null;
  } catch (_error) {
    return null;
  }
}

export function actorUsesWoundsAndVigor(actor) {
  const healthConfig = getHealthConfig();
  try {
    return healthConfig?.getActorConfig?.(actor)?.rules?.useWoundsAndVigor === true;
  } catch (_error) {
    return false;
  }
}

export function captureHealthState(actor, { useWoundsAndVigor = actorUsesWoundsAndVigor(actor) } = {}) {
  const attributes = actor?.system?.attributes ?? {};
  const hp = attributes.hp ?? {};
  const vigor = attributes.vigor ?? {};
  const wounds = attributes.wounds ?? {};

  return {
    useWoundsAndVigor,
    hpValue: toNumber(hp.value),
    hpTemp: toNumber(hp.temp),
    hpNonlethal: toNumber(hp.nonlethal),
    vigorValue: toNumber(vigor.value),
    vigorTemp: toNumber(vigor.temp),
    woundsValue: toNumber(wounds.value),
  };
}

export function getDamageTaken(previousState, currentState) {
  if (!previousState || !currentState) return 0;

  if (currentState.useWoundsAndVigor) {
    return (
      Math.max(0, previousState.vigorTemp - currentState.vigorTemp) +
      Math.max(0, previousState.vigorValue - currentState.vigorValue) +
      Math.max(0, previousState.woundsValue - currentState.woundsValue)
    );
  }

  return (
    Math.max(0, previousState.hpTemp - currentState.hpTemp) +
    Math.max(0, previousState.hpValue - currentState.hpValue) +
    Math.max(0, currentState.hpNonlethal - previousState.hpNonlethal)
  );
}
