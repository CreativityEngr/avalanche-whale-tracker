import { useEffect, useRef, useState } from "react";

const REFRESH_MS = 45000;
const ACTIVITY_REFRESH_MS = 30000;
const CLIENT_CACHE_MS = 2 * 60 * 1000;
const ACTIVITY_CACHE_MS = 45 * 1000;
const FEED_STREAM_LIMIT = 12;
const TIMEFRAMES = ["24h", "7d", "30d"];
const payloadCache = new Map();
const inFlightRequests = new Map();
let latestMarketPrice = null;
let activityPayloadCache = null;
let activityInFlightRequest = null;

export function useWhaleIntelligence(timeframe = "24h") {
  const requestSequence = useRef(0);
  const abortController = useRef(null);
  const [state, setState] = useState({
    data: null,
    loading: true,
    refreshing: false,
    error: null,
  });

  useEffect(() => {
    let active = true;
    const sequence = requestSequence.current + 1;
    requestSequence.current = sequence;
    abortController.current?.abort();
    const controller = new AbortController();
    abortController.current = controller;

    async function load({ showLoading = false, forceNetwork = false } = {}) {
      const cached = getClientCachedPayload(timeframe, { allowStale: true });
      const freshCached = getClientCachedPayload(timeframe);
      if (cached) {
        setState((current) => ({
          data: current.data ? reconcilePayload(current.data, cached, timeframe) : cached,
          loading: false,
          refreshing: false,
          error: null,
        }));
      }

      if (showLoading && !cached) {
        setState((current) => ({
          data: current.data,
          loading: true,
          refreshing: false,
          error: null,
        }));
      } else {
        setState((current) => ({
          ...current,
          loading: false,
          refreshing: Boolean(current.data && !cached),
          error: null,
        }));
      }

      if (freshCached && !forceNetwork) {
        prefetchOtherTimeframes(timeframe);
        return;
      }

      try {
        const payload = await fetchPayload(timeframe, {
          signal: controller.signal,
          forceNetwork: forceNetwork || !freshCached,
        });

        if (active && requestSequence.current === sequence) {
          setState((current) => ({
            data: current.data ? reconcilePayload(current.data, payload, timeframe) : payload,
            loading: false,
            refreshing: false,
            error: null,
          }));
          prefetchOtherTimeframes(timeframe);
        }
      } catch (error) {
        if (active && error.name !== "AbortError" && requestSequence.current === sequence) {
          setState((current) => ({
            data: current.data,
            loading: false,
            refreshing: false,
            error: error.message,
          }));
        }
      }
    }

    load({ showLoading: !state.data });
    const interval = window.setInterval(() => load({ forceNetwork: true }), REFRESH_MS);

    return () => {
      active = false;
      controller.abort();
      window.clearInterval(interval);
    };
  }, [timeframe]);

  return state;
}

export function useHighValueActivity() {
  const requestSequence = useRef(0);
  const abortController = useRef(null);
  const [state, setState] = useState({
    data: activityPayloadCache?.payload || null,
    loading: !activityPayloadCache?.payload,
    refreshing: false,
    error: null,
  });

  useEffect(() => {
    let active = true;
    const sequence = requestSequence.current + 1;
    requestSequence.current = sequence;
    abortController.current?.abort();
    const controller = new AbortController();
    abortController.current = controller;

    async function load({ forceNetwork = false } = {}) {
      const cached = getCachedActivityPayload();
      if (cached) {
        setState((current) => ({
          data: current.data
            ? reconcileActivityPayload(current.data, cached)
            : cached,
          loading: false,
          refreshing: false,
          error: null,
        }));
      } else {
        setState((current) => ({
          ...current,
          loading: !current.data,
          refreshing: Boolean(current.data),
          error: null,
        }));
      }

      try {
        const payload = await fetchActivityPayload({
          forceNetwork,
          signal: controller.signal,
        });

        if (active && requestSequence.current === sequence) {
          setState((current) => ({
            data: current.data
              ? reconcileActivityPayload(current.data, payload)
              : payload,
            loading: false,
            refreshing: false,
            error: null,
          }));
        }
      } catch (error) {
        if (active && error.name !== "AbortError" && requestSequence.current === sequence) {
          setState((current) => ({
            data: current.data,
            loading: false,
            refreshing: false,
            error: error.message,
          }));
        }
      }
    }

    load({ forceNetwork: !getCachedActivityPayload() });
    const interval = window.setInterval(
      () => load({ forceNetwork: true }),
      ACTIVITY_REFRESH_MS,
    );

    return () => {
      active = false;
      controller.abort();
      window.clearInterval(interval);
    };
  }, []);

  return state;
}

