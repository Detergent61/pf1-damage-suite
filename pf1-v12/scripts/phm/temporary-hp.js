import {
  buildIncomingTemporaryHpAdjustment,
  buildItemSpecificAdjustment,
  buildOutgoingTemporaryHpAdjustment,
} from "./modifiers.js";

const SOURCE_LINK_MODULE_ID = "pf1-source-link";
const SOURCE_LINK_FLAG = "sourceActor";

function nonNegativeInteger(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.floor(number)) : 0;
}

function fromUuidSyncSafe(uuid) {
  if (typeof uuid !== "string" || !uuid) return null;
  try {
    return globalThis.foundry?.utils?.fromUuidSync?.(uuid) ??
      globalThis.fromUuidSync?.(uuid) ??
      null;
  } catch (_error) {
    return null;
  }
}

function asActor(document) {
  if (document?.documentName === "Actor") return document;
  if (document?.actor?.documentName === "Actor") return document.actor;
  return null;
}


export function resolveLinkedTemporaryHpSourceActor(item) {
  if (
    !item ||
    globalThis.game?.modules?.get?.(SOURCE_LINK_MODULE_ID)?.active !== true
  ) {
    return null;
  }

  const link =
    item.getFlag?.(SOURCE_LINK_MODULE_ID, SOURCE_LINK_FLAG) ??
    item.flags?.[SOURCE_LINK_MODULE_ID]?.[SOURCE_LINK_FLAG];
  if (!link?.uuid && !link?.id) return null;

  const uuidActor = asActor(fromUuidSyncSafe(link.uuid));
  if (uuidActor) return uuidActor;

  const idActor = globalThis.game?.actors?.get?.(link.id);
  return idActor?.documentName === "Actor" ? idActor : null;
}

export function prepareTemporaryHpInput(
  recipientActor,
  value,
  { sourceItem = null, sourceActor = null } = {},
) {
  const originalValue = nonNegativeInteger(value);
  let adjustedValue = originalValue;
  let itemAdjustment = null;
  let outgoingAdjustment = null;

  if (sourceItem) {
    itemAdjustment = buildItemSpecificAdjustment(
      sourceItem,
      adjustedValue,
      { isHealing: false, isTemporaryHp: true },
    );
    adjustedValue = itemAdjustment.adjustedValue;
  }

  sourceActor ??= resolveLinkedTemporaryHpSourceActor(sourceItem) ??
    (sourceItem?.type === "buff" ? null : sourceItem?.actor);
  if (sourceActor) {
    outgoingAdjustment = buildOutgoingTemporaryHpAdjustment(
      sourceActor,
      adjustedValue,
    );
    adjustedValue = outgoingAdjustment.adjustedValue;
  }

  const incomingAdjustment = buildIncomingTemporaryHpAdjustment(
    recipientActor,
    adjustedValue,
  );
  adjustedValue = incomingAdjustment.adjustedValue;

  const result = {
    adjustedValue,
    changed: adjustedValue !== originalValue,
    incomingAdjustment,
    itemAdjustment,
    originalValue,
    outgoingAdjustment,
    recipientActor,
    sourceActor,
    sourceItem,
  };

  globalThis.Hooks?.callAll?.(
    "pf1PhmTemporaryHpAdjustment",
    recipientActor,
    result,
  );
  return result;
}
