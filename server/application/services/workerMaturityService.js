const { randomUUID } = require("node:crypto");

const { labeledWallets } = require("../../config/walletLabels");
const {
  advanceLifecycle,
  createLifecycleState,
} = require("./intelligenceLifecycle");

const AVAX_ASSETS = new Set(["AVAX", "WAVAX"]);
const STABLE_ASSETS = new Set(["USDT", "USDC", "USDC.E"]);
const TIMEFRAMES = Object.freeze({ "24h": 24, "7d": 24 * 7, "30d": 24 * 30 });
const HERO_SOURCE_ASSETS = Object.freeze(["AVAX", "WAVAX", "USDT", "USDC", "USDC.E"]);
const HERO_BUCKETS = Object.freeze(["AVAX", "USDT", "USDC"]);
const INFRA_TYPES = new Set(["bridge", "lp", "protocol", "router", "token", "contract"]);

function classifyEvent(event) {
  const asset = String(event.asset_symbol || "").toUpperCase();
  const avax = AVAX_ASSETS.has(asset);
  const stable = STABLE_ASSETS.has(asset);
  const fromType = event.from_entity_type || "unknown";
  const toType = event.to_entity_type || "unknown";
  const fromExchange = fromType === "exchange";
  const toExchange = toType === "exchange";
  const treasury = [fromType, toType].some((type) => ["treasury", "foundation"].includes(type));
  const infrastructure = event.from_is_infrastructure || event.to_is_infrastructure
    || event.from_is_contract || event.to_is_contract;
  const fromWhale = event.from_whale_qualified === true;
  const toWhale = event.to_whale_qualified === true;
  const amountUsd = Number(event.usd_value || 0);

  if (infrastructure) {
    return rejected("Infrastructure Movement", "infrastructure_counterparty");
  }
  if (treasury && avax) {
    return accepted("Treasury Movement", 0.92, 1, 88, ["verified_treasury", "avax_movement"]);
  }
  if (avax && fromExchange && !toExchange && toWhale) {
    return accepted("Accumulation", 0.94, 1, 96, ["exchange_outflow", "verified_whale_receiver"]);
  }
  if (avax && !fromExchange && toExchange && fromWhale) {
    return accepted("Distribution", 0.94, 1, 96, ["exchange_inflow", "verified_whale_sender"]);
  }
  if (avax && fromExchange && toExchange) {
    return accepted("Exchange Movement", 0.9, 0.35, 52, ["exchange_routing"]);
  }
  if (avax && fromWhale && toWhale) {
    return accepted("Whale Transfer", 0.88, 0.72, 82, ["verified_whale_pair"]);
  }
  if (avax && (fromWhale || toWhale)) {
    return accepted("Whale Transfer", 0.8, 0.6, 72, ["verified_whale_counterparty"]);
  }
  if (stable && (fromWhale || toWhale) && amountUsd >= 500000) {
    return accepted("Stablecoin Transfer", 0.78, 0.3, 58, ["whale_backed_stablecoin", "large_transfer"]);
  }
  if (stable && (fromExchange || toExchange)) {
    return accepted("Exchange Movement", 0.8, 0.15, 40, ["stablecoin_exchange_routing"], false, true);
  }
  return rejected(stable ? "Stablecoin Transfer" : "Observed Movement", "insufficient_trust_context", true);
}

function accepted(classification, confidence, heroWeight, feedScore, reasoning, feedEligible = true, activityEligible = true) {
  return {
    classification,
    confidence,
    heroWeight,
    feedScore,
    reasoning,
    heroEligible: heroWeight > 0,
    feedEligible,
    activityEligible,
    rejected: false,
  };
}

function rejected(classification, reason, activityEligible = false) {
  return {
    classification,
    confidence: 0.35,
    heroWeight: 0,
    feedScore: 0,
    reasoning: [reason],
    heroEligible: false,
    feedEligible: false,
    activityEligible,
    rejected: true,
  };
}

class WorkerMaturityService {
  constructor({ pool, providers, ledger, snapshots, config }) {
    this.pool = pool;
    this.providers = providers;
    this.ledger = ledger;
    this.snapshots = snapshots;
    this.config = config;
  }