function getClientCachedPayload(timeframe, options = {}) {
  const cached = payloadCache.get(timeframe);
  if (!cached || (!options.allowStale && Date.now() > cached.expiresAt)) {
    return null;
  }

  return cached.payload;
}

async function fetchPayload(timeframe, options = {}) {
  const cached = getClientCachedPayload(timeframe);
  if (cached && !options.forceNetwork) {
    return cached;
  }

  if (inFlightRequests.has(timeframe)) {
    return inFlightRequests.get(timeframe);
  }

  const request = fetch(`/api/whales?timeframe=${encodeURIComponent(timeframe)}`, {
    signal: options.signal,
  })
    .then(async (response) => {
      const payload = await response.json();
      if (!response.ok || !payload.success) {
        throw new Error(payload.detail || payload.error || "Unable to load whales");
      }

      return setClientCachedPayload(timeframe, payload);
    })
    .finally(() => {
      inFlightRequests.delete(timeframe);
    });

  inFlightRequests.set(timeframe, request);
  return request;
}

function setClientCachedPayload(timeframe, payload) {
  const previousPayload = payloadCache.get(timeframe)?.payload;
  let normalizedPayload = stampPayloadMovementSummary(payload);
  normalizedPayload = {
    ...normalizedPayload,
    price: chooseMarketPrice(
      latestMarketPrice || previousPayload?.price,
      normalizedPayload.price,
    ),
  };
  latestMarketPrice = normalizedPayload.price || latestMarketPrice;
  if (
    previousPayload?.movementSummary &&
    !hasUsableMovementSummary(normalizedPayload?.movementSummary)
  ) {
    normalizedPayload = {
      ...normalizedPayload,
      movementSummary: previousPayload.movementSummary,
    };
  }
  normalizedPayload = enforceMovementSummaryHierarchy(timeframe, normalizedPayload);
  payloadCache.set(timeframe, {
    payload: normalizedPayload,
    expiresAt: Date.now() + CLIENT_CACHE_MS,
  });
  if (hasUsableMovementSummary(normalizedPayload?.movementSummary)) {
    propagateMovementSummaryFloor(timeframe, normalizedPayload.movementSummary);
  }
  return normalizedPayload;
}

function stampPayloadMovementSummary(payload) {
  if (!payload?.movementSummary) {
    return payload;
  }

  return {
    ...payload,
    movementSummary: {
      ...payload.movementSummary,
      aggregation: {
        ...(payload.movementSummary.aggregation || {}),
        committedAt: new Date().toISOString(),
      },
    },
  };
}

function enforceMovementSummaryHierarchy(timeframe, payload) {
  if (!payload?.movementSummary) {
    return payload;
  }

  const floorSummary = getMovementSummaryFloor(timeframe);
  if (!floorSummary) {
    return payload;
  }

  const movementSummary = mergeMovementSummaryFloor(
    payload.movementSummary,
    floorSummary,
    timeframe,
  );

  return movementSummary === payload.movementSummary
    ? payload
    : { ...payload, movementSummary };
}

