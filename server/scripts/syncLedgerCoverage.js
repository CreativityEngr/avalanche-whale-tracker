const { getLedgerCoverageReport } = require("../services/ledgerService");
const { runSnowtraceCoverageSync } = require("../services/snowtraceBackfillService");

const DEFAULT_ASSETS = "AVAX,USDT,USDC,USDC.e,WAVAX";

function parseArgs(argv) {
  return argv.reduce((args, arg) => {
    if (!arg.startsWith("--")) {
      return args;
    }

    const [rawKey, ...rawValue] = arg.slice(2).split("=");
    const key = rawKey.replace(/-([a-z])/g, (_match, char) => char.toUpperCase());
    const value = rawValue.length ? rawValue.join("=") : true;
    args[key] = value;
    return args;
  }, {});
}

function pickSyncOptions(args) {
  return {
    assets: args.assets || DEFAULT_ASSETS,
    window: args.window || args.timeframe || "30d",
    maxIterations: args.maxIterations,
    maxRuntimeMs: args.maxRuntimeMs,
    maxMinutes: args.maxMinutes,
    minCompletionPercent: args.minCompletionPercent,
    freshnessGraceMs: args.freshnessGraceMs,
    maxChunks: args.maxChunks,
    chunkBlocks: args.chunkBlocks,
    maxPagesPerChunk: args.maxPagesPerChunk,
    maxPagesPerTarget: args.maxPagesPerTarget,
    maxTargets: args.maxTargets,
    targets: args.targets,
    addresses: args.addresses,
    offset: args.offset,
    rateLimitMs: args.rateLimitMs,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.reportOnly) {
    const coverage = getLedgerCoverageReport();
    console.log(JSON.stringify(coverage, null, 2));
    return;
  }

  const payload = await runSnowtraceCoverageSync(pickSyncOptions(args));
  console.log(JSON.stringify(payload, null, 2));
}

main().catch((error) => {
  console.error(
    JSON.stringify(
      {
        success: false,
        error: error.message,
        stack: error.stack,
        updatedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
  process.exitCode = 1;
});
