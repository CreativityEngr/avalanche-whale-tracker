const LIFECYCLE_STAGES = Object.freeze([
  "discovery",
  "normalization",
  "identityResolution",
  "balanceContext",
  "classification",
  "validation",
  "ledgerPersistence",
  "snapshotGeneration",
  "api",
  "frontend",
]);

function createLifecycleState(discoveredObject) {
  if (!discoveredObject) {
    throw new TypeError("Discovery output is required");
  }
  return Object.freeze({
    stage: "discovery",
    history: Object.freeze(["discovery"]),
    value: discoveredObject,
    validation: null,
  });
}

function advanceLifecycle(state, nextStage, value, metadata = {}) {
  const currentIndex = LIFECYCLE_STAGES.indexOf(state?.stage);
  const nextIndex = LIFECYCLE_STAGES.indexOf(nextStage);
  if (currentIndex < 0 || nextIndex !== currentIndex + 1) {
    throw new Error(`Invalid intelligence lifecycle transition: ${state?.stage || "none"} -> ${nextStage}`);
  }
  if (value == null) {
    throw new TypeError(`${nextStage} output is required`);
  }

  const validation = nextStage === "validation"
    ? Object.freeze({ accepted: metadata.accepted === true, reasons: Object.freeze(metadata.reasons || []) })
    : state.validation;

  return Object.freeze({
    stage: nextStage,
    history: Object.freeze([...state.history, nextStage]),
    value,
    validation,
  });
}

function assertSnapshotEligible(state) {
  const persistenceIndex = state?.history?.indexOf("ledgerPersistence") ?? -1;
  if (persistenceIndex < 0 || state.validation?.accepted !== true) {
    throw new Error("Snapshots may only be generated from validated, persisted intelligence");
  }
  return true;
}

module.exports = {
  LIFECYCLE_STAGES,
  advanceLifecycle,
  assertSnapshotEligible,
  createLifecycleState,
};