function getMovementSummaryFloor(timeframe) {
  return getShorterTimeframes(timeframe)
    .map((shorterTimeframe) => payloadCache.get(shorterTimeframe)?.payload?.movementSummary)
    .filter(hasUsableMovementSummary)
    .sort((a, b) => Number(b.usdValue || 0) - Number(a.usdValue || 0))[0];
}

function propagateMovementSummaryFloor(timeframe, floorSummary) {
  if (!hasUsableMovementSummary(floorSummary)) {
    return;
  }

  for (const longerTimeframe of getLongerTimeframes(timeframe)) {
    const cached = payloadCache.get(longerTimeframe);
    if (!cached?.payload?.movementSummary) {
      continue;
    }

    const movementSummary = mergeMovementSummaryFloor(
      cached.payload.movementSummary,
      floorSummary,
      longerTimeframe,
    );
    if (movementSummary === cached.payload.movementSummary) {
      continue;
    }

    const payload = {
      ...cached.payload,
      movementSummary,
    };
    payloadCache.set(longerTimeframe, {
      ...cached,
      payload,
    });
    propagateMovementSummaryFloor(longerTimeframe, movementSummary);
  }
}

function getCachedActivityPayload(options = {}) {
  if (
    !activityPayloadCache ||
    (!options.allowStale && Date.now() > activityPayloadCache.expiresAt)
  ) {
    return null;
  }

  return activityPayloadCache.payload;
}

async function fetchActivityPayload(options = {}) {
  const cached = getCachedActivityPayload();
  if (cached && !options.forceNetwork) {
    return cached;
  }

  if (activityInFlightRequest) {
    return activityInFlightRequest;
  }

  const request = fetch("/api/whales/activity", {
    signal: options.signal,
  })
    .then(async (response) => {
      const payload = await response.json();
      if (!response.ok || !payload.success) {
        throw new Error(payload.detail || payload.error || "Unable to load activity");
      }

      activityPayloadCache = {
        payload,
        expiresAt: Date.now() + ACTIVITY_CACHE_MS,
      };
      return payload;
    })
    .finally(() => {
      activityInFlightRequest = null;
    });

  activityInFlightRequest = request;
  return request;
}

function reconcileActivityPayload(previous, next) {
  return {
    ...previous,
    ...next,
    highValueActivity: chooseActivityStream(
      previous.highValueActivity,
      next.highValueActivity,
    ),
  };
}

function prefetchOtherTimeframes(currentTimeframe) {
  for (const timeframe of TIMEFRAMES) {
    if (timeframe !== currentTimeframe && !getClientCachedPayload(timeframe)) {
      fetchPayload(timeframe).catch(() => {});
    }
  }
}

function reconcilePayload(previous, next, activeTimeframe) {
  const sameTimeframe = previous.timeframe === next.timeframe;
  const selectedPayload = next.timeframe === activeTimeframe;
  const timeframeChanged = !sameTimeframe && selectedPayload;
  const price = chooseMarketPrice(previous.price, next.price);
  latestMarketPrice = price || latestMarketPrice;

  if (timeframeChanged) {
    return {
      ...previous,
      ...next,
      price,
      whales: mergeWhaleFeed([], next.whales, activeTimeframe),
      highValueActivity: chooseActivityStream(
        previous.highValueActivity,
        next.highValueActivity,
      ),
      topAvaxHolders: reconcileRows(previous.topAvaxHolders, next.topAvaxHolders),
      nativeAvaxWhales: reconcileRows(previous.nativeAvaxWhales, next.nativeAvaxWhales),
      movementSummary: next.movementSummary || null,
      accumulationSummary: next.accumulationSummary,
    };
  }

  return {
    ...previous,
    ...next,
    price,
    whales: chooseWhaleFeed(previous.whales, next.whales, activeTimeframe),
    highValueActivity: chooseActivityStream(previous.highValueActivity, next.highValueActivity),
    topAvaxHolders: reconcileRows(previous.topAvaxHolders, next.topAvaxHolders),
    nativeAvaxWhales: reconcileRows(previous.nativeAvaxWhales, next.nativeAvaxWhales),
    movementSummary:
      sameTimeframe || selectedPayload
        ? chooseFreshTimeframeSummary(previous.movementSummary, next.movementSummary, sameTimeframe)
        : next.movementSummary || previous.movementSummary,
    accumulationSummary:
      sameTimeframe || selectedPayload
        ? chooseFreshTimeframeSummary(previous.accumulationSummary, next.accumulationSummary, sameTimeframe)
        : next.accumulationSummary || previous.accumulationSummary,
  };
}