  async recordRun(job, role, operation) {
    const runId = randomUUID();
    await this.pool.query(
      `INSERT INTO worker_runs (run_id,job_id,worker_role,job_type,status)
       VALUES ($1,$2,$3,$4,'running')`,
      [runId, job?.job_id || null, role, job?.job_type || operation],
    );
    try {
      const counts = await operation();
      await this.pool.query(
        `UPDATE worker_runs SET status='complete',counts=$2,completed_at=now() WHERE run_id=$1`,
        [runId, counts || {}],
      );
      return counts;
    } catch (error) {
      await this.pool.query(
        `UPDATE worker_runs SET status='failed',error_detail=$2,completed_at=now() WHERE run_id=$1`,
        [runId, String(error?.message || error)],
      );
      throw error;
    }
  }

  async persistVerifiedRegistry() {
    let addresses = 0;
    for (const entry of Object.values(labeledWallets)) {
      if (!entry?.addresses?.length) continue;
      const type = String(entry.type || "unknown_whale").toLowerCase();
      const verification = type === "unknown_whale" ? "trusted" : "verified";
      const existing = await this.pool.query(
        `SELECT entity_id FROM entities WHERE canonical_name=$1 AND entity_type=$2 ORDER BY entity_id LIMIT 1`,
        [entry.label, type],
      );
      let entityId = existing.rows[0]?.entity_id;
      if (!entityId) {
        const inserted = await this.pool.query(
          `INSERT INTO entities (
             canonical_name,entity_type,verification_status,intelligence_level,
             confidence_score,source_authority,is_exchange,is_infrastructure,verification_level
           ) VALUES ($1,$2,$3,$4,$5,'local_verified_registry',$6,$7,$3)
           RETURNING entity_id`,
          [entry.label, type, verification, verification, verification === "verified" ? 1 : 0.86,
            type === "exchange", INFRA_TYPES.has(type)],
        );
        entityId = inserted.rows[0].entity_id;
      }
      for (const address of entry.addresses) {
        await this.pool.query(
          `INSERT INTO entity_addresses (
             address,entity_id,label,label_source,verified_at,confidence_score,
             inference_metadata,is_verified,evidence,last_checked_at
           ) VALUES (lower($1),$2,$3,'local_verified_registry',now(),$4,'{}',$5,$6,now())
           ON CONFLICT (address) DO UPDATE SET
             entity_id=EXCLUDED.entity_id,label=EXCLUDED.label,label_source=EXCLUDED.label_source,
             verified_at=EXCLUDED.verified_at,confidence_score=GREATEST(entity_addresses.confidence_score,EXCLUDED.confidence_score),
             is_verified=EXCLUDED.is_verified,evidence=entity_addresses.evidence || EXCLUDED.evidence,
             last_checked_at=now(),updated_at=now()`,
          [address, entityId, entry.label, verification === "verified" ? 1 : 0.86,
            verification === "verified", { registry: true, type }],
        );
        addresses += 1;
      }
    }
    return { addresses };
  }

