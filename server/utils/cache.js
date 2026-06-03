function createTtlCache(ttlMs) {
  let value = null;
  let expiresAt = 0;

  return {
    get() {
      if (!value || Date.now() > expiresAt) {
        return null;
      }

      return value;
    },
    set(nextValue) {
      value = nextValue;
      expiresAt = Date.now() + ttlMs;
      return value;
    },
  };
}

module.exports = { createTtlCache };
