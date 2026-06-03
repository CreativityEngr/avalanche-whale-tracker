import { motion } from "framer-motion";
import { formatCompactCurrency } from "../utils/formatters.js";
import TimeframeSwitcher from "../components/TimeframeSwitcher.jsx";

export default function Hero({ data, loading, timeframe, onTimeframeChange, refreshing, onNavigate }) {
  const movement = data?.movementSummary;
  const hasMovement = Boolean(!loading && movement?.usdValue > 0);
  const timeframeLabel = data?.timeframeLabel || "24H";
  const composition = buildComposition(movement);
  const primaryLine = hasMovement
    ? formatCompactCurrency(movement.usdValue)
    : "Monitoring the moves";
  const primaryTone = hasMovement ? "text-emerald-300" : "text-white";

  return (
    <section
      id="top"
      className="relative flex min-h-screen items-center overflow-hidden bg-ink-950 pt-28"
    >
      <div className="absolute inset-0 bg-radial-red" />
      <div className="absolute inset-0 bg-cinematic-grid bg-[length:48px_48px] opacity-60" />
      <div className="absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-ink-950 to-transparent" />

      <div className="section-shell relative z-10 grid items-center gap-14 pb-20 lg:grid-cols-[1fr_0.84fr]">
        <motion.div
          initial={{ opacity: 0, y: 28 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, ease: "easeOut" }}
        >
          <p className="eyebrow">Avalanche whale intelligence</p>
          <h1 className="mt-6 max-w-4xl text-5xl font-semibold leading-tight tracking-normal text-white sm:text-6xl lg:text-7xl">
            Track Avalanche whale activity in real time.
          </h1>
          <p className="mt-7 max-w-2xl text-lg leading-8 text-slatecopy-muted sm:text-xl">
            Monitor major AVAX movements, smart money flows, and institutional
            wallet activity across the Avalanche ecosystem.
          </p>
          <div className="mt-10 flex flex-wrap gap-3">
            <a
              href="/holders"
              onClick={(event) => {
                if (onNavigate) {
                  event.preventDefault();
                  onNavigate("/holders");
                }
              }}
              className="rounded-full bg-avax-red px-6 py-3 text-sm font-semibold text-white shadow-glow transition hover:bg-[#ff5253]"
            >
              View Top Holders
            </a>
            <a
              href="#native-whales"
              className="rounded-full border border-white/10 bg-white/[0.04] px-6 py-3 text-sm font-semibold text-white backdrop-blur-xl transition hover:bg-white/[0.08]"
            >
              Top whales
            </a>
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: 0.15, duration: 0.8, ease: "easeOut" }}
          className="relative"
        >
          <div className="glass-panel rounded-[2rem] p-5">
            <div className="rounded-[1.5rem] border border-white/10 bg-ink-900/70 p-5">
              <div className="flex items-center justify-between border-b border-white/10 pb-5">
                <div>
                  <p className="text-xs uppercase tracking-[0.2em] text-slatecopy-muted">
                    {timeframeLabel} whale cumulative moves
                  </p>
                </div>
                <div className="rounded-full border border-avax-red/30 bg-avax-red/10 px-3 py-1 text-xs font-semibold text-avax-red">
                  C-Chain
                </div>
              </div>

              <div className="py-7">
                {loading ? (
                  <HeroCompositionSkeleton />
                ) : hasMovement ? (
                  <>
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                      <p className={`text-5xl font-semibold tracking-normal ${primaryTone} sm:text-6xl`}>
                        {primaryLine}
                      </p>
                      <TimeframeSwitcher
                        value={timeframe}
                        onChange={onTimeframeChange}
                        loading={refreshing}
                        compact
                      />
                    </div>
                    <CompositionBar composition={composition} />
                    <div className="mt-5 space-y-3">
                      {composition.map((asset) => (
                        <CompositionRow key={asset.symbol} asset={asset} />
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="rounded-2xl border border-white/10 bg-white/[0.035] p-5">
                    <p className="text-sm font-medium text-slatecopy-muted">
                      Scanning Avalanche whale flow
                    </p>
                    <div className="mt-4 h-2 overflow-hidden rounded-full bg-white/[0.06]">
                      <div className="h-full w-2/5 animate-pulse rounded-full bg-avax-red/40" />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}

function buildComposition(movement) {
  const assets = movement?.assets || {};

  const grouped = new Map([
    ["AVAX", 0],
    ["USDT", 0],
    ["USDC", 0],
  ]);
  for (const [symbol, value] of Object.entries(assets)) {
    const normalizedSymbol = symbol === "WAVAX" ? "AVAX" : symbol;
    if (grouped.has(normalizedSymbol)) {
      grouped.set(normalizedSymbol, (grouped.get(normalizedSymbol) || 0) + Number(value || 0));
    }
  }
  const total = [...grouped.values()].reduce((sum, value) => sum + Number(value || 0), 0);

  return [...grouped.entries()]
    .map(([symbol, usdValue]) => ({
      symbol,
      usdValue,
      percent: total > 0 ? (usdValue / total) * 100 : 0,
      tone: getAssetTone(symbol),
    }));
}

function getAssetTone(symbol) {
  if (symbol === "AVAX") {
    return "bg-avax-red";
  }
  if (symbol === "USDT") {
    return "bg-emerald-300";
  }
  if (symbol === "USDC") {
    return "bg-sky-300";
  }
}

function CompositionBar({ composition }) {
  return (
    <div className="mt-6 flex h-2 overflow-hidden rounded-full bg-white/[0.06]">
      {composition.map((asset) => (
        <div
          key={asset.symbol}
          className={`${asset.tone} h-full opacity-80`}
          style={{ width: `${asset.percent > 0 ? Math.max(asset.percent, 1.5) : 0}%` }}
        />
      ))}
    </div>
  );
}

function CompositionRow({ asset }) {
  return (
    <div className="grid grid-cols-[0.8fr_1fr_0.5fr] items-center gap-4 border-t border-white/10 pt-3 text-sm">
      <div className="flex items-center gap-3">
        <span className={`h-2 w-2 rounded-full ${asset.tone}`} />
        <span className="font-semibold text-white">{asset.symbol}</span>
      </div>
      <span className="text-right font-medium text-slatecopy">
        {formatCompactCurrency(asset.usdValue)}
      </span>
      <span className="text-right text-slatecopy-muted">
        {asset.percent.toFixed(0)}%
      </span>
    </div>
  );
}

function HeroCompositionSkeleton() {
  return (
    <div className="space-y-4">
      <div className="skeleton h-12 w-56" />
      <div className="skeleton h-2 w-full" />
      <div className="space-y-3">
        <div className="skeleton h-5 w-full" />
        <div className="skeleton h-5 w-11/12" />
        <div className="skeleton h-5 w-4/5" />
      </div>
    </div>
  );
}
