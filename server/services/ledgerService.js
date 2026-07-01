const fs = require("fs");
const path = require("path");

let sqlite;

try {
  sqlite = require("node:sqlite");
} catch (_error) {
  sqlite = null;
}

const LEDGER_DIR = process.env.LEDGER_DB_DIR || path.join(__dirname, "..", "data");
const LEDGER_DB_PATH =
  process.env.LEDGER_DB_PATH || path.join(LEDGER_DIR, "avalanche-ledger.sqlite");
const TRACKED_LEDGER_ASSETS = ["AVAX", "USDT", "USDC", "USDC.e", "WAVAX"];
const SUPPORTED_LEDGER_ASSETS = new Set(TRACKED_LEDGER_ASSETS);
const STABLE_ASSETS = new Set(["USDT", "USDC", "USDC.e"]);
const AVAX_DECIMALS = 18;
const COVERAGE_WINDOWS = [
  { key: "24h", label: "24H", durationMs: 24 * 60 * 60 * 1000 },
  { key: "7d", label: "7D", durationMs: 7 * 24 * 60 * 60 * 1000 },
  { key: "30d", label: "30D", durationMs: 30 * 24 * 60 * 60 * 1000 },
];

let database;
let initialized = false;
let lastWriteStats = {
  attempted: 0,
  inserted: 0,
  deduped: 0,
  errors: 0,
  elapsedMs: 0,
  assets: {},
  updatedAt: null,
};

function isLedgerAvailable() {
  return Boolean(sqlite?.DatabaseSync);
}

function getDatabase() {
  if (!isLedgerAvailable()) {
    throw new Error("node:sqlite is not available in this Node runtime");
  }

  if (!database) {
    fs.mkdirSync(LEDGER_DIR, { recursive: true });
    database = new sqlite.DatabaseSync(LEDGER_DB_PATH);
    database.exec("PRAGMA journal_mode = WAL");
    database.exec("PRAGMA synchronous = NORMAL");
  }

  if (!initialized) {
    initializeLedger();
  }

  return database;
}