  async enrichIdentity({ eventIds = [], limit = 500, force = false } = {}) {
    await this.persistVerifiedRegistry();
    const params = [];
    let eventFilter = "";
    if (eventIds.length) {
      params.push(eventIds);
      eventFilter = `AND e.event_id = ANY($${params.length}::text[])`;
    }
    params.push(force);
    const forceParam = `$${params.length}`;
    params.push(limit);
    const limitParam = `$${params.length}`;
    const rows = await this.pool.query(
      `SELECT e.*,
              fe.entity_id AS from_entity_id, f.entity_type AS from_entity_type,
              te.entity_id AS to_entity_id, t.entity_type AS to_entity_type,
              COALESCE(f.is_infrastructure,false) AS from_is_infrastructure,
              COALESCE(t.is_infrastructure,false) AS to_is_infrastructure,
              COALESCE(fc.is_contract,false) AS from_is_contract,
              COALESCE(tc.is_contract,false) AS to_is_contract,
              fb.snapshot_id AS from_balance_snapshot_id,
              COALESCE(fb.whale_qualified,false) AS from_whale_qualified,
              tb.snapshot_id AS to_balance_snapshot_id,
              COALESCE(tb.whale_qualified,false) AS to_whale_qualified
       FROM ledger_events e
       LEFT JOIN entity_addresses fe ON fe.address=e.from_address
       LEFT JOIN entities f ON f.entity_id=fe.entity_id
       LEFT JOIN entity_addresses te ON te.address=e.to_address
       LEFT JOIN entities t ON t.entity_id=te.entity_id
       LEFT JOIN address_contract_status fc ON fc.address=e.from_address
       LEFT JOIN address_contract_status tc ON tc.address=e.to_address
       LEFT JOIN LATERAL (
         SELECT * FROM address_balance_snapshots b WHERE b.address=e.from_address AND b.asset_symbol='AVAX'
         ORDER BY observed_at DESC LIMIT 1
       ) fb ON true
       LEFT JOIN LATERAL (
         SELECT * FROM address_balance_snapshots b WHERE b.address=e.to_address AND b.asset_symbol='AVAX'
         ORDER BY observed_at DESC LIMIT 1
       ) tb ON true
       WHERE (${forceParam}::boolean OR NOT EXISTS (SELECT 1 FROM event_context_versions c WHERE c.event_id=e.event_id))
       ${eventFilter}
       ORDER BY e.occurred_at DESC LIMIT ${limitParam}`,
      params,
    );
    let inserted = 0;
    for (const row of rows.rows) {
      const result = await this.pool.query(
        `INSERT INTO event_context_versions (
           event_id,version,from_entity_id,to_entity_id,from_balance_snapshot_id,to_balance_snapshot_id,
           context,from_entity_type,to_entity_type,from_contract_status,to_contract_status,
           from_whale_qualified,to_whale_qualified,evidence
         ) VALUES ($1,COALESCE((SELECT max(version)+1 FROM event_context_versions WHERE event_id=$1),1),$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [row.event_id, row.from_entity_id, row.to_entity_id, row.from_balance_snapshot_id,
          row.to_balance_snapshot_id, { enrichedAt: new Date().toISOString() },
          row.from_entity_type || "unknown", row.to_entity_type || "unknown",
          row.from_is_contract ? "contract" : "unknown", row.to_is_contract ? "contract" : "unknown",
          row.from_whale_qualified, row.to_whale_qualified,
          { registryFirst: true, fromInfrastructure: row.from_is_infrastructure, toInfrastructure: row.to_is_infrastructure }],
      );
      inserted += result.rowCount;
    }
    return { checked: rows.rowCount, inserted };
  }

  async refreshBalances({ addresses = [], eventIds = [], limit = 100 } = {}) {
    if (!addresses.length) {
      const params = [];
      const filter = eventIds.length ? "WHERE event_id = ANY($1::text[])" : "";
      if (eventIds.length) params.push(eventIds);
      params.push(limit);
      const result = await this.pool.query(
        `SELECT address FROM (
           SELECT from_address AS address, occurred_at FROM ledger_events ${filter}
           UNION ALL SELECT to_address AS address, occurred_at FROM ledger_events ${filter}
         ) q WHERE address IS NOT NULL GROUP BY address ORDER BY max(occurred_at) DESC LIMIT $${params.length}`,
        eventIds.length ? [eventIds, limit] : [limit],
      );
      addresses = result.rows.map((row) => row.address);
    }
    const glacier = this.providers.get("glacier");
    const price = await this.currentAvaxPrice();
    const targets = addresses.slice(0, limit);
    const outcomes = await mapWithConcurrency(targets, 10, async (address) => {
      try {
        const result = await withTimeout(glacier.getBalance(address), 3000, `Balance lookup timed out: ${address}`);
        const record = result.records[0];
        const raw = String(record?.rawBalance || "0");
        const balance = Number(raw) / 1e18;
        const usdValue = price ? balance * price : null;
        await this.pool.query(
          `INSERT INTO address_balance_snapshots (
             address,asset_symbol,balance,usd_value,observed_at,provider,raw_balance,decimals,
             whale_qualified,whale_tier
           ) VALUES ($1,'AVAX',$2,$3,date_trunc('minute',now()),'glacier',$4,18,$5,$6)
           ON CONFLICT (address,asset_symbol,observed_at) DO UPDATE SET
             balance=EXCLUDED.balance,usd_value=EXCLUDED.usd_value,raw_balance=EXCLUDED.raw_balance,
             whale_qualified=EXCLUDED.whale_qualified,whale_tier=EXCLUDED.whale_tier`,
          [address, balance, usdValue, raw, Number(usdValue || 0) >= 20000, whaleTier(Number(usdValue || 0))],
        );
        return true;
      } catch (_) {
        return false;
      }
    });
    const written = outcomes.filter(Boolean).length;
    return { checked: targets.length, written, failed: targets.length - written, priceUsd: price };
  }

  async currentAvaxPrice() {
    try {
      const result = await this.providers.get("dexscreener").getTokenPrice(
        "0xb31f66aa3c1e785363f0875a1b74e27b85fd66c7",
      );
      const record = result.records[0];
      const price = Number(record?.priceUsd || 0);
      if (price > 0) {
        await this.pool.query(
          `INSERT INTO price_snapshots (asset_symbol,price_usd,change_24h_percent,provider,observed_at,valid_until,metadata)
           VALUES ('AVAX',$1,$2,'dexscreener',now(),now()+interval '5 minutes',$3)`,
          [price, record?.change24hPercent ?? null, { source: "worker" }],
        );
        return price;
      }
    } catch (_) {
      // Use the last trusted observation when the live price provider is degraded.
    }
    const cached = await this.pool.query(
      "SELECT price_usd FROM price_snapshots WHERE asset_symbol='AVAX' ORDER BY observed_at DESC LIMIT 1",
    );
    return Number(cached.rows[0]?.price_usd || 0) || null;
  }

  async applyEventPrices(eventIds = []) {
    if (!eventIds.length) return { priced: 0 };
    const avaxPrice = await this.currentAvaxPrice();
    const result = await this.pool.query(
      `UPDATE ledger_events SET
         price_usd=CASE WHEN upper(asset_symbol) IN ('USDT','USDC','USDC.E') THEN 1
                        WHEN upper(asset_symbol) IN ('AVAX','WAVAX') THEN $2 ELSE price_usd END,
         usd_value=decimal_amount * CASE WHEN upper(asset_symbol) IN ('USDT','USDC','USDC.E') THEN 1
                        WHEN upper(asset_symbol) IN ('AVAX','WAVAX') THEN $2 ELSE COALESCE(price_usd,0) END,
         price_provider=CASE WHEN upper(asset_symbol) IN ('USDT','USDC','USDC.E') THEN 'stable_parity'
                             WHEN upper(asset_symbol) IN ('AVAX','WAVAX') THEN 'dexscreener' ELSE price_provider END,
         price_observed_at=now()
       WHERE event_id=ANY($1::text[])
         AND (upper(asset_symbol) IN ('USDT','USDC','USDC.E') OR $2::numeric IS NOT NULL)`,
      [eventIds, avaxPrice],
    );
    return { priced: result.rowCount, avaxPrice };
  }

  async enrichContracts({ eventIds = [] } = {}) {
    if (!eventIds.length) return { checked: 0, written: 0 };
    const result = await this.pool.query(
      `INSERT INTO address_contract_status (address,is_contract,contract_type,checked_at,provider,evidence,is_infrastructure,verification_status,expires_at)
       SELECT a.address,
              COALESCE(e.is_infrastructure,false),
              CASE WHEN e.is_infrastructure THEN e.entity_type ELSE NULL END,
              now(),'verified_registry',jsonb_build_object('entityType',e.entity_type),
              COALESCE(e.is_infrastructure,false),
              CASE WHEN ea.is_verified THEN 'verified' ELSE 'observed' END,
              now()+interval '30 days'
       FROM (
         SELECT from_address AS address FROM ledger_events WHERE event_id=ANY($1::text[])
         UNION SELECT to_address FROM ledger_events WHERE event_id=ANY($1::text[])
       ) a
       LEFT JOIN entity_addresses ea ON ea.address=a.address
       LEFT JOIN entities e ON e.entity_id=ea.entity_id
       ON CONFLICT (address) DO UPDATE SET
         is_contract=EXCLUDED.is_contract,contract_type=EXCLUDED.contract_type,checked_at=now(),
         provider=EXCLUDED.provider,evidence=EXCLUDED.evidence,is_infrastructure=EXCLUDED.is_infrastructure,
         verification_status=EXCLUDED.verification_status,expires_at=EXCLUDED.expires_at`,
      [eventIds],
    );
    return { checked: result.rowCount, written: result.rowCount };
  }

  async classify({ eventIds = [], limit = 1000 } = {}) {
    const params = [];
    const filter = eventIds.length ? "AND e.event_id = ANY($1::text[])" : "";
    if (eventIds.length) params.push(eventIds);
    params.push(limit);
    const result = await this.pool.query(
      `SELECT e.*,c.context_id,c.from_entity_type,c.to_entity_type,
              c.from_whale_qualified,c.to_whale_qualified,
              (c.from_contract_status='contract') AS from_is_contract,
              (c.to_contract_status='contract') AS to_is_contract,
              COALESCE((c.evidence->>'fromInfrastructure')::boolean,false) AS from_is_infrastructure,
              COALESCE((c.evidence->>'toInfrastructure')::boolean,false) AS to_is_infrastructure
       FROM ledger_events e
       JOIN LATERAL (SELECT * FROM event_context_versions x WHERE x.event_id=e.event_id ORDER BY version DESC LIMIT 1) c ON true
       WHERE NOT EXISTS (SELECT 1 FROM event_intelligence i WHERE i.event_id=e.event_id AND i.context_id=c.context_id)
       ${filter}
       ORDER BY e.occurred_at DESC LIMIT $${params.length}`,
      params,
    );
    const records = result.rows.map((row) => {
      const decision = classifyEvent(row);
      return {
        eventId: row.event_id,
        contextId: row.context_id,
        classification: decision.classification,
        behavior: decision.classification,
        surfacePolicy: decision.rejected ? "activity_only" : "trusted_intelligence",
        confidenceScore: decision.confidence,
        verificationStatus: decision.rejected ? "observed" : "trusted",
        sourceAuthority: "v1_worker_classifier",
        intelligenceLevel: decision.rejected ? "observed" : "trusted",
        reasoning: decision.reasoning,
        validationStatus: "pending",
        rejectionReasons: decision.rejected ? decision.reasoning : [],
        flowQuality: decision.rejected ? "low" : decision.heroWeight >= 0.7 ? "high" : "medium",
        heroEligible: decision.heroEligible,
        heroWeight: decision.heroWeight,
        feedEligible: decision.feedEligible,
        feedScore: decision.feedScore,
        activityEligible: decision.activityEligible,
        rejectionCodes: decision.rejected ? decision.reasoning : [],
      };
    });
    const write = await this.ledger.storage.writeEventIntelligence(records);
    return { checked: result.rowCount, ...write };
  }

  async validate({ eventIds = [], timeframe = null, limit = 2000 } = {}) {
    const runId = randomUUID();
    await this.pool.query(
      `INSERT INTO validation_runs (run_id,validation_type,timeframe,status) VALUES ($1,'intelligence',$2,'running')`,
      [runId, timeframe],
    );
    const params = [];
    const filter = eventIds.length ? "AND i.event_id = ANY($1::text[])" : "";
    if (eventIds.length) params.push(eventIds);
    params.push(limit);
    const rows = await this.pool.query(
      `SELECT i.intelligence_id,i.event_id,i.confidence_score,i.rejection_codes,
              e.occurred_at,e.usd_value
       FROM event_intelligence i JOIN ledger_events e ON e.event_id=i.event_id
       WHERE i.validation_status='pending' ${filter}
       ORDER BY e.occurred_at DESC LIMIT $${params.length}`,
      params,
    );
    let acceptedCount = 0;
    let rejectedCount = 0;
    for (const row of rows.rows) {
      const accepted = Number(row.confidence_score) >= 0.65 && (!row.rejection_codes || row.rejection_codes.length === 0);
      await this.pool.query(
        `UPDATE event_intelligence SET validation_status=$2 WHERE intelligence_id=$1`,
        [row.intelligence_id, accepted ? "accepted" : "rejected"],
      );
      if (accepted) acceptedCount += 1;
      else {
        rejectedCount += 1;
        await this.pool.query(
          `INSERT INTO validation_findings (run_id,severity,finding_type,subject_key,detail)
           VALUES ($1,'info','intelligence_rejected',$2,$3)`,
          [runId, row.event_id, { rejectionCodes: row.rejection_codes || [] }],
        );
      }
    }
    await this.assessCoverage();
    await this.pool.query(
      `UPDATE validation_runs SET status='complete',checked_count=$2,accepted_count=$3,
       rejected_count=$4,completed_at=now() WHERE run_id=$1`,
      [runId, rows.rowCount, acceptedCount, rejectedCount],
    );
    return { runId, checked: rows.rowCount, accepted: acceptedCount, rejected: rejectedCount };
  }

  async assessCoverage() {
    for (const asset of ["AVAX", "WAVAX", "USDT", "USDC", "USDC.E"]) {
      const range = await this.pool.query(
        `SELECT min(occurred_at) AS oldest,max(occurred_at) AS newest,count(*)::int AS count
         FROM ledger_events WHERE upper(asset_symbol)=$1`,
        [asset],
      );
      for (const [timeframe, hours] of Object.entries(TIMEFRAMES)) {
        const cutoff = new Date(Date.now() - hours * 3600000);
        const oldest = range.rows[0].oldest;
        const score = oldest ? Math.min(1, (Date.now() - new Date(oldest).getTime()) / (hours * 3600000)) : 0;
        await this.pool.query(
          `INSERT INTO coverage_assessments (
             provider,asset_symbol,timeframe,oldest_event_at,newest_event_at,expected_cutoff,
             completion_score,completion_status,missing_gap,diagnostics
           ) VALUES ('combined',$1,$2,$3,$4,$5,$6,$7,
             CASE WHEN $3::timestamptz IS NULL OR $3::timestamptz>$5::timestamptz THEN $3::timestamptz-$5::timestamptz ELSE NULL END,$8)`,
          [asset, timeframe, oldest, range.rows[0].newest, cutoff.toISOString(), score,
            score >= 0.98 ? "complete" : "partial", { eventCount: range.rows[0].count }],
        );
      }
    }
  }

  async generateSnapshots({ timeframes = Object.keys(TIMEFRAMES), surfaces = ["hero", "feed", "activity", "holders", "native-whales"] } = {}) {
    const published = [];
    for (const timeframe of timeframes) {
      const cutoff = timeframeCutoff(timeframe);
      const coverage = await this.coverageScore(timeframe);
      const rows = await this.pool.query(
        `SELECT e.*,i.*,c.context
         FROM event_intelligence i
         JOIN ledger_events e ON e.event_id=i.event_id
         JOIN event_context_versions c ON c.context_id=i.context_id
         WHERE i.validation_status='accepted' AND e.occurred_at >= $1
         ORDER BY e.occurred_at DESC`,
        [cutoff.toISOString()],
      );
      const sourceStates = rows.rows.map(snapshotSourceState);
      for (const surface of surfaces) {
        const generation = ["holders", "native-whales"].includes(surface)
          ? await this.buildHolderGeneration(surface, timeframe, coverage, sourceStates)
          : buildGeneration(surface, timeframe, rows.rows, coverage, sourceStates);
        if (!generation) continue;
        published.push(await this.snapshots.publish(generation));
      }
    }
    return { published: published.length, generations: published };
  }

  async coverageScore(timeframe) {
    const result = await this.pool.query(
      `SELECT CASE WHEN count(*)=5 THEN min(completion_score)::float ELSE 0 END AS score FROM (
         SELECT DISTINCT ON (asset_symbol) asset_symbol,completion_score
         FROM coverage_assessments WHERE timeframe=$1 ORDER BY asset_symbol,assessed_at DESC
       ) x`,
      [timeframe],
    );
    return Number(result.rows[0]?.score || 0);
  }

  async buildHolderGeneration(surface, timeframe, completenessScore, sourceStates) {
    const excluded = ["exchange", "custodian", "treasury", "foundation", "bridge", "lp", "protocol", "router", "token", "contract"];
    const nativeOnly = surface === "native-whales";
    const result = await this.pool.query(
      `SELECT DISTINCT ON (b.address) b.address,b.balance,b.usd_value,b.observed_at,
              ea.entity_id,e.canonical_name,e.entity_type
       FROM address_balance_snapshots b
       LEFT JOIN entity_addresses ea ON ea.address=b.address
       LEFT JOIN entities e ON e.entity_id=ea.entity_id
       WHERE b.asset_symbol='AVAX' AND b.whale_qualified=true
         AND ($1::boolean=false OR COALESCE(e.entity_type,'unknown_whale') <> ALL($2::text[]))
       ORDER BY b.address,b.observed_at DESC`,
      [nativeOnly, excluded],
    );
    const ranked = result.rows.sort((a, b) => Number(b.usd_value || 0) - Number(a.usd_value || 0))
      .slice(0, nativeOnly ? 10 : 50);
    return {
      surface, timeframe, asOf: new Date().toISOString(), completenessScore, shadow: true,
      coverageStatus: coverageStatus(completenessScore), eventCount: ranked.length, sourceStates,
      items: ranked.map((row) => ({
        address: row.address, entityId: row.entity_id, kind: surface,
        avaxHoldings: Number(row.balance || 0), usdValue: Number(row.usd_value || 0),
        lastActiveAt: row.observed_at,
        payload: { address: row.address, label: row.canonical_name || null, holdings: Number(row.balance || 0), usdValue: Number(row.usd_value || 0) },
      })),
    };
  }
}

function snapshotSourceState(row) {
  let state = createLifecycleState({ eventId: row.event_id });
  state = advanceLifecycle(state, "normalization", row);
  state = advanceLifecycle(state, "identityResolution", row.context || {});
  state = advanceLifecycle(state, "balanceContext", row.context || {});
  state = advanceLifecycle(state, "classification", { classification: row.classification });
  state = advanceLifecycle(state, "validation", { status: "accepted" }, { accepted: true });
  return advanceLifecycle(state, "ledgerPersistence", { eventId: row.event_id });
}

function buildGeneration(surface, timeframe, rows, completenessScore, sourceStates) {
  const asOf = new Date().toISOString();
  const base = { surface, timeframe, asOf, completenessScore, coverageStatus: coverageStatus(completenessScore), sourceStates, eventCount: rows.length, shadow: true };
  if (surface === "hero") {
    return buildHeroGeneration(timeframe, rows, completenessScore, sourceStates, asOf, base);
  }
  const eligible = rows.filter((row) => surface === "feed" ? row.feed_eligible : row.activity_eligible).slice(0, surface === "feed" ? 50 : 100);
  return {
    ...base,
    items: eligible.map((row) => ({
      eventId: row.event_id,
      intelligenceId: row.intelligence_id,
      score: surface === "feed" ? Number(row.feed_score || 0) : Number(row.usd_value || 0),
      payload: {
        hash: row.tx_hash, asset: row.asset_symbol, amount: row.decimal_amount,
        usdValue: Number(row.usd_value || 0), from: row.from_address, to: row.to_address,
        timestamp: row.occurred_at, type: row.classification,
      },
    })),
  };
}

function buildHeroGeneration(timeframe, rows, completenessScore, sourceStates, asOf, base) {
  const eligible = rows.filter((row) => row.hero_eligible);
  const assets = emptyHeroBuckets();
  const sourceAssets = emptyAssetDetails();
  const classifications = new Map();
  let rawTotalUsd = 0;
  let weightedTotalUsd = 0;

  for (const row of eligible) {
    const sourceSymbol = normalizeAssetSymbol(row.asset_symbol);
    const bucket = normalizeHeroBucket(sourceSymbol);
    if (!bucket) continue;

    const raw = safeNumber(row.usd_value);
    const weighted = raw * safeNumber(row.hero_weight);
    rawTotalUsd += raw;
    weightedTotalUsd += weighted;

    addHeroMetric(assets.get(bucket), raw, weighted);
    addHeroMetric(sourceAssets[sourceSymbol], raw, weighted);

    const classification = row.classification || "Unclassified";
    const item = classifications.get(classification) || {
      classification,
      rawUsdValue: 0,
      weightedUsdValue: 0,
      eventCount: 0,
    };
    addHeroMetric(item, raw, weighted);
    classifications.set(classification, item);
  }

  const normalizedAssets = HERO_BUCKETS.map((symbol) => {
    const item = assets.get(symbol);
    return {
      symbol,
      rawUsdValue: roundUsd(item.rawUsdValue),
      weightedUsdValue: roundUsd(item.weightedUsdValue),
      usdValue: roundUsd(item.weightedUsdValue),
      dominancePercent: weightedTotalUsd ? (item.weightedUsdValue / weightedTotalUsd) * 100 : 0,
      eventCount: item.eventCount,
    };
  });
  const acceptedWindow = eventWindow(rows);
  const heroWindow = eventWindow(eligible);
  const timeframeMetadata = {
    timeframe,
    hours: TIMEFRAMES[timeframe] || TIMEFRAMES["24h"],
    expectedCutoff: timeframeCutoff(timeframe, Date.parse(asOf)).toISOString(),
    generatedAt: asOf,
  };
  const classificationBreakdown = [...classifications.values()]
    .sort((a, b) => b.weightedUsdValue - a.weightedUsdValue)
    .map((item) => ({
      ...item,
      rawUsdValue: roundUsd(item.rawUsdValue),
      weightedUsdValue: roundUsd(item.weightedUsdValue),
    }));
  const sourceAssetDetails = HERO_SOURCE_ASSETS.map((symbol) => ({
    ...sourceAssets[symbol],
    rawUsdValue: roundUsd(sourceAssets[symbol].rawUsdValue),
    weightedUsdValue: roundUsd(sourceAssets[symbol].weightedUsdValue),
  }));

  return {
    ...base,
    totalUsd: roundUsd(weightedTotalUsd),
    rawTotalUsd: roundUsd(rawTotalUsd),
    weightedTotalUsd: roundUsd(weightedTotalUsd),
    eventCount: eligible.length,
    assets: normalizedAssets,
    metadata: {
      snapshotKind: "ledger_hero_shadow",
      timeframeMetadata,
      coverage: {
        status: coverageStatus(completenessScore),
        completenessScore,
      },
      acceptedEventCount: rows.length,
      heroEligibleEventCount: eligible.length,
      rejectedHeroEventCount: Math.max(0, rows.length - eligible.length),
      acceptedWindow,
      heroWindow,
      sourceAssetDetails,
      classificationBreakdown,
    },
    diagnostics: {
      kind: "ledger-hero-shadow",
      timeframe,
      acceptedEventCount: rows.length,
      heroEligibleEventCount: eligible.length,
      rejectedHeroEventCount: Math.max(0, rows.length - eligible.length),
      sourceAssetDetails,
      classificationBreakdown,
      coverageStatus: coverageStatus(completenessScore),
      completenessScore,
      sourceStateCount: sourceStates.length,
    },
  };
}

function emptyHeroBuckets() {
  return new Map(HERO_BUCKETS.map((symbol) => [
    symbol,
    { symbol, rawUsdValue: 0, weightedUsdValue: 0, eventCount: 0 },
  ]));
}

function emptyAssetDetails() {
  return Object.fromEntries(HERO_SOURCE_ASSETS.map((symbol) => [
    symbol,
    { symbol, rawUsdValue: 0, weightedUsdValue: 0, eventCount: 0 },
  ]));
}

function addHeroMetric(item, rawUsdValue, weightedUsdValue) {
  item.rawUsdValue += rawUsdValue;
  item.weightedUsdValue += weightedUsdValue;
  item.eventCount += 1;
}

function eventWindow(rows) {
  let oldest = null;
  let newest = null;
  for (const row of rows) {
    const occurredAt = row.occurred_at ? new Date(row.occurred_at).toISOString() : null;
    if (!occurredAt) continue;
    if (!oldest || occurredAt < oldest) oldest = occurredAt;
    if (!newest || occurredAt > newest) newest = occurredAt;
  }
  return { oldestEventAt: oldest, newestEventAt: newest };
}

function normalizeAssetSymbol(symbol) {
  return String(symbol || "").trim().toUpperCase();
}

function normalizeHeroBucket(symbol) {
  const value = normalizeAssetSymbol(symbol);
  if (value === "AVAX" || value === "WAVAX") return "AVAX";
  if (value === "USDC" || value === "USDC.E") return "USDC";
  if (value === "USDT") return "USDT";
  return null;
}

function timeframeCutoff(timeframe, now = Date.now()) {
  return new Date(now - (TIMEFRAMES[timeframe] || TIMEFRAMES["24h"]) * 3600000);
}

function safeNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function roundUsd(value) {
  return Math.round(safeNumber(value) * 100) / 100;
}

function coverageStatus(score) {
  return Number(score || 0) >= 0.8 ? "complete" : "partial";
}

function whaleTier(usdValue) {
  if (usdValue >= 1000000) return "mega_whale";
  if (usdValue >= 100000) return "whale";
  if (usdValue >= 20000) return "dolphin";
  return null;
}

async function mapWithConcurrency(values, concurrency, mapper) {
  const results = new Array(values.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, values.length) }, async () => {
    while (cursor < values.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await mapper(values[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

function withTimeout(promise, timeoutMs, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

module.exports = { WorkerMaturityService, classifyEvent };