function chooseFreshTimeframeSummary(previousSummary, nextSummary, sameTimeframe) {
  if (!sameTimeframe) {
    return hasUsableMovementSummary(nextSummary) ? nextSummary : nextSummary || null;
  }

  return chooseSummary(previousSummary, nextSummary);
}

function chooseMarketPrice(previousPrice, nextPrice) {
  const previousValid = isUsableMarketPrice(previousPrice);
  const nextValid = isUsableMarketPrice(nextPrice);

  if (!previousValid) {
    return nextValid ? nextPrice : previousPrice || nextPrice;
  }

  if (!nextValid) {
    return previousPrice;
  }

  const previousUpdatedAt = Date.parse(previousPrice.updatedAt || "");
  const nextUpdatedAt = Date.parse(nextPrice.updatedAt || "");
  if (
    Number.isFinite(previousUpdatedAt) &&
    Number.isFinite(nextUpdatedAt) &&
    nextUpdatedAt < previousUpdatedAt
  ) {
    return previousPrice;
  }

  return nextPrice;
}

function isUsableMarketPrice(price) {
  return Boolean(
    price &&
      Number.isFinite(price.price) &&
      price.price > 0,
  );
}

function chooseWhaleFeed(previousWhales = [], nextWhales = [], timeframe = "24h") {
  return mergeWhaleFeed(previousWhales, nextWhales, timeframe);
}

function mergeWhaleFeed(previousWhales = [], nextWhales = [], timeframe = "24h") {
  const merged = new Map();

  previousWhales
    .filter((event) => isFeedEventUsable(event) && isEventInFeedTimeframe(event, timeframe))
    .forEach((event) => {
      merged.set(getFeedEventKey(event), event);
    });

  nextWhales
    .filter((event) => isFeedEventUsable(event) && isEventInFeedTimeframe(event, timeframe))
    .forEach((event) => {
      const eventKey = getFeedEventKey(event);
      merged.set(eventKey, {
        ...(merged.get(eventKey) || {}),
        ...event,
      });
    });

  return [...merged.values()].sort(compareFeedEvents).slice(0, FEED_STREAM_LIMIT);
}

function isEventInFeedTimeframe(event, timeframe = "24h", nowMs = Date.now()) {
  const ageMs = nowMs - getEventTimestamp(event);
  const dayMs = 24 * 60 * 60 * 1000;

  if (!Number.isFinite(ageMs) || ageMs < 0) {
    return false;
  }

  if (timeframe === "7d") {
    return ageMs >= dayMs && ageMs < 7 * dayMs;
  }

  if (timeframe === "30d") {
    return ageMs >= 5 * dayMs && ageMs < 30 * dayMs;
  }

  return ageMs < dayMs;
}

function isFeedEventUsable(event) {
  return Boolean(event?.hash || (event?.from && event?.to && event?.timestamp));
}

function getFeedEventKey(event) {
  return String(
    event.hash ||
      `${event.from || ""}-${event.to || ""}-${event.asset || ""}-${event.amount || ""}-${event.timestamp || ""}`,
  ).toLowerCase();
}

function compareFeedEvents(a, b) {
  return (
    getFeedWindowRank(a) - getFeedWindowRank(b) ||
    getFeedDisplayRank(a) - getFeedDisplayRank(b) ||
    getFeedAssetPriority(b) - getFeedAssetPriority(a) ||
    getEventTimestamp(b) - getEventTimestamp(a) ||
    (b.feedSignalScore || 0) - (a.feedSignalScore || 0) ||
    (b.score || 0) - (a.score || 0) ||
    (b.usdValue || 0) - (a.usdValue || 0)
  );
}