function initializeLedger() {
  if (!isLedgerAvailable()) {
    return {
      enabled: false,
      error: "node:sqlite is not available in this Node runtime",
    };
  }

  const db = database || getDatabaseWithoutInit();

  db.exec(`
    CREATE TABLE IF NOT EXISTS ledger_events (
      event_id TEXT PRIMARY KEY,
      tx_hash TEXT NOT NULL,
      log_index TEXT,
      block_number INTEGER,
      block_timestamp TEXT,
      block_timestamp_ms INTEGER,
      asset_symbol TEXT NOT NULL,
      asset_bucket TEXT NOT NULL,
      token_address TEXT,
      amount REAL NOT NULL DEFAULT 0,
      usd_value REAL NOT NULL DEFAULT 0,
      from_address TEXT,
      to_address TEXT,
      from_entity TEXT,
      to_entity TEXT,
      source_provider TEXT NOT NULL,
      source_flow TEXT,
      raw_json TEXT,
      discovered_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS sync_state (
      sync_key TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      asset_symbol TEXT,
      token_address TEXT,
      cursor TEXT,
      last_complete_block INTEGER,
      oldest_timestamp_ms INTEGER,
      newest_timestamp_ms INTEGER,
      completeness_status TEXT,
      metadata_json TEXT,
      last_error TEXT,
      updated_at TEXT NOT NULL
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS ledger_entities (
      address TEXT PRIMARY KEY,
      label TEXT,
      normalized_label TEXT,
      entity_type TEXT,
      verified INTEGER NOT NULL DEFAULT 0,
      is_exchange INTEGER NOT NULL DEFAULT 0,
      is_infrastructure INTEGER NOT NULL DEFAULT 0,
      is_smart_wallet INTEGER NOT NULL DEFAULT 0,
      source TEXT,
      confidence REAL NOT NULL DEFAULT 0,
      inference_reasons TEXT,
      linked_entities TEXT,
      matched_patterns TEXT,
      provider_label TEXT,
      local_label TEXT,
      first_seen_ms INTEGER,
      last_seen_ms INTEGER,
      last_resolved_ms INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS ledger_address_balances (
      address TEXT PRIMARY KEY,
      native_avax REAL,
      wavax REAL,
      avax_holdings REAL NOT NULL DEFAULT 0,
      avax_value_usd REAL NOT NULL DEFAULT 0,
      price_usd REAL,
      whale_tier TEXT,
      is_whale INTEGER NOT NULL DEFAULT 0,
      is_exchange INTEGER NOT NULL DEFAULT 0,
      entity_type TEXT,
      source TEXT,
      verified_at_ms INTEGER,
      expires_at_ms INTEGER,
      metadata_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS ledger_event_context (
      event_id TEXT PRIMARY KEY,
      tx_hash TEXT NOT NULL,
      block_timestamp_ms INTEGER,
      asset_symbol TEXT,
      asset_bucket TEXT,
      usd_value REAL NOT NULL DEFAULT 0,
      from_address TEXT,
      to_address TEXT,
      from_label TEXT,
      from_entity_type TEXT,
      from_verified INTEGER NOT NULL DEFAULT 0,
      from_is_exchange INTEGER NOT NULL DEFAULT 0,
      from_is_infrastructure INTEGER NOT NULL DEFAULT 0,
      from_is_whale INTEGER NOT NULL DEFAULT 0,
      from_avax_holdings REAL NOT NULL DEFAULT 0,
      from_avax_value_usd REAL NOT NULL DEFAULT 0,
      to_label TEXT,
      to_entity_type TEXT,
      to_verified INTEGER NOT NULL DEFAULT 0,
      to_is_exchange INTEGER NOT NULL DEFAULT 0,
      to_is_infrastructure INTEGER NOT NULL DEFAULT 0,
      to_is_whale INTEGER NOT NULL DEFAULT 0,
      to_avax_holdings REAL NOT NULL DEFAULT 0,
      to_avax_value_usd REAL NOT NULL DEFAULT 0,
      classification TEXT,
      identity_version INTEGER NOT NULL DEFAULT 1,
      metadata_json TEXT,
      enriched_at_ms INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  ensureSyncStateColumn(db, "last_error", "TEXT");

  db.exec("CREATE INDEX IF NOT EXISTS idx_ledger_events_timestamp ON ledger_events(block_timestamp_ms)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_ledger_events_asset_time ON ledger_events(asset_bucket, block_timestamp_ms)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_ledger_events_symbol_time ON ledger_events(asset_symbol, block_timestamp_ms)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_ledger_events_tx_hash ON ledger_events(tx_hash)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_ledger_events_from ON ledger_events(from_address)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_ledger_events_to ON ledger_events(to_address)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_sync_state_provider_asset ON sync_state(provider, asset_symbol)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_ledger_entities_type ON ledger_entities(entity_type)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_ledger_entities_exchange ON ledger_entities(is_exchange)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_ledger_balances_whale ON ledger_address_balances(is_whale, avax_value_usd)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_ledger_balances_verified ON ledger_address_balances(verified_at_ms)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_ledger_event_context_time ON ledger_event_context(block_timestamp_ms)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_ledger_event_context_asset ON ledger_event_context(asset_bucket, block_timestamp_ms)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_ledger_event_context_from ON ledger_event_context(from_address)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_ledger_event_context_to ON ledger_event_context(to_address)");

  initialized = true;
  return {
    enabled: true,
    path: LEDGER_DB_PATH,
  };
}

function getDatabaseWithoutInit() {
  if (!database) {
    fs.mkdirSync(LEDGER_DIR, { recursive: true });
    database = new sqlite.DatabaseSync(LEDGER_DB_PATH);
    database.exec("PRAGMA journal_mode = WAL");
    database.exec("PRAGMA synchronous = NORMAL");
  }

  return database;
}

function buildLedgerEventsFromTokenTransfers(transfers = [], asset, options = {}) {
  if (!asset || !SUPPORTED_LEDGER_ASSETS.has(asset.symbol)) {
    return [];
  }

  const avaxPriceUsd = Number(options.avaxPriceUsd);

  return transfers
    .map((transfer) => normalizeTokenTransferForLedger(transfer, asset, avaxPriceUsd, options))
    .filter(Boolean);
}

function buildLedgerEventsFromNativeAvaxTransfers(transfers = [], options = {}) {
  const avaxPriceUsd = Number(options.avaxPriceUsd);

  return transfers
    .map((transfer) => normalizeNativeAvaxTransferForLedger(transfer, avaxPriceUsd, options))
    .filter(Boolean);
}

function normalizeNativeAvaxTransferForLedger(transfer, avaxPriceUsd, options = {}) {
  const txHash = normalizeHash(transfer.txHash || transfer.transactionHash || transfer.hash);
  const fromAddress = normalizeAddress(
    transfer.from?.address || transfer.fromAddress || transfer.from || "",
  );
  const toAddress = normalizeAddress(
    transfer.to?.address || transfer.toAddress || transfer.to || "",
  );
  const timestampMs = getTransferTimestampMs(transfer);

  if (!txHash || !fromAddress || !toAddress || !timestampMs) {
    return null;
  }

  const amount = Number(transfer.amount || transfer.value || 0);
  const usdValue =
    Number.isFinite(Number(transfer.usdValue)) && Number(transfer.usdValue) > 0
      ? Number(transfer.usdValue)
      : Number.isFinite(amount * avaxPriceUsd)
        ? amount * avaxPriceUsd
        : 0;
  const sourceProvider =
    options.sourceProvider || inferNativeAvaxSourceProvider(transfer.source || "");
  const now = new Date().toISOString();

  return {
    event_id: `avax:${txHash}:native`,
    tx_hash: txHash,
    log_index: "native",
    block_number: getTransferBlockNumber(transfer),
    block_timestamp: new Date(timestampMs).toISOString(),
    block_timestamp_ms: timestampMs,
    asset_symbol: "AVAX",
    asset_bucket: "AVAX",
    token_address: null,
    amount: Number.isFinite(amount) ? amount : 0,
    usd_value: usdValue,
    from_address: fromAddress,
    to_address: toAddress,
    from_entity: transfer.fromEntity || transfer.fromLabel || "",
    to_entity: transfer.toEntity || transfer.toLabel || "",
    source_provider: sourceProvider,
    source_flow: options.sourceFlow || transfer.source || "native-avax-discovery",
    raw_json: safeStringify(transfer),
    discovered_at: now,
    last_seen_at: now,
  };
}

function normalizeTokenTransferForLedger(transfer, asset, avaxPriceUsd, options = {}) {
  const txHash = normalizeHash(transfer.txHash || transfer.transactionHash || transfer.hash);
  const fromAddress = normalizeAddress(
    transfer.from?.address || transfer.fromAddress || transfer.from || "",
  );
  const toAddress = normalizeAddress(
    transfer.to?.address || transfer.toAddress || transfer.to || "",
  );
  const tokenAddress = normalizeAddress(
    transfer.erc20Token?.address || transfer.tokenAddress || asset.address,
  );
  const timestampMs = getTransferTimestampMs(transfer);

  if (!txHash || !fromAddress || !toAddress || !timestampMs) {
    return null;
  }

  const symbol = transfer.erc20Token?.symbol || asset.symbol;
  const decimals = Number(transfer.erc20Token?.decimals || asset.decimals || AVAX_DECIMALS);
  const amount = Number(transfer.value || transfer.amount || 0) / 10 ** decimals;
  const tokenPrice = Number(transfer.erc20Token?.price?.value);
  const fallbackPrice = getFallbackPrice(symbol, avaxPriceUsd);
  const price = Number.isFinite(tokenPrice) && tokenPrice > 0 ? tokenPrice : fallbackPrice;
  const usdValue = Number.isFinite(amount * price) ? amount * price : 0;
  const logIndex = getTransferLogIndex(transfer);
  const eventId = [
    txHash,
    logIndex || tokenAddress,
    fromAddress,
    toAddress,
    String(transfer.value || transfer.amount || "0"),
  ].join(":");
  const now = new Date().toISOString();

  return {
    event_id: eventId,
    tx_hash: txHash,
    log_index: logIndex,
    block_number: getTransferBlockNumber(transfer),
    block_timestamp: new Date(timestampMs).toISOString(),
    block_timestamp_ms: timestampMs,
    asset_symbol: symbol,
    asset_bucket: getAssetBucket(symbol),
    token_address: tokenAddress,
    amount: Number.isFinite(amount) ? amount : 0,
    usd_value: usdValue,
    from_address: fromAddress,
    to_address: toAddress,
    from_entity: transfer.from?.name || "",
    to_entity: transfer.to?.name || "",
    source_provider: options.sourceProvider || "glacier",
    source_flow: options.sourceFlow || "token-discovery",
    raw_json: safeStringify(transfer),
    discovered_at: now,
    last_seen_at: now,
  };
}

function writeLedgerEvents(events = []) {
  const startedAt = Date.now();
  const stats = {
    attempted: events.length,
    inserted: 0,
    deduped: 0,
    errors: 0,
    elapsedMs: 0,
    assets: {},
    updatedAt: new Date().toISOString(),
  };

  if (!events.length) {
    lastWriteStats = stats;
    return stats;
  }

  try {
    const db = getDatabase();
    const statement = db.prepare(`
      INSERT OR IGNORE INTO ledger_events (
        event_id,
        tx_hash,
        log_index,
        block_number,
        block_timestamp,
        block_timestamp_ms,
        asset_symbol,
        asset_bucket,
        token_address,
        amount,
        usd_value,
        from_address,
        to_address,
        from_entity,
        to_entity,
        source_provider,
        source_flow,
        raw_json,
        discovered_at,
        last_seen_at
      ) VALUES (
        $event_id,
        $tx_hash,
        $log_index,
        $block_number,
        $block_timestamp,
        $block_timestamp_ms,
        $asset_symbol,
        $asset_bucket,
        $token_address,
        $amount,
        $usd_value,
        $from_address,
        $to_address,
        $from_entity,
        $to_entity,
        $source_provider,
        $source_flow,
        $raw_json,
        $discovered_at,
        $last_seen_at
      )
    `);
    const updateSeen = db.prepare(`
      UPDATE ledger_events
      SET last_seen_at = $last_seen_at
      WHERE event_id = $event_id
    `);

    db.exec("BEGIN");
    try {
      for (const event of events) {
        const result = statement.run(event);
        if (result.changes > 0) {
          stats.inserted += 1;
        } else {
          stats.deduped += 1;
          updateSeen.run({
            $event_id: event.event_id,
            $last_seen_at: event.last_seen_at,
          });
        }

        const bucket = event.asset_bucket || event.asset_symbol || "UNKNOWN";
        stats.assets[bucket] = stats.assets[bucket] || {
          attempted: 0,
          inserted: 0,
          deduped: 0,
        };
        stats.assets[bucket].attempted += 1;
        if (result.changes > 0) {
          stats.assets[bucket].inserted += 1;
        } else {
          stats.assets[bucket].deduped += 1;
        }
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  } catch (error) {
    stats.errors += 1;
    stats.error = error.message;
  }

  stats.elapsedMs = Date.now() - startedAt;
  lastWriteStats = stats;
  return stats;
}

function recordSyncState(syncKey, state = {}) {
  if (!syncKey) {
    return { updated: false, reason: "missing sync key" };
  }

  try {
    const db = getDatabase();
    db.prepare(`
      INSERT INTO sync_state (
        sync_key,
        provider,
        asset_symbol,
        token_address,
        cursor,
        last_complete_block,
        oldest_timestamp_ms,
        newest_timestamp_ms,
        completeness_status,
        metadata_json,
        last_error,
        updated_at
      ) VALUES (
        $sync_key,
        $provider,
        $asset_symbol,
        $token_address,
        $cursor,
        $last_complete_block,
        $oldest_timestamp_ms,
        $newest_timestamp_ms,
        $completeness_status,
        $metadata_json,
        $last_error,
        $updated_at
      )
      ON CONFLICT(sync_key) DO UPDATE SET
        provider = excluded.provider,
        asset_symbol = excluded.asset_symbol,
        token_address = excluded.token_address,
        cursor = excluded.cursor,
        last_complete_block = excluded.last_complete_block,
        oldest_timestamp_ms = excluded.oldest_timestamp_ms,
        newest_timestamp_ms = excluded.newest_timestamp_ms,
        completeness_status = excluded.completeness_status,
        metadata_json = excluded.metadata_json,
        last_error = excluded.last_error,
        updated_at = excluded.updated_at
    `).run({
      $sync_key: syncKey,
      $provider: state.provider || "glacier",
      $asset_symbol: state.assetSymbol || null,
      $token_address: normalizeAddress(state.tokenAddress || ""),
      $cursor: state.cursor || null,
      $last_complete_block: state.lastCompleteBlock || null,
      $oldest_timestamp_ms: state.oldestTimestampMs || null,
      $newest_timestamp_ms: state.newestTimestampMs || null,
      $completeness_status: state.completenessStatus || null,
      $metadata_json: safeStringify(state.metadata || {}),
      $last_error: state.lastError || state.metadata?.error || null,
      $updated_at: new Date().toISOString(),
    });

    return { updated: true };
  } catch (error) {
    return { updated: false, error: error.message };
  }
}

function getLedgerDiagnostics() {
  if (!isLedgerAvailable()) {
    return {
      enabled: false,
      error: "node:sqlite is not available in this Node runtime",
    };
  }

  try {
    const db = getDatabase();
    const total = db.prepare("SELECT COUNT(*) AS total FROM ledger_events").get();
    const assetRows = db.prepare(`
      SELECT
        asset_bucket AS asset,
        COUNT(*) AS events,
        COALESCE(SUM(usd_value), 0) AS usdValue,
        MIN(block_timestamp_ms) AS oldestTimestampMs,
        MAX(block_timestamp_ms) AS newestTimestampMs
      FROM ledger_events
      GROUP BY asset_bucket
      ORDER BY usdValue DESC
    `).all();
    const symbolRows = db.prepare(`
      SELECT
        asset_symbol AS assetSymbol,
        asset_bucket AS assetBucket,
        COUNT(*) AS events,
        COALESCE(SUM(usd_value), 0) AS usdValue,
        MIN(block_timestamp_ms) AS oldestTimestampMs,
        MAX(block_timestamp_ms) AS newestTimestampMs
      FROM ledger_events
      WHERE asset_symbol IN (${TRACKED_LEDGER_ASSETS.map(() => "?").join(",")})
      GROUP BY asset_symbol, asset_bucket
    `).all(...TRACKED_LEDGER_ASSETS);
    const windowRows = db.prepare(`
      SELECT
        asset_symbol AS assetSymbol,
        COUNT(*) AS events,
        COALESCE(SUM(usd_value), 0) AS usdValue,
        MIN(block_timestamp_ms) AS oldestTimestampMs,
        MAX(block_timestamp_ms) AS newestTimestampMs
      FROM ledger_events
      WHERE asset_symbol = ? AND block_timestamp_ms >= ?
      GROUP BY asset_symbol
    `);
    const syncRows = db.prepare(`
      SELECT
        sync_key,
        provider,
        asset_symbol,
        token_address,
        cursor,
        last_complete_block,
        oldest_timestamp_ms,
        newest_timestamp_ms,
        completeness_status,
        metadata_json,
        last_error,
        updated_at
      FROM sync_state
      ORDER BY updated_at DESC
    `).all();
    const dbSizeBytes = fs.existsSync(LEDGER_DB_PATH)
      ? fs.statSync(LEDGER_DB_PATH).size
      : 0;

    return {
      enabled: true,
      path: LEDGER_DB_PATH,
      totalEvents: Number(total?.total || 0),
      dbSizeBytes,
      assetDistribution: assetRows.map((row) => ({
        asset: row.asset,
        events: Number(row.events || 0),
        usdValue: Number(row.usdValue || 0),
        oldestTimestamp: row.oldestTimestampMs
          ? new Date(Number(row.oldestTimestampMs)).toISOString()
          : null,
        newestTimestamp: row.newestTimestampMs
          ? new Date(Number(row.newestTimestampMs)).toISOString()
          : null,
      })),
      assetCoverage: buildAssetCoverageDiagnostics(symbolRows, windowRows, syncRows),
      syncState: syncRows.map(normalizeSyncStateRow),
      context: getLedgerContextDiagnostics(db),
      lastWriteStats,
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    return {
      enabled: true,
      path: LEDGER_DB_PATH,
      error: error.message,
      lastWriteStats,
      updatedAt: new Date().toISOString(),
    };
  }
}

function getLedgerCoverageReport(options = {}) {
  if (!isLedgerAvailable()) {
    return {
      enabled: false,
      error: "node:sqlite is not available in this Node runtime",
    };
  }

  try {
    const db = getDatabase();
    const nowMs = Number.isFinite(Number(options.asOfMs)) ? Number(options.asOfMs) : Date.now();
    const freshnessGraceMs = Number.isFinite(Number(options.freshnessGraceMs))
      ? Number(options.freshnessGraceMs)
      : 20 * 60 * 1000;
    const symbolRows = db.prepare(`
      SELECT
        asset_symbol AS assetSymbol,
        asset_bucket AS assetBucket,
        COUNT(*) AS events,
        COALESCE(SUM(usd_value), 0) AS usdValue,
        MIN(block_timestamp_ms) AS oldestTimestampMs,
        MAX(block_timestamp_ms) AS newestTimestampMs
      FROM ledger_events
      WHERE asset_symbol IN (${TRACKED_LEDGER_ASSETS.map(() => "?").join(",")})
      GROUP BY asset_symbol, asset_bucket
    `).all(...TRACKED_LEDGER_ASSETS);
    const windowStatement = db.prepare(`
      SELECT
        COUNT(*) AS events,
        COALESCE(SUM(usd_value), 0) AS usdValue,
        MIN(block_timestamp_ms) AS oldestTimestampMs,
        MAX(block_timestamp_ms) AS newestTimestampMs
      FROM ledger_events
      WHERE asset_symbol = ?
        AND block_timestamp_ms >= ?
        AND block_timestamp_ms <= ?
    `);
    const syncRows = db.prepare(`
      SELECT
        sync_key,
        provider,
        asset_symbol,
        token_address,
        cursor,
        last_complete_block,
        oldest_timestamp_ms,
        newest_timestamp_ms,
        completeness_status,
        metadata_json,
        last_error,
        updated_at
      FROM sync_state
      ORDER BY updated_at DESC
    `).all();
    const rowsBySymbol = new Map(symbolRows.map((row) => [row.assetSymbol, row]));
    const syncByAssetWindow = buildSyncStateLookup(syncRows);
    const assets = TRACKED_LEDGER_ASSETS.map((assetSymbol) => {
      const row = rowsBySymbol.get(assetSymbol);
      const windows = COVERAGE_WINDOWS.map((window) => {
        const cutoffMs = nowMs - window.durationMs;
        const windowRow = windowStatement.get(assetSymbol, cutoffMs, nowMs);
        const oldestTimestampMs = nullableNumber(windowRow?.oldestTimestampMs);
        const newestTimestampMs = nullableNumber(windowRow?.newestTimestampMs);
        const syncState = syncByAssetWindow.get(`${assetSymbol}:${window.key}`);
        const coverage = calculateWallClockCoverage({
          oldestTimestampMs,
          newestTimestampMs,
          cutoffMs,
          nowMs,
          windowDurationMs: window.durationMs,
          freshnessGraceMs,
          events: Number(windowRow?.events || 0),
          sourceCompletenessStatus: syncState?.completenessStatus,
          sourceIncompleteReason: syncState?.incompleteReason,
          sourceUpdatedAtMs: syncState?.updatedAt ? Date.parse(syncState.updatedAt) : null,
        });

        return {
          timeframe: window.key,
          label: window.label,
          expectedCoverageMs: window.durationMs,
          actualCoverageMs: coverage.actualCoverageMs,
          missingGapMs: coverage.missingGapMs,
          missingGapHours: coverage.missingGapHours,
          remainingCoveragePercent: coverage.remainingCoveragePercent,
          estimatedRemainingWork: coverage.estimatedRemainingWork,
          completionPercent: coverage.completionPercent,
          completenessStatus: coverage.completenessStatus,
          syncHealth: coverage.syncHealth,
          incompleteReason: coverage.incompleteReason,
          ownsCutoff: coverage.ownsCutoff,
          isFresh: coverage.isFresh,
          cutoff: new Date(cutoffMs).toISOString(),
          expectedCutoff: new Date(cutoffMs).toISOString(),
          actualCutoff: formatTimestamp(oldestTimestampMs),
          newestAllowedAfter: new Date(nowMs - freshnessGraceMs).toISOString(),
          events: Number(windowRow?.events || 0),
          usdValue: Number(windowRow?.usdValue || 0),
          oldestTimestamp: formatTimestamp(oldestTimestampMs),
          newestTimestamp: formatTimestamp(newestTimestampMs),
          sourceCompletenessStatus: syncState?.completenessStatus || "unknown",
          sourceIncompleteReason: syncState?.incompleteReason || null,
          syncUpdatedAt: syncState?.updatedAt || null,
        };
      });

      return {
        asset: assetSymbol,
        assetBucket: row?.assetBucket || getAssetBucket(assetSymbol),
        totalLedgerEvents: Number(row?.events || 0),
        totalUsdValue: Number(row?.usdValue || 0),
        oldestTimestamp: formatTimestamp(row?.oldestTimestampMs),
        newestTimestamp: formatTimestamp(row?.newestTimestampMs),
        windows,
        coverageHealth: deriveCoverageHealth(windows),
      };
    });

    return {
      enabled: true,
      path: LEDGER_DB_PATH,
      asOf: new Date(nowMs).toISOString(),
      freshnessGraceMs,
      assets,
      syncState: syncRows.map(normalizeSyncStateRow),
      overallHealth: deriveCoverageHealth(assets.flatMap((asset) => asset.windows)),
      readiness: buildLedgerReadinessReport(assets, options),
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    return {
      enabled: true,
      path: LEDGER_DB_PATH,
      error: error.message,
      updatedAt: new Date().toISOString(),
    };
  }
}

function getLedgerEventsSince(cutoffMs, options = {}) {
  const db = getDatabase();
  const minimumUsdValue = Number(options.minimumUsdValue || 0);
  const limit = Math.min(Math.max(Number(options.limit || 10000), 1), 50000);

  return db.prepare(`
    SELECT
      event_id,
      tx_hash,
      log_index,
      block_number,
      block_timestamp,
      block_timestamp_ms,
      asset_symbol,
      asset_bucket,
      token_address,
      amount,
      usd_value,
      from_address,
      to_address,
      from_entity,
      to_entity,
      source_provider,
      source_flow
    FROM ledger_events
    WHERE block_timestamp_ms >= ?
      AND usd_value >= ?
    ORDER BY block_timestamp_ms DESC
    LIMIT ?
  `).all(cutoffMs, minimumUsdValue, limit);
}

function getLedgerNativeAvaxTargetCandidates(options = {}) {
  if (!isLedgerAvailable()) {
    return [];
  }

  try {
    const db = getDatabase();
    const hours = Math.max(Number(options.hours || 30 * 24), 1);
    const sinceMs =
      normalizeTimestampMs(options.sinceMs) || Date.now() - hours * 60 * 60 * 1000;
    const minUsdValue = Math.max(Number(options.minUsdValue || options.minUsd || 50000), 0);
    const limit = Math.min(Math.max(Number(options.limit || 150), 1), 1000);
    const zeroAddress = "0x0000000000000000000000000000000000000000";

    const rows = db.prepare(`
      WITH raw_candidates AS (
        SELECT
          from_address AS address,
          COUNT(*) AS event_count,
          COALESCE(SUM(usd_value), 0) AS usd_value,
          MAX(block_timestamp_ms) AS last_seen_ms
        FROM ledger_events
        WHERE block_timestamp_ms >= ?
          AND from_address IS NOT NULL
          AND from_address != ''
          AND from_address != ?
        GROUP BY from_address
        UNION ALL
        SELECT
          to_address AS address,
          COUNT(*) AS event_count,
          COALESCE(SUM(usd_value), 0) AS usd_value,
          MAX(block_timestamp_ms) AS last_seen_ms
        FROM ledger_events
        WHERE block_timestamp_ms >= ?
          AND to_address IS NOT NULL
          AND to_address != ''
          AND to_address != ?
        GROUP BY to_address
      ),
      rolled AS (
        SELECT
          address,
          SUM(event_count) AS event_count,
          SUM(usd_value) AS usd_value,
          MAX(last_seen_ms) AS last_seen_ms
        FROM raw_candidates
        GROUP BY address
      )
      SELECT
        r.address,
        r.event_count,
        r.usd_value,
        r.last_seen_ms,
        e.label,
        e.normalized_label,
        e.entity_type,
        e.verified,
        e.is_exchange,
        e.is_infrastructure,
        b.avax_holdings,
        b.avax_value_usd,
        b.is_whale
      FROM rolled r
      LEFT JOIN ledger_entities e ON e.address = r.address
      LEFT JOIN ledger_address_balances b ON b.address = r.address
      WHERE COALESCE(e.is_infrastructure, 0) = 0
        AND (
          r.usd_value >= ?
          OR COALESCE(b.is_whale, 0) = 1
          OR COALESCE(b.avax_value_usd, 0) >= ?
          OR COALESCE(e.verified, 0) = 1
          OR COALESCE(e.is_exchange, 0) = 1
        )
      ORDER BY
        COALESCE(b.avax_value_usd, 0) DESC,
        COALESCE(b.is_whale, 0) DESC,
        COALESCE(e.is_exchange, 0) DESC,
        COALESCE(e.verified, 0) DESC,
        r.usd_value DESC,
        r.last_seen_ms DESC
      LIMIT ?
    `).all(sinceMs, zeroAddress, sinceMs, zeroAddress, minUsdValue, minUsdValue, limit);

    return rows.map((row) => {
      const avaxValueUsd = Number(row.avax_value_usd || 0);
      const activityUsdValue = Number(row.usd_value || 0);
      const isExchange = Boolean(row.is_exchange);
      const isWhale = Boolean(row.is_whale) || avaxValueUsd >= minUsdValue;
      const verified = Boolean(row.verified || isExchange || isWhale);
      const entityType = row.entity_type || (isExchange ? "exchange" : isWhale ? "smart_wallet" : "unknown");

      return {
        address: row.address,
        label: row.label || row.normalized_label || "",
        entityType,
        verified,
        isExchange,
        isWhale,
        source: "ledger-native-target-candidate",
        eventCount: Number(row.event_count || 0),
        usdValue: activityUsdValue,
        avaxHoldings: Number(row.avax_holdings || 0),
        avaxValueUsd,
        lastSeenMs: normalizeTimestampMs(row.last_seen_ms),
        score:
          activityUsdValue +
          avaxValueUsd * 2 +
          (isExchange ? minUsdValue * 4 : 0) +
          (isWhale ? minUsdValue * 3 : 0) +
          (verified ? minUsdValue : 0),
      };
    });
  } catch (_error) {
    return [];
  }
}

function upsertLedgerEntities(entities = []) {
  const rows = entities.map(normalizeLedgerEntityInput).filter(Boolean);
  const stats = {
    attempted: entities.length,
    upserted: 0,
    skipped: entities.length - rows.length,
    errors: 0,
    updatedAt: new Date().toISOString(),
  };

  if (!rows.length) {
    return stats;
  }

  try {
    const db = getDatabase();
    const statement = db.prepare(`
      INSERT INTO ledger_entities (
        address,
        label,
        normalized_label,
        entity_type,
        verified,
        is_exchange,
        is_infrastructure,
        is_smart_wallet,
        source,
        confidence,
        inference_reasons,
        linked_entities,
        matched_patterns,
        provider_label,
        local_label,
        first_seen_ms,
        last_seen_ms,
        last_resolved_ms,
        created_at,
        updated_at
      ) VALUES (
        $address,
        $label,
        $normalized_label,
        $entity_type,
        $verified,
        $is_exchange,
        $is_infrastructure,
        $is_smart_wallet,
        $source,
        $confidence,
        $inference_reasons,
        $linked_entities,
        $matched_patterns,
        $provider_label,
        $local_label,
        $first_seen_ms,
        $last_seen_ms,
        $last_resolved_ms,
        $created_at,
        $updated_at
      )
      ON CONFLICT(address) DO UPDATE SET
        label = CASE
          WHEN excluded.verified >= ledger_entities.verified
            AND excluded.confidence >= ledger_entities.confidence
          THEN excluded.label
          ELSE ledger_entities.label
        END,
        normalized_label = CASE
          WHEN excluded.verified >= ledger_entities.verified
            AND excluded.confidence >= ledger_entities.confidence
          THEN excluded.normalized_label
          ELSE ledger_entities.normalized_label
        END,
        entity_type = CASE
          WHEN excluded.verified > ledger_entities.verified
            OR excluded.confidence >= ledger_entities.confidence
          THEN excluded.entity_type
          ELSE ledger_entities.entity_type
        END,
        verified = MAX(ledger_entities.verified, excluded.verified),
        is_exchange = MAX(ledger_entities.is_exchange, excluded.is_exchange),
        is_infrastructure = MAX(ledger_entities.is_infrastructure, excluded.is_infrastructure),
        is_smart_wallet = MAX(ledger_entities.is_smart_wallet, excluded.is_smart_wallet),
        source = CASE
          WHEN excluded.verified > ledger_entities.verified
            OR excluded.confidence >= ledger_entities.confidence
          THEN excluded.source
          ELSE ledger_entities.source
        END,
        confidence = MAX(ledger_entities.confidence, excluded.confidence),
        inference_reasons = CASE
          WHEN excluded.confidence >= ledger_entities.confidence
          THEN excluded.inference_reasons
          ELSE ledger_entities.inference_reasons
        END,
        linked_entities = CASE
          WHEN excluded.confidence >= ledger_entities.confidence
          THEN excluded.linked_entities
          ELSE ledger_entities.linked_entities
        END,
        matched_patterns = CASE
          WHEN excluded.confidence >= ledger_entities.confidence
          THEN excluded.matched_patterns
          ELSE ledger_entities.matched_patterns
        END,
        provider_label = COALESCE(excluded.provider_label, ledger_entities.provider_label),
        local_label = COALESCE(excluded.local_label, ledger_entities.local_label),
        first_seen_ms = CASE
          WHEN ledger_entities.first_seen_ms IS NULL THEN excluded.first_seen_ms
          WHEN excluded.first_seen_ms IS NULL THEN ledger_entities.first_seen_ms
          ELSE MIN(ledger_entities.first_seen_ms, excluded.first_seen_ms)
        END,
        last_seen_ms = CASE
          WHEN ledger_entities.last_seen_ms IS NULL THEN excluded.last_seen_ms
          WHEN excluded.last_seen_ms IS NULL THEN ledger_entities.last_seen_ms
          ELSE MAX(ledger_entities.last_seen_ms, excluded.last_seen_ms)
        END,
        last_resolved_ms = COALESCE(excluded.last_resolved_ms, ledger_entities.last_resolved_ms),
        updated_at = excluded.updated_at
    `);

    db.exec("BEGIN");
    try {
      for (const row of rows) {
        statement.run(row);
        stats.upserted += 1;
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  } catch (error) {
    stats.errors += 1;
    stats.error = error.message;
  }

  return stats;
}

function upsertLedgerBalances(balances = []) {
  const rows = balances.map(normalizeLedgerBalanceInput).filter(Boolean);
  const stats = {
    attempted: balances.length,
    upserted: 0,
    skipped: balances.length - rows.length,
    errors: 0,
    updatedAt: new Date().toISOString(),
  };

  if (!rows.length) {
    return stats;
  }

  try {
    const db = getDatabase();
    const statement = db.prepare(`
      INSERT INTO ledger_address_balances (
        address,
        native_avax,
        wavax,
        avax_holdings,
        avax_value_usd,
        price_usd,
        whale_tier,
        is_whale,
        is_exchange,
        entity_type,
        source,
        verified_at_ms,
        expires_at_ms,
        metadata_json,
        created_at,
        updated_at
      ) VALUES (
        $address,
        $native_avax,
        $wavax,
        $avax_holdings,
        $avax_value_usd,
        $price_usd,
        $whale_tier,
        $is_whale,
        $is_exchange,
        $entity_type,
        $source,
        $verified_at_ms,
        $expires_at_ms,
        $metadata_json,
        $created_at,
        $updated_at
      )
      ON CONFLICT(address) DO UPDATE SET
        native_avax = COALESCE(excluded.native_avax, ledger_address_balances.native_avax),
        wavax = COALESCE(excluded.wavax, ledger_address_balances.wavax),
        avax_holdings = CASE
          WHEN excluded.source = 'flow-qualified-avax'
            AND ledger_address_balances.source IS NOT 'flow-qualified-avax'
          THEN ledger_address_balances.avax_holdings
          ELSE excluded.avax_holdings
        END,
        avax_value_usd = CASE
          WHEN excluded.source = 'flow-qualified-avax'
            AND ledger_address_balances.source IS NOT 'flow-qualified-avax'
          THEN ledger_address_balances.avax_value_usd
          ELSE excluded.avax_value_usd
        END,
        price_usd = COALESCE(excluded.price_usd, ledger_address_balances.price_usd),
        whale_tier = COALESCE(excluded.whale_tier, ledger_address_balances.whale_tier),
        is_whale = MAX(ledger_address_balances.is_whale, excluded.is_whale),
        is_exchange = MAX(ledger_address_balances.is_exchange, excluded.is_exchange),
        entity_type = COALESCE(excluded.entity_type, ledger_address_balances.entity_type),
        source = CASE
          WHEN excluded.source = 'flow-qualified-avax'
            AND ledger_address_balances.source IS NOT 'flow-qualified-avax'
          THEN ledger_address_balances.source
          ELSE COALESCE(excluded.source, ledger_address_balances.source)
        END,
        verified_at_ms = CASE
          WHEN excluded.source = 'flow-qualified-avax'
            AND ledger_address_balances.source IS NOT 'flow-qualified-avax'
          THEN ledger_address_balances.verified_at_ms
          ELSE COALESCE(excluded.verified_at_ms, ledger_address_balances.verified_at_ms)
        END,
        expires_at_ms = COALESCE(excluded.expires_at_ms, ledger_address_balances.expires_at_ms),
        metadata_json = COALESCE(excluded.metadata_json, ledger_address_balances.metadata_json),
        updated_at = excluded.updated_at
    `);

    db.exec("BEGIN");
    try {
      for (const row of rows) {
        statement.run(row);
        stats.upserted += 1;
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  } catch (error) {
    stats.errors += 1;
    stats.error = error.message;
  }

  return stats;
}

function writeLedgerEventContextSnapshots(snapshots = []) {
  const rows = snapshots.map(normalizeLedgerEventContextInput).filter(Boolean);
  const stats = {
    attempted: snapshots.length,
    upserted: 0,
    preserved: 0,
    skipped: snapshots.length - rows.length,
    errors: 0,
    updatedAt: new Date().toISOString(),
  };

  if (!rows.length) {
    return stats;
  }

  try {
    const db = getDatabase();
    const existingStatement = db.prepare(`
      SELECT metadata_json
      FROM ledger_event_context
      WHERE event_id = ?
    `);
    const statement = db.prepare(`
      INSERT INTO ledger_event_context (
        event_id,
        tx_hash,
        block_timestamp_ms,
        asset_symbol,
        asset_bucket,
        usd_value,
        from_address,
        to_address,
        from_label,
        from_entity_type,
        from_verified,
        from_is_exchange,
        from_is_infrastructure,
        from_is_whale,
        from_avax_holdings,
        from_avax_value_usd,
        to_label,
        to_entity_type,
        to_verified,
        to_is_exchange,
        to_is_infrastructure,
        to_is_whale,
        to_avax_holdings,
        to_avax_value_usd,
        classification,
        identity_version,
        metadata_json,
        enriched_at_ms,
        created_at,
        updated_at
      ) VALUES (
        $event_id,
        $tx_hash,
        $block_timestamp_ms,
        $asset_symbol,
        $asset_bucket,
        $usd_value,
        $from_address,
        $to_address,
        $from_label,
        $from_entity_type,
        $from_verified,
        $from_is_exchange,
        $from_is_infrastructure,
        $from_is_whale,
        $from_avax_holdings,
        $from_avax_value_usd,
        $to_label,
        $to_entity_type,
        $to_verified,
        $to_is_exchange,
        $to_is_infrastructure,
        $to_is_whale,
        $to_avax_holdings,
        $to_avax_value_usd,
        $classification,
        $identity_version,
        $metadata_json,
        $enriched_at_ms,
        $created_at,
        $updated_at
      )
      ON CONFLICT(event_id) DO UPDATE SET
        tx_hash = excluded.tx_hash,
        block_timestamp_ms = excluded.block_timestamp_ms,
        asset_symbol = excluded.asset_symbol,
        asset_bucket = excluded.asset_bucket,
        usd_value = excluded.usd_value,
        from_address = excluded.from_address,
        to_address = excluded.to_address,
        from_label = excluded.from_label,
        from_entity_type = excluded.from_entity_type,
        from_verified = excluded.from_verified,
        from_is_exchange = excluded.from_is_exchange,
        from_is_infrastructure = excluded.from_is_infrastructure,
        from_is_whale = excluded.from_is_whale,
        from_avax_holdings = excluded.from_avax_holdings,
        from_avax_value_usd = excluded.from_avax_value_usd,
        to_label = excluded.to_label,
        to_entity_type = excluded.to_entity_type,
        to_verified = excluded.to_verified,
        to_is_exchange = excluded.to_is_exchange,
        to_is_infrastructure = excluded.to_is_infrastructure,
        to_is_whale = excluded.to_is_whale,
        to_avax_holdings = excluded.to_avax_holdings,
        to_avax_value_usd = excluded.to_avax_value_usd,
        classification = excluded.classification,
        identity_version = excluded.identity_version,
        metadata_json = excluded.metadata_json,
        enriched_at_ms = excluded.enriched_at_ms,
        updated_at = excluded.updated_at
    `);

    db.exec("BEGIN");
    try {
      for (const row of rows) {
        const existing = existingStatement.get(row.$event_id);
        if (
          existing &&
          shouldPreserveLedgerEventContext(existing.metadata_json, row.$metadata_json)
        ) {
          stats.preserved += 1;
          stats.skipped += 1;
          continue;
        }
        statement.run(row);
        stats.upserted += 1;
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  } catch (error) {
    stats.errors += 1;
    stats.error = error.message;
  }

  return stats;
}

function shouldPreserveLedgerEventContext(existingMetadataJson, nextMetadataJson) {
  return (
    getLedgerEventContextSourcePriority(existingMetadataJson) >
    getLedgerEventContextSourcePriority(nextMetadataJson)
  );
}

function getLedgerEventContextSourcePriority(metadataJson) {
  const source = String(parseJson(metadataJson).source || "").toLowerCase();

  if (source.includes("production-native-final-context")) {
    return 100;
  }
  if (source.includes("production-native-precontext")) {
    return 50;
  }
  if (source.includes("ledger-hero-comparison-context")) {
    return 40;
  }
  return 30;
}

function getLedgerAddressContexts(addresses = []) {
  const normalized = [...new Set(addresses.map(normalizeAddress).filter(Boolean))];
  if (!normalized.length) {
    return new Map();
  }

  const db = getDatabase();
  const entityStatement = db.prepare("SELECT * FROM ledger_entities WHERE address = ?");
  const balanceStatement = db.prepare("SELECT * FROM ledger_address_balances WHERE address = ?");
  const contexts = new Map();

  for (const address of normalized) {
    const entity = entityStatement.get(address);
    const balance = balanceStatement.get(address);
    if (entity || balance) {
      contexts.set(address, {
        entity: entity ? normalizeLedgerEntityRow(entity) : null,
        balance: balance ? normalizeLedgerBalanceRow(balance) : null,
      });
    }
  }

  return contexts;
}

function getLedgerContextDiagnostics(db = getDatabase()) {
  const entityTotal = db.prepare("SELECT COUNT(*) AS total FROM ledger_entities").get();
  const balanceTotal = db.prepare("SELECT COUNT(*) AS total FROM ledger_address_balances").get();
  const eventContextTotal = db.prepare("SELECT COUNT(*) AS total FROM ledger_event_context").get();
  const entityTypes = db.prepare(`
    SELECT entity_type AS entityType, COUNT(*) AS count
    FROM ledger_entities
    GROUP BY entity_type
    ORDER BY count DESC
  `).all();
  const entitySources = db.prepare(`
    SELECT source, COUNT(*) AS count
    FROM ledger_entities
    GROUP BY source
    ORDER BY count DESC
    LIMIT 12
  `).all();
  const whaleRows = db.prepare(`
    SELECT
      COUNT(*) AS count,
      COALESCE(SUM(avax_value_usd), 0) AS avaxValueUsd
    FROM ledger_address_balances
    WHERE is_whale = 1
  `).get();
  const eventContextAssets = db.prepare(`
    SELECT
      asset_bucket AS asset,
      COUNT(*) AS events,
      COALESCE(SUM(usd_value), 0) AS usdValue,
      MIN(block_timestamp_ms) AS oldestTimestampMs,
      MAX(block_timestamp_ms) AS newestTimestampMs
    FROM ledger_event_context
    GROUP BY asset_bucket
    ORDER BY usdValue DESC
  `).all();
  const lastEnriched = db.prepare(`
    SELECT MAX(enriched_at_ms) AS enrichedAtMs
    FROM ledger_event_context
  `).get();

  return {
    entities: {
      total: Number(entityTotal?.total || 0),
      exchanges: countWhere(db, "ledger_entities", "is_exchange = 1"),
      infrastructure: countWhere(db, "ledger_entities", "is_infrastructure = 1"),
      smartWallets: countWhere(db, "ledger_entities", "is_smart_wallet = 1"),
      verified: countWhere(db, "ledger_entities", "verified = 1"),
      byType: entityTypes.map((row) => ({
        entityType: row.entityType || "unknown",
        count: Number(row.count || 0),
      })),
      bySource: entitySources.map((row) => ({
        source: row.source || "unknown",
        count: Number(row.count || 0),
      })),
    },
    balances: {
      total: Number(balanceTotal?.total || 0),
      whales: Number(whaleRows?.count || 0),
      whaleAvaxValueUsd: Number(whaleRows?.avaxValueUsd || 0),
      exchanges: countWhere(db, "ledger_address_balances", "is_exchange = 1"),
    },
    eventContext: {
      total: Number(eventContextTotal?.total || 0),
      lastEnrichedAt: formatTimestamp(lastEnriched?.enrichedAtMs),
      byAsset: eventContextAssets.map((row) => ({
        asset: row.asset || "UNKNOWN",
        events: Number(row.events || 0),
        usdValue: Number(row.usdValue || 0),
        oldestTimestamp: formatTimestamp(row.oldestTimestampMs),
        newestTimestamp: formatTimestamp(row.newestTimestampMs),
      })),
    },
  };
}

function countWhere(db, table, whereClause) {
  const row = db.prepare(`SELECT COUNT(*) AS total FROM ${table} WHERE ${whereClause}`).get();
  return Number(row?.total || 0);
}

function normalizeLedgerEntityInput(entity = {}) {
  const address = normalizeAddress(entity.address);
  if (!address) {
    return null;
  }

  const now = new Date().toISOString();
  const label = String(entity.label || entity.normalizedLabel || "").trim();
  const normalizedLabel = String(entity.normalizedLabel || label || "").trim();
  const entityType = String(entity.entityType || "unknown").trim() || "unknown";
  const confidence = clampNumber(entity.confidence, 0, 1);

  return {
    $address: address,
    $label: label || null,
    $normalized_label: normalizedLabel || label || null,
    $entity_type: entityType,
    $verified: toSqlBool(entity.verified),
    $is_exchange: toSqlBool(entity.isExchange),
    $is_infrastructure: toSqlBool(entity.isInfrastructure),
    $is_smart_wallet: toSqlBool(entity.isSmartWallet),
    $source: entity.source || null,
    $confidence: confidence,
    $inference_reasons: safeStringify(entity.inferenceReasons || []),
    $linked_entities: safeStringify(entity.linkedEntities || []),
    $matched_patterns: safeStringify(entity.matchedPatterns || []),
    $provider_label: entity.providerLabel || null,
    $local_label: entity.localLabel || null,
    $first_seen_ms: normalizeTimestampMs(entity.firstSeenMs),
    $last_seen_ms: normalizeTimestampMs(entity.lastSeenMs),
    $last_resolved_ms: normalizeTimestampMs(entity.lastResolvedMs) || Date.now(),
    $created_at: entity.createdAt || now,
    $updated_at: now,
  };
}

function normalizeLedgerBalanceInput(balance = {}) {
  const address = normalizeAddress(balance.address);
  if (!address) {
    return null;
  }

  const now = new Date().toISOString();
  const avaxHoldings = finiteNumber(balance.avaxHoldings);
  const avaxValueUsd = finiteNumber(balance.avaxValueUsd);

  return {
    $address: address,
    $native_avax: nullableNumber(balance.nativeAvax),
    $wavax: nullableNumber(balance.wavax),
    $avax_holdings: avaxHoldings,
    $avax_value_usd: avaxValueUsd,
    $price_usd: nullableNumber(balance.priceUsd),
    $whale_tier: balance.whaleTier || null,
    $is_whale: toSqlBool(balance.isWhale || avaxValueUsd > 0),
    $is_exchange: toSqlBool(balance.isExchange),
    $entity_type: balance.entityType || null,
    $source: balance.source || null,
    $verified_at_ms: normalizeTimestampMs(balance.verifiedAtMs) || Date.now(),
    $expires_at_ms: normalizeTimestampMs(balance.expiresAtMs),
    $metadata_json: safeStringify(balance.metadata || {}),
    $created_at: balance.createdAt || now,
    $updated_at: now,
  };
}

function normalizeLedgerEventContextInput(snapshot = {}) {
  const eventId = String(snapshot.eventId || snapshot.event_id || "").trim();
  const txHash = normalizeHash(snapshot.txHash || snapshot.tx_hash);
  if (!eventId || !txHash) {
    return null;
  }

  const from = snapshot.from || {};
  const to = snapshot.to || {};
  const now = new Date().toISOString();

  return {
    $event_id: eventId,
    $tx_hash: txHash,
    $block_timestamp_ms: normalizeTimestampMs(snapshot.timestampMs),
    $asset_symbol: snapshot.assetSymbol || null,
    $asset_bucket: snapshot.assetBucket || null,
    $usd_value: finiteNumber(snapshot.usdValue),
    $from_address: normalizeAddress(from.address),
    $to_address: normalizeAddress(to.address),
    $from_label: from.label || null,
    $from_entity_type: from.entityType || null,
    $from_verified: toSqlBool(from.verified),
    $from_is_exchange: toSqlBool(from.isExchange),
    $from_is_infrastructure: toSqlBool(from.isInfrastructure),
    $from_is_whale: toSqlBool(from.isWhale),
    $from_avax_holdings: finiteNumber(from.avaxHoldings),
    $from_avax_value_usd: finiteNumber(from.avaxValueUsd),
    $to_label: to.label || null,
    $to_entity_type: to.entityType || null,
    $to_verified: toSqlBool(to.verified),
    $to_is_exchange: toSqlBool(to.isExchange),
    $to_is_infrastructure: toSqlBool(to.isInfrastructure),
    $to_is_whale: toSqlBool(to.isWhale),
    $to_avax_holdings: finiteNumber(to.avaxHoldings),
    $to_avax_value_usd: finiteNumber(to.avaxValueUsd),
    $classification: snapshot.classification || null,
    $identity_version: Number(snapshot.identityVersion || 1),
    $metadata_json: safeStringify(snapshot.metadata || {}),
    $enriched_at_ms: normalizeTimestampMs(snapshot.enrichedAtMs) || Date.now(),
    $created_at: snapshot.createdAt || now,
    $updated_at: now,
  };
}

function normalizeLedgerEntityRow(row = {}) {
  return {
    address: row.address,
    label: row.label,
    normalizedLabel: row.normalized_label,
    entityType: row.entity_type,
    verified: Boolean(row.verified),
    isExchange: Boolean(row.is_exchange),
    isInfrastructure: Boolean(row.is_infrastructure),
    isSmartWallet: Boolean(row.is_smart_wallet),
    source: row.source,
    confidence: Number(row.confidence || 0),
    inferenceReasons: parseJson(row.inference_reasons),
    linkedEntities: parseJson(row.linked_entities),
    matchedPatterns: parseJson(row.matched_patterns),
    providerLabel: row.provider_label,
    localLabel: row.local_label,
    firstSeenAt: formatTimestamp(row.first_seen_ms),
    lastSeenAt: formatTimestamp(row.last_seen_ms),
    lastResolvedAt: formatTimestamp(row.last_resolved_ms),
    updatedAt: row.updated_at,
  };
}

function normalizeLedgerBalanceRow(row = {}) {
  return {
    address: row.address,
    nativeAvax: nullableNumber(row.native_avax),
    wavax: nullableNumber(row.wavax),
    avaxHoldings: Number(row.avax_holdings || 0),
    avaxValueUsd: Number(row.avax_value_usd || 0),
    priceUsd: nullableNumber(row.price_usd),
    whaleTier: row.whale_tier,
    isWhale: Boolean(row.is_whale),
    isExchange: Boolean(row.is_exchange),
    entityType: row.entity_type,
    source: row.source,
    verifiedAt: formatTimestamp(row.verified_at_ms),
    expiresAt: formatTimestamp(row.expires_at_ms),
    metadata: parseJson(row.metadata_json),
    updatedAt: row.updated_at,
  };
}

function toSqlBool(value) {
  return value ? 1 : 0;
}

function normalizeTimestampMs(value) {
  if (value instanceof Date) {
    return value.getTime();
  }

  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 0) {
    return numeric > 1e12 ? Math.round(numeric) : Math.round(numeric * 1000);
  }

  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function finiteNumber(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
}

function nullableNumber(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function clampNumber(value, min, max) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return min;
  }
  return Math.max(min, Math.min(max, numeric));
}

function ensureSyncStateColumn(db, columnName, columnType) {
  const columns = db.prepare("PRAGMA table_info(sync_state)").all();
  const exists = columns.some((column) => column.name === columnName);
  if (!exists) {
    db.exec(`ALTER TABLE sync_state ADD COLUMN ${columnName} ${columnType}`);
  }
}

function buildAssetCoverageDiagnostics(symbolRows, windowStatement, syncRows) {
  const now = Date.now();
  const rowsBySymbol = new Map(symbolRows.map((row) => [row.assetSymbol, row]));
  const syncByAssetWindow = buildSyncStateLookup(syncRows);

  return TRACKED_LEDGER_ASSETS.map((assetSymbol) => {
    const row = rowsBySymbol.get(assetSymbol);
    const oldestTimestampMs = row?.oldestTimestampMs ? Number(row.oldestTimestampMs) : null;
    const newestTimestampMs = row?.newestTimestampMs ? Number(row.newestTimestampMs) : null;
    const windows = COVERAGE_WINDOWS.map((window) => {
      const cutoffMs = now - window.durationMs;
      const windowRow = windowStatement.get(assetSymbol, cutoffMs);
      const syncState = syncByAssetWindow.get(`${assetSymbol}:${window.key}`);
      const coverage = estimateWindowCoverage({
        oldestTimestampMs,
        newestTimestampMs,
        cutoffMs,
        windowDurationMs: window.durationMs,
        totalEvents: Number(row?.events || 0),
      });

      return {
        timeframe: window.key,
        label: window.label,
        events: Number(windowRow?.events || 0),
        usdValue: Number(windowRow?.usdValue || 0),
        oldestTimestamp: formatTimestamp(windowRow?.oldestTimestampMs),
        newestTimestamp: formatTimestamp(windowRow?.newestTimestampMs),
        estimatedCoveragePercent: coverage.percent,
        completenessStatus: coverage.status,
        ownsCutoff: coverage.ownsCutoff,
        cutoff: new Date(cutoffMs).toISOString(),
        sourceCompletenessStatus: syncState?.completenessStatus || "unknown",
        sourceIncompleteReason: syncState?.incompleteReason || null,
      };
    });

    return {
      asset: assetSymbol,
      assetBucket: row?.assetBucket || getAssetBucket(assetSymbol),
      totalLedgerEvents: Number(row?.events || 0),
      totalUsdValue: Number(row?.usdValue || 0),
      oldestTimestamp: formatTimestamp(oldestTimestampMs),
      newestTimestamp: formatTimestamp(newestTimestampMs),
      estimatedCoverage: windows,
      completenessStatus: deriveAssetCompletenessStatus(windows),
    };
  });
}

function buildSyncStateLookup(syncRows = []) {
  const lookup = new Map();
  for (const row of syncRows) {
    const normalized = normalizeSyncStateRow(row);
    const match = normalized.syncKey.match(/^([^:]+):([^:]+):(.+)$/);
    if (!match) {
      continue;
    }

    const timeframe = match[2];
    const asset = normalized.asset || match[3];
    const lookupKey = `${asset}:${timeframe}`;
    const existing = lookup.get(lookupKey);
    if (!existing || isBetterSyncState(normalized, existing)) {
      lookup.set(lookupKey, normalized);
    }
  }
  return lookup;
}

function isBetterSyncState(candidate, existing) {
  const candidateScore = candidate.completenessStatus === "complete" ? 2 : 1;
  const existingScore = existing.completenessStatus === "complete" ? 2 : 1;
  if (candidateScore !== existingScore) {
    return candidateScore > existingScore;
  }

  return Date.parse(candidate.updatedAt || 0) > Date.parse(existing.updatedAt || 0);
}

function estimateWindowCoverage({
  oldestTimestampMs,
  newestTimestampMs,
  cutoffMs,
  windowDurationMs,
  totalEvents,
}) {
  if (!totalEvents || !oldestTimestampMs || !newestTimestampMs) {
    return {
      percent: 0,
      status: "empty",
      ownsCutoff: false,
    };
  }

  const ownsCutoff = oldestTimestampMs <= cutoffMs;
  if (ownsCutoff) {
    return {
      percent: 100,
      status: "covered",
      ownsCutoff: true,
    };
  }

  const coveredMs = Math.max(0, Date.now() - oldestTimestampMs);
  const percent = Math.max(1, Math.min(99, Math.round((coveredMs / windowDurationMs) * 100)));
  return {
    percent,
    status: "partial",
    ownsCutoff: false,
  };
}

function deriveAssetCompletenessStatus(windows = []) {
  if (windows.every((window) => window.completenessStatus === "empty")) {
    return "empty";
  }

  if (windows.every((window) => window.completenessStatus === "covered")) {
    return "covered";
  }

  return "partial";
}

function calculateWallClockCoverage({
  oldestTimestampMs,
  newestTimestampMs,
  cutoffMs,
  nowMs,
  windowDurationMs,
  freshnessGraceMs,
  events,
  sourceCompletenessStatus,
  sourceIncompleteReason,
  sourceUpdatedAtMs,
}) {
  if (!events || !oldestTimestampMs || !newestTimestampMs) {
    return {
      actualCoverageMs: 0,
      missingGapMs: windowDurationMs,
      missingGapHours: Number((windowDurationMs / (60 * 60 * 1000)).toFixed(2)),
      remainingCoveragePercent: 100,
      estimatedRemainingWork: "discover_window",
      completionPercent: 0,
      completenessStatus: "empty",
      syncHealth: "empty",
      incompleteReason: "no_events",
      ownsCutoff: false,
      isFresh: false,
    };
  }

  const ownsCutoff = oldestTimestampMs <= cutoffMs;
  const sourceFresh =
    Number.isFinite(sourceUpdatedAtMs) && sourceUpdatedAtMs >= nowMs - freshnessGraceMs;
  const isFresh = newestTimestampMs >= nowMs - freshnessGraceMs || sourceFresh;
  const coveredStartMs = Math.max(oldestTimestampMs, cutoffMs);
  const coveredEndMs = Math.min(newestTimestampMs, nowMs);
  const actualCoverageMs = Math.max(0, coveredEndMs - coveredStartMs);
  const basePercent = Math.max(
    1,
    Math.min(100, Number(((actualCoverageMs / windowDurationMs) * 100).toFixed(2))),
  );

  if (ownsCutoff && isFresh && sourceCompletenessStatus !== "incomplete") {
    return {
      actualCoverageMs: windowDurationMs,
      missingGapMs: 0,
      missingGapHours: 0,
      remainingCoveragePercent: 0,
      estimatedRemainingWork: "none",
      completionPercent: 100,
      completenessStatus: "complete",
      syncHealth: "healthy",
      incompleteReason: null,
      ownsCutoff,
      isFresh,
    };
  }

  const reasons = [];
  if (!ownsCutoff) {
    reasons.push("cutoff_not_reached");
  }
  if (!isFresh) {
    reasons.push("stale_newest_event");
  }
  if (sourceCompletenessStatus === "incomplete" && sourceIncompleteReason) {
    reasons.push(sourceIncompleteReason);
  }

  const missingGapMs = Math.max(0, windowDurationMs - actualCoverageMs);

  return {
    actualCoverageMs,
    missingGapMs,
    missingGapHours: Number((missingGapMs / (60 * 60 * 1000)).toFixed(2)),
    remainingCoveragePercent: Number(
      Math.max(0, Math.min(100, 100 - basePercent)).toFixed(2),
    ),
    estimatedRemainingWork: describeCoverageWork({
      ownsCutoff,
      isFresh,
      sourceCompletenessStatus,
      sourceIncompleteReason,
    }),
    completionPercent: Math.min(99, basePercent),
    completenessStatus: "incomplete",
    syncHealth: isFresh ? "partial" : "stale",
    incompleteReason: reasons.join(",") || "partial_window",
    ownsCutoff,
    isFresh,
  };
}

function buildLedgerReadinessReport(assets = [], options = {}) {
  const minCompletionPercent = Number.isFinite(Number(options.minCompletionPercent))
    ? Number(options.minCompletionPercent)
    : 99.5;
  const requiredAssets = TRACKED_LEDGER_ASSETS;
  const requiredTimeframes = COVERAGE_WINDOWS.map((window) => window.key);
  const assetLookup = new Map(assets.map((asset) => [asset.asset, asset]));
  const checks = [];

  for (const assetSymbol of requiredAssets) {
    const asset = assetLookup.get(assetSymbol);
    const windowLookup = new Map((asset?.windows || []).map((window) => [window.timeframe, window]));

    for (const timeframe of requiredTimeframes) {
      const window = windowLookup.get(timeframe);
      const completionPercent = Number(window?.completionPercent || 0);
      const ready =
        window?.syncHealth === "healthy" &&
        completionPercent >= minCompletionPercent &&
        window?.completenessStatus === "complete";

      checks.push({
        asset: assetSymbol,
        timeframe,
        ready,
        syncHealth: window?.syncHealth || "missing",
        completenessStatus: window?.completenessStatus || "missing",
        completionPercent,
        oldestEvent: window?.oldestTimestamp || null,
        newestEvent: window?.newestTimestamp || null,
        expectedCutoff: window?.expectedCutoff || window?.cutoff || null,
        actualCutoff: window?.actualCutoff || null,
        missingGapHours: Number(window?.missingGapHours || 0),
        remainingCoveragePercent: Number(window?.remainingCoveragePercent || 100),
        incompleteReason: window?.incompleteReason || null,
        events: Number(window?.events || 0),
      });
    }
  }

  const readyCount = checks.filter((check) => check.ready).length;
  const score = checks.length ? Number(((readyCount / checks.length) * 100).toFixed(2)) : 0;
  const byTimeframe = requiredTimeframes.map((timeframe) => {
    const timeframeChecks = checks.filter((check) => check.timeframe === timeframe);
    const timeframeReady = timeframeChecks.filter((check) => check.ready).length;
    return {
      timeframe,
      ready: timeframeChecks.length > 0 && timeframeReady === timeframeChecks.length,
      readinessScore: timeframeChecks.length
        ? Number(((timeframeReady / timeframeChecks.length) * 100).toFixed(2))
        : 0,
      assets: timeframeChecks,
    };
  });

  return {
    ready: checks.length > 0 && readyCount === checks.length,
    readinessScore: score,
    minCompletionPercent,
    requiredAssets,
    requiredTimeframes,
    byTimeframe,
    blockers: checks.filter((check) => !check.ready),
    summary: {
      readyChecks: readyCount,
      totalChecks: checks.length,
      unhealthyAssets: [
        ...new Set(checks.filter((check) => !check.ready).map((check) => check.asset)),
      ],
    },
  };
}

function describeCoverageWork({
  ownsCutoff,
  isFresh,
  sourceCompletenessStatus,
  sourceIncompleteReason,
}) {
  const work = [];

  if (!ownsCutoff) {
    work.push("backfill_to_cutoff");
  }

  if (!isFresh) {
    work.push("refresh_recent_head");
  }

  if (sourceCompletenessStatus === "incomplete") {
    work.push(sourceIncompleteReason || "resume_incomplete_sync");
  }

  return work.length ? [...new Set(work)].join("+") : "validate_window";
}

function deriveCoverageHealth(windows = []) {
  if (!windows.length) {
    return "unknown";
  }
  if (windows.every((window) => window.syncHealth === "healthy")) {
    return "healthy";
  }
  if (windows.every((window) => window.syncHealth === "empty")) {
    return "empty";
  }
  if (windows.some((window) => window.syncHealth === "stale")) {
    return "stale";
  }
  return "partial";
}

function normalizeSyncStateRow(row = {}) {
  const metadata = parseJson(row.metadata_json);
  return {
    syncKey: row.sync_key,
    provider: row.provider,
    asset: row.asset_symbol,
    tokenAddress: row.token_address,
    cursor: row.cursor,
    lastSyncedBlock: row.last_complete_block ? Number(row.last_complete_block) : null,
    oldestTimestamp: formatTimestamp(row.oldest_timestamp_ms),
    newestTimestamp: formatTimestamp(row.newest_timestamp_ms),
    lastSyncedTimestamp: formatTimestamp(row.newest_timestamp_ms) || row.updated_at || null,
    completenessStatus: row.completeness_status || null,
    incompleteReason: metadata.incompleteReason || null,
    lastError: row.last_error || metadata.error || null,
    updatedAt: row.updated_at,
    metadata,
  };
}

function parseJson(value) {
  try {
    return value ? JSON.parse(value) : {};
  } catch (_error) {
    return {};
  }
}

function formatTimestamp(timestampMs) {
  const numeric = Number(timestampMs);
  return Number.isFinite(numeric) && numeric > 0 ? new Date(numeric).toISOString() : null;
}

function getTransferTimestampMs(transfer) {
  const raw =
    transfer.blockTimestampMilliseconds ||
    transfer.blockTimestampMs ||
    transfer.timestampMilliseconds;

  if (raw) {
    return Number(raw);
  }

  if (transfer.blockTimestamp) {
    const numeric = Number(transfer.blockTimestamp);
    if (Number.isFinite(numeric)) {
      return numeric > 1e12 ? numeric : numeric * 1000;
    }

    const parsed = Date.parse(transfer.blockTimestamp);
    return Number.isFinite(parsed) ? parsed : null;
  }

  if (transfer.timestamp) {
    const parsed = Date.parse(transfer.timestamp);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function getTransferLogIndex(transfer) {
  return String(
    transfer.logIndex ??
      transfer.log?.logIndex ??
      transfer.eventIndex ??
      transfer.transactionIndex ??
      "",
  );
}

function getTransferBlockNumber(transfer) {
  const blockNumber = Number(transfer.blockNumber || transfer.blockHeight || transfer.block);
  return Number.isFinite(blockNumber) ? blockNumber : null;
}

function getFallbackPrice(symbol, avaxPriceUsd) {
  if (STABLE_ASSETS.has(symbol)) {
    return 1;
  }

  if (symbol === "AVAX" || symbol === "WAVAX") {
    return Number.isFinite(avaxPriceUsd) ? avaxPriceUsd : 0;
  }

  return 0;
}

function inferNativeAvaxSourceProvider(source = "") {
  const normalized = String(source || "").toLowerCase();

  if (normalized.includes("snowtrace")) {
    return "snowtrace";
  }

  if (normalized.includes("glacier")) {
    return "glacier";
  }

  return "native";
}

function getAssetBucket(symbol) {
  if (symbol === "WAVAX") {
    return "AVAX";
  }

  if (symbol === "USDC.e") {
    return "USDC";
  }

  return symbol;
}

function normalizeAddress(address) {
  return String(address || "").toLowerCase();
}

function normalizeHash(hash) {
  return String(hash || "").toLowerCase();
}

function safeStringify(value) {
  try {
    return JSON.stringify(value || {});
  } catch (_error) {
    return "{}";
  }
}

module.exports = {
  buildLedgerEventsFromNativeAvaxTransfers,
  buildLedgerEventsFromTokenTransfers,
  getLedgerAddressContexts,
  getLedgerContextDiagnostics,
  getLedgerCoverageReport,
  getLedgerDiagnostics,
  getLedgerEventsSince,
  getLedgerNativeAvaxTargetCandidates,
  initializeLedger,
  recordSyncState,
  upsertLedgerBalances,
  upsertLedgerEntities,
  writeLedgerEventContextSnapshots,
  writeLedgerEvents,
};
