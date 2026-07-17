const INTELLIGENCE_LEVELS = Object.freeze({
  VERIFIED: "verified",
  TRUSTED: "trusted",
  OBSERVED: "observed",
});

const SOURCE_AUTHORITY = Object.freeze({
  local_verified_registry: 1,
  provider_verified_label: 0.9,
  persisted_discovery: 0.75,
  behavioral_inference: 0.6,
  observed_only: 0.35,
});

function clampScore(value) {
  const score = Number(value);
  if (!Number.isFinite(score)) {
    throw new TypeError("Confidence score must be a finite number");
  }
  return Math.min(1, Math.max(0, score));
}

function createConfidenceMetadata({
  score,
  verificationStatus = "unverified",
  sourceAuthority = "observed_only",
  reasoning = [],
  intelligenceLevel = INTELLIGENCE_LEVELS.OBSERVED,
} = {}) {
  if (!Object.values(INTELLIGENCE_LEVELS).includes(intelligenceLevel)) {
    throw new TypeError(`Unsupported intelligence level: ${intelligenceLevel}`);
  }
  if (!(sourceAuthority in SOURCE_AUTHORITY)) {
    throw new TypeError(`Unsupported source authority: ${sourceAuthority}`);
  }

  return Object.freeze({
    score: clampScore(score ?? SOURCE_AUTHORITY[sourceAuthority]),
    verificationStatus,
    sourceAuthority,
    sourceAuthorityWeight: SOURCE_AUTHORITY[sourceAuthority],
    reasoning: Object.freeze([...new Set(reasoning.filter(Boolean))]),
    intelligenceLevel,
  });
}

module.exports = {
  INTELLIGENCE_LEVELS,
  SOURCE_AUTHORITY,
  createConfidenceMetadata,
};