function getFeedWindowRank(event = {}) {
  return Number.isFinite(event.feedWindowRank)
    ? event.feedWindowRank
    : Number.MAX_SAFE_INTEGER;
}

function getFeedDisplayRank(event = {}) {
  return Number.isFinite(event.feedDisplayRank)
    ? event.feedDisplayRank
    : Number.MAX_SAFE_INTEGER;
}

function getFeedAssetPriority(event = {}) {
  if (["AVAX", "WAVAX"].includes(event.asset)) {
    return 4;
  }

  if (["BTC.b", "WETH.e"].includes(event.asset)) {
    return 3;
  }

  if (["USDC", "USDT", "DAI", "USDC.e", "DAI.e"].includes(event.asset)) {
    return 2;
  }

  return 1;
}

function getEventTimestamp(event) {
  const timestamp = new Date(event?.timestamp).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function mergeMovementSummaryFloor(summary, floorSummary, timeframe) {
  if (!hasUsableMovementSummary(floorSummary)) {
    return summary;
  }

  if (!hasUsableMovementSummary(summary)) {
    return {
      ...floorSummary,
      timeframe,
    };
  }

  const summaryUsd = Number(summary.usdValue || 0);
  const floorUsd = Number(floorSummary.usdValue || 0);
  if (summaryUsd >= floorUsd) {
    return summary;
  }

  if (isLegitimateMovementWindowRoll(floorSummary, summary)) {
    return {
      ...summary,
      aggregation: {
        ...(summary.aggregation || {}),
        acceptedWindowRoll: true,
        acceptedWindowRollAt: new Date().toISOString(),
        previousFloorUsdValue: floorUsd,
      },
    };
  }

  const assets = mergeMovementAssets(summary.assets, floorSummary.assets);
  const assetTotal = Object.values(assets).reduce(
    (sum, value) => sum + Number(value || 0),
    0,
  );

  return {
    ...summary,
    timeframe,
    usdValue: Math.max(summaryUsd, floorUsd, assetTotal),
    avaxEquivalent: Math.max(
      Number(summary.avaxEquivalent || 0),
      Number(floorSummary.avaxEquivalent || 0),
    ),
    count: Math.max(Number(summary.count || 0), Number(floorSummary.count || 0)),
    assets,
    lastSeenAt: getLatestIsoTimestamp(summary.lastSeenAt, floorSummary.lastSeenAt),
    aggregation: {
      ...(summary.aggregation || {}),
      floorMerged: true,
      floorSourceTimeframe: floorSummary.timeframe || null,
      floorMergedAt: new Date().toISOString(),
      floorGenerationId: floorSummary.aggregation?.generationId || null,
      assetCount: countActiveAssets({ assets }),
    },
  };
}

function mergeMovementAssets(summaryAssets = {}, floorAssets = {}) {
  const assets = { ...(summaryAssets || {}) };
  for (const [asset, value] of Object.entries(floorAssets || {})) {
    assets[asset] = Math.max(Number(assets[asset] || 0), Number(value || 0));
  }
  return assets;
}

function getLatestIsoTimestamp(first, second) {
  const firstMs = new Date(first || 0).getTime();
  const secondMs = new Date(second || 0).getTime();
  const latest = Math.max(
    Number.isFinite(firstMs) ? firstMs : 0,
    Number.isFinite(secondMs) ? secondMs : 0,
  );
  return latest ? new Date(latest).toISOString() : first || second || null;
}

function hasUsableMovementSummary(summary) {
  return Boolean(summary && Number(summary.usdValue || 0) > 0);
}

function getShorterTimeframes(timeframe) {
  if (timeframe === "7d") {
    return ["24h"];
  }
  if (timeframe === "30d") {
    return ["24h", "7d"];
  }
  return [];
}

function getLongerTimeframes(timeframe) {
  if (timeframe === "24h") {
    return ["7d", "30d"];
  }
  if (timeframe === "7d") {
    return ["30d"];
  }
  return [];
}

function chooseActivityStream(previousActivity = [], nextActivity = []) {
  if (!nextActivity.length) {
    return previousActivity;
  }

  if (!previousActivity.length) {
    return nextActivity;
  }

  const newestPrevious = getNewestTimestamp(previousActivity);
  const newestNext = getNewestTimestamp(nextActivity);

  if (newestNext < newestPrevious) {
    return previousActivity;
  }

  if (nextActivity.length < previousActivity.length * 0.35) {
    return previousActivity;
  }

  return mergeActivityStream(previousActivity, nextActivity);
}

function mergeActivityStream(previousActivity = [], nextActivity = []) {
  const merged = new Map();
  for (const event of previousActivity.filter(isFeedEventUsable)) {
    merged.set(getFeedEventKey(event), event);
  }
  for (const event of nextActivity.filter(isFeedEventUsable)) {
    const eventKey = getFeedEventKey(event);
    merged.set(eventKey, {
      ...(merged.get(eventKey) || {}),
      ...event,
    });
  }

  return [...merged.values()].sort(compareActivityEvents).slice(0, 18);
}

function compareActivityEvents(a, b) {
  return (
    getEventTimestamp(b) - getEventTimestamp(a) ||
    (b.usdValue || 0) - (a.usdValue || 0)
  );
}

function getNewestTimestamp(rows = []) {
  const timestamps = rows
    .map((row) => new Date(row.timestamp).getTime())
    .filter(Number.isFinite);

  return timestamps.length ? Math.max(...timestamps) : 0;
}

function reconcileRows(previousRows = [], nextRows = []) {
  if (!nextRows.length) {
    return previousRows;
  }

  const previousByWallet = new Map(
    previousRows
      .filter((row) => row?.wallet)
      .map((row) => [row.wallet.toLowerCase(), row]),
  );

  return nextRows.map((row) => {
    const previous = previousByWallet.get(row.wallet?.toLowerCase());
    if (!previous) {
      return row;
    }

    return {
      ...previous,
      ...row,
      flow24h: chooseFlow(previous.flow24h, row.flow24h),
      flow7d: chooseFlow(previous.flow7d, row.flow7d),
      flow30d: chooseFlow(previous.flow30d, row.flow30d),
      flow1y: chooseFlow(previous.flow1y, row.flow1y),
      direction: chooseDirection(previous, row),
      lastActiveAt: row.lastActiveAt || previous.lastActiveAt,
    };
  });
}

function chooseFlow(previousFlow, nextFlow) {
  if (hasFlow(nextFlow)) {
    return nextFlow;
  }

  return hasFlow(previousFlow) ? previousFlow : nextFlow || previousFlow;
}

function chooseDirection(previous, next) {
  if (
    hasFlow(next.flow24h) ||
    hasFlow(next.flow7d) ||
    hasFlow(next.flow30d) ||
    hasFlow(next.flow1y)
  ) {
    return next.direction;
  }

  return previous.direction || next.direction;
}

function chooseSummary(previousSummary, nextSummary) {
  if (!nextSummary) {
    return previousSummary || nextSummary;
  }

  if (hasDifferentSummaryTimeframe(previousSummary, nextSummary)) {
    return nextSummary;
  }

  if (shouldRejectPartialMovementSummary(previousSummary, nextSummary)) {
    return {
      ...previousSummary,
      aggregation: {
        ...(previousSummary?.aggregation || {}),
        rejectedPartialOverwrite: true,
        rejectedAt: new Date().toISOString(),
        rejectedGenerationId: nextSummary?.aggregation?.generationId || null,
        rejectionReason: getMovementSummaryRejectionReason(
          previousSummary,
          nextSummary,
        ),
      },
    };
  }

  if (shouldRejectMovementSummaryRegression(previousSummary, nextSummary)) {
    return {
      ...previousSummary,
      aggregation: {
        ...(previousSummary?.aggregation || {}),
        rejectedRegressionOverwrite: true,
        rejectedAt: new Date().toISOString(),
        rejectedGenerationId: nextSummary?.aggregation?.generationId || null,
        rejectionReason: "same-timeframe-lower-aggregate",
      },
    };
  }

  const nextUsd = Number(nextSummary?.usdValue || 0);
  const previousUsd = Number(previousSummary?.usdValue || 0);
  const nextAssetCount = countActiveAssets(nextSummary);
  const previousAssetCount = countActiveAssets(previousSummary);

  if (
    previousUsd > 0 &&
    nextUsd > 0 &&
    nextUsd < previousUsd * 0.35 &&
    nextAssetCount < previousAssetCount
  ) {
    return previousSummary;
  }

  if (nextUsd > 0 || Number(nextSummary?.amount) > 0) {
    return nextSummary;
  }

  return previousSummary || nextSummary;
}

function shouldRejectMovementSummaryRegression(previousSummary, nextSummary) {
  if (!hasUsableMovementSummary(previousSummary) || !hasUsableMovementSummary(nextSummary)) {
    return false;
  }

  if (hasDifferentSummaryTimeframe(previousSummary, nextSummary)) {
    return false;
  }

  const previousUsd = Number(previousSummary.usdValue || 0);
  const nextUsd = Number(nextSummary.usdValue || 0);
  if (!previousUsd || !nextUsd || nextUsd >= previousUsd * 0.995) {
    return false;
  }

  if (isLegitimateMovementWindowRoll(previousSummary, nextSummary)) {
    return false;
  }

  return true;
}

function hasDifferentSummaryTimeframe(previousSummary, nextSummary) {
  return Boolean(
    previousSummary?.timeframe &&
      nextSummary?.timeframe &&
      previousSummary.timeframe !== nextSummary.timeframe,
  );
}

function shouldRejectPartialMovementSummary(previousSummary, nextSummary) {
  if (!hasUsableMovementSummary(previousSummary) || !hasUsableMovementSummary(nextSummary)) {
    return false;
  }

  if (hasDifferentSummaryTimeframe(previousSummary, nextSummary)) {
    return false;
  }

  const previousUsd = Number(previousSummary.usdValue || 0);
  const nextUsd = Number(nextSummary.usdValue || 0);
  const previousAssetCount = countActiveAssets(previousSummary);
  const nextAssetCount = countActiveAssets(nextSummary);
  const previousCompleteness = Number(previousSummary.aggregation?.completeness || 0);
  const nextCompleteness = Number(nextSummary.aggregation?.completeness || 0);
  const lostMajorAssets = getLostMajorSummaryAssets(previousSummary, nextSummary);

  if (isLegitimateMovementWindowRoll(previousSummary, nextSummary)) {
    return false;
  }

  if (nextCompleteness > 0 && previousCompleteness > 0 && nextCompleteness < previousCompleteness * 0.65) {
    return true;
  }

  if (previousAssetCount >= 2 && nextAssetCount < previousAssetCount && lostMajorAssets.length) {
    return nextUsd < previousUsd * 1.15;
  }

  if (previousUsd > 0 && nextUsd > 0 && nextUsd < previousUsd * 0.7 && nextAssetCount <= previousAssetCount) {
    return true;
  }

  return false;
}

function isLegitimateMovementWindowRoll(previousSummary, nextSummary) {
  if (!hasUsableMovementSummary(previousSummary) || !hasUsableMovementSummary(nextSummary)) {
    return false;
  }

  if (hasDifferentSummaryTimeframe(previousSummary, nextSummary)) {
    return false;
  }

  const previousUsd = Number(previousSummary.usdValue || 0);
  const nextUsd = Number(nextSummary.usdValue || 0);
  if (!previousUsd || !nextUsd || nextUsd >= previousUsd * 0.995) {
    return false;
  }

  if (!hasMovementWindowMetadata(previousSummary) || !hasMovementWindowMetadata(nextSummary)) {
    return false;
  }

  const previousCutoffMs = getSummaryIsoMs(previousSummary.aggregation?.cutoffAt);
  const nextCutoffMs = getSummaryIsoMs(nextSummary.aggregation?.cutoffAt);
  if (!previousCutoffMs || !nextCutoffMs || nextCutoffMs <= previousCutoffMs) {
    return false;
  }

  const previousCompleteness = Number(previousSummary.aggregation?.completeness || 0);
  const nextCompleteness = Number(nextSummary.aggregation?.completeness || 0);
  const completenessFloor =
    previousCompleteness > 0 ? Math.max(0.45, previousCompleteness * 0.72) : 0.45;
  if (nextCompleteness > 0 && nextCompleteness < completenessFloor) {
    return false;
  }

  const previousScoredCount = Number(previousSummary.aggregation?.scoredCount || previousSummary.count || 0);
  const nextScoredCount = Number(nextSummary.aggregation?.scoredCount || nextSummary.count || 0);
  if (previousScoredCount > 4 && nextScoredCount < previousScoredCount * 0.45) {
    return false;
  }

  const lostMajorAssets = getLostMajorSummaryAssets(previousSummary, nextSummary);
  if (lostMajorAssets.length && !hasMovementAgingEvidence(previousSummary, nextSummary)) {
    return false;
  }

  const dropRatio = nextUsd / previousUsd;
  if (dropRatio < 0.45 && !hasMovementAgingEvidence(previousSummary, nextSummary)) {
    return false;
  }

  return true;
}

function hasMovementWindowMetadata(summary) {
  return Boolean(
    summary?.aggregation?.cutoffAt &&
      summary?.aggregation?.builtAt &&
      summary?.aggregation?.source,
  );
}

function hasMovementAgingEvidence(previousSummary, nextSummary) {
  const previousOldestMs = getSummaryIsoMs(previousSummary?.aggregation?.oldestIncludedAt);
  const nextCutoffMs = getSummaryIsoMs(nextSummary?.aggregation?.cutoffAt);
  if (!previousOldestMs || !nextCutoffMs) {
    return false;
  }

  return previousOldestMs <= nextCutoffMs + 5 * 60 * 1000;
}

function getSummaryIsoMs(value) {
  const timestamp = new Date(value || 0).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function getMovementSummaryRejectionReason(previousSummary, nextSummary) {
  const previousAssetCount = countActiveAssets(previousSummary);
  const nextAssetCount = countActiveAssets(nextSummary);
  const lostMajorAssets = getLostMajorSummaryAssets(previousSummary, nextSummary);

  if (lostMajorAssets.length) {
    return `lost-major-assets:${lostMajorAssets.join(",")}`;
  }

  if (nextAssetCount < previousAssetCount) {
    return "asset-coverage-drop";
  }

  return "coverage-or-value-drop";
}

function getLostMajorSummaryAssets(previousSummary, nextSummary) {
  const previousAssets = previousSummary?.assets || {};
  const nextAssets = nextSummary?.assets || {};
  const previousUsd = Number(previousSummary?.usdValue || 0);

  if (!previousUsd) {
    return [];
  }

  return Object.entries(previousAssets)
    .filter(([, value]) => Number(value || 0) / previousUsd >= 0.08)
    .filter(([asset]) => Number(nextAssets?.[asset] || 0) <= 0)
    .map(([asset]) => asset);
}

function countActiveAssets(summary) {
  return Object.values(summary?.assets || {}).filter((value) => Number(value) > 0).length;
}

function hasFlow(flow) {
  return Number.isFinite(flow?.usdValue) && Math.abs(flow.usdValue) > 0;
}
