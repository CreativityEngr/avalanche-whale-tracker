class ProviderHttpError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "ProviderHttpError";
    Object.assign(this, details);
  }
}

function createHttpTransport(options = {}) {
  const timeoutMs = options.timeoutMs || 6500;
  const maxRetries = options.maxRetries ?? 2;
  const fetchImpl = options.fetchImpl || fetch;
  return async function request(url, requestOptions = {}) {
    let lastError;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        const response = await fetchImpl(url, {
          ...requestOptions,
          signal: requestOptions.signal || AbortSignal.timeout(timeoutMs),
        });
        if (response.status === 429) {
          throw new ProviderHttpError("Provider rate limited", { status: 429, rateLimited: true });
        }
        if (!response.ok) {
          throw new ProviderHttpError(`Provider HTTP ${response.status}`, { status: response.status });
        }
        return await response.json();
      } catch (error) {
        lastError = error;
        if (error.rateLimited || attempt === maxRetries) break;
        const jitter = Math.floor(Math.random() * 100);
        await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1) + jitter));
      }
    }
    throw lastError;
  };
}

module.exports = { createHttpTransport, ProviderHttpError };
