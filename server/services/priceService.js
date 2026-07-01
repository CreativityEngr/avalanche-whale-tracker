const { dexscreenerBaseUrl, wavaxAddress } = require("../config/env");
const { createTtlCache } = require("../utils/cache");

const priceCache = createTtlCache(60000);
const PRICE_PROVIDER_TIMEOUT_MS = 3500;
let lastKnownPrice = null;

function pickAvaxPair(pairs) {
  return pairs.find((pair) => {
    const chainMatches = pair.chainId === "avalanche";
    const base = pair.baseToken?.symbol?.toUpperCase();
    const quote = pair.quoteToken?.symbol?.toUpperCase();
    return chainMatches && ["AVAX", "WAVAX"].includes(base) && quote === "USDC";
  });
}

async function getAvaxPriceUsd() {
  const cached = priceCache.get();
  if (cached) {
    return cached;
  }

  try {
    const tokenResponse = await fetch(
      `https://api.dexscreener.com/token-pairs/v1/avalanche/${wavaxAddress}`,
      { signal: AbortSignal.timeout(PRICE_PROVIDER_TIMEOUT_MS) },
    );

    if (!tokenResponse.ok) {
      throw new Error(`DexScreener token HTTP ${tokenResponse.status}`);
    }

    const tokenPairs = await tokenResponse.json();
    const pair = pickAvaxPair(Array.isArray(tokenPairs) ? tokenPairs : []);
    const price = Number(pair?.priceUsd);
    const change24h = Number(pair?.priceChange?.h24);

    if (!Number.isFinite(price) || price <= 0) {
      const searchResponse = await fetch(
        `${dexscreenerBaseUrl}/search?q=WAVAX%20USDC`,
        { signal: AbortSignal.timeout(PRICE_PROVIDER_TIMEOUT_MS) },
      );

      if (!searchResponse.ok) {
        throw new Error(`DexScreener search HTTP ${searchResponse.status}`);
      }

      const payload = await searchResponse.json();
      const searchPair = pickAvaxPair(Array.isArray(payload.pairs) ? payload.pairs : []);
      const searchPrice = Number(searchPair?.priceUsd);
      const searchChange24h = Number(searchPair?.priceChange?.h24);

      if (!Number.isFinite(searchPrice) || searchPrice <= 0) {
        throw new Error("DexScreener returned no AVAX price");
      }

      return setMarketPrice({
        price: searchPrice,
        change24h: Number.isFinite(searchChange24h) ? searchChange24h : null,
        source: "dexscreener",
        updatedAt: new Date().toISOString(),
      });
    }

    return setMarketPrice({
      price,
      change24h: Number.isFinite(change24h) ? change24h : null,
      source: "dexscreener",
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    if (lastKnownPrice) {
      return {
        ...lastKnownPrice,
        stale: true,
        warning: error.message,
      };
    }

    return priceCache.set({
      price: null,
      change24h: null,
      source: "unavailable",
      warning: error.message,
      updatedAt: new Date().toISOString(),
    });
  }
}

function setMarketPrice(price) {
  lastKnownPrice = price;
  return priceCache.set(price);
}

module.exports = { getAvaxPriceUsd };
