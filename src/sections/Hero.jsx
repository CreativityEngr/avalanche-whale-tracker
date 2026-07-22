import { useEffect, useRef, useState } from "react";
import { animate, motion } from "framer-motion";
import { formatCompactCurrency } from "../utils/formatters.js";
import TimeframeSwitcher from "../components/TimeframeSwitcher.jsx";

export default function Hero({ data, loading, timeframe, onTimeframeChange, refreshing, onNavigate }) {
  const movement = data?.movementSummary;
  const movementValue = Number(movement?.usdValue || 0);
  const hasMovement = Boolean(!loading && movementValue > 0);
  const timeframeLabel = data?.timeframeLabel || "24H";
  const composition = buildComposition(movement);
  const primaryTone = hasMovement ? "text-emerald-300" : "text-white";
  const previousVolume = useRef({ timeframe: null, value: null });
  const [volumeGlow, setVolumeGlow] = useState(false);

  useEffect(() => {
    if (!hasMovement || !Number.isFinite(movementValue) || movementValue <= 0) {
      previousVolume.current = { timeframe, value: null };
      return undefined;
    }

    const previous = previousVolume.current;
    const isSameTimeframe = previous.timeframe === timeframe;
    const increased =
      isSameTimeframe &&
      previous.value !== null &&
      movementValue > previous.value * 1.0005;

    previousVolume.current = { timeframe, value: movementValue };

    if (!increased) {
      return undefined;
    }

    setVolumeGlow(true);
    const timeoutId = window.setTimeout(() => setVolumeGlow(false), 1200);
    return () => window.clearTimeout(timeoutId);
  }, [hasMovement, movementValue, timeframe]);

  return (
    <section
      id="top"
      className="relative flex min-h-screen items-center overflow-hidden bg-ink-950 pt-24 sm:pt-28"
    >
      <div className="hero-ambient-red absolute inset-0" />
      <div className="absolute inset-0 bg-cinematic-grid bg-[length:48px_48px] opacity-50" />
      <div className="absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-ink-950 to-transparent" />

      <div className="section-shell relative z-10 grid items-center gap-8 pb-14 sm:gap-10 sm:pb-20 lg:grid-cols-[0.95fr_0.92fr] lg:gap-14">
        <motion.div
          initial={{ opacity: 0, y: 28 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, ease: "easeOut" }}
          className="order-2 lg:order-1"
        >
          <p className="eyebrow text-avax-red">Avalanche whale intelligence</p>
          <h1 className="hero-premium-headline mt-4 max-w-4xl text-4xl font-semibold leading-[1.04] tracking-normal text-white sm:mt-6 sm:text-6xl lg:text-7xl">
            <span className="hero-headline-line">Track Avalanche</span>
            <span className="hero-headline-line">whale activity in</span>
            <span className="hero-headline-line">real time.</span>
          </h1>
          <p className="mt-5 max-w-2xl text-base leading-7 text-slatecopy-muted sm:mt-7 sm:text-xl sm:leading-8">
            Monitor major AVAX movements, smart money flows, and institutional
            wallet activity across the Avalanche ecosystem.
          </p>
          <div className="mt-7 grid gap-3 sm:mt-10 sm:flex sm:flex-wrap">
            <a
              href="/holders"
              onClick={(event) => {
                if (onNavigate) {
                  event.preventDefault();
                  onNavigate("/holders");
                }
              }}
              className="inline-flex items-center justify-center gap-2 rounded-full bg-avax-red px-6 py-3 text-sm font-semibold text-white shadow-glow transition hover:bg-[#ff5253]"
            >
              View Top Holders <span className="text-base leading-none" aria-hidden="true">&gt;</span>
            </a>
            <a
              href="#native-whales"
              className="inline-flex items-center justify-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-6 py-3 text-sm font-semibold text-white backdrop-blur-xl transition hover:bg-white/[0.08]"
            >
              Top whales <span className="text-base leading-none" aria-hidden="true">&gt;</span>
            </a>
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: 0.15, duration: 0.8, ease: "easeOut" }}
          className="relative order-1 lg:order-2"
        >
          <div className="hero-intelligence-card rounded-[1.65rem] border border-avax-red/30 bg-ink-900/78 p-5 shadow-[0_0_70px_rgba(232,65,66,0.12),inset_0_1px_0_rgba(255,255,255,0.04)] backdrop-blur-2xl sm:rounded-[2rem] sm:p-7">
            <div className="flex items-center justify-between gap-4 border-b border-white/10 pb-5">
              <p className="text-[0.68rem] uppercase tracking-[0.28em] text-slatecopy-muted sm:text-xs">
                {timeframeLabel} whale cumulative moves
              </p>
              <div className="shrink-0 rounded-full border border-avax-red/30 bg-avax-red/10 px-3 py-1 text-xs font-semibold text-avax-red shadow-[0_0_24px_rgba(232,65,66,0.12)]">
                C-Chain
              </div>
            </div>

            <div className="py-6 sm:py-7">
              {loading ? (
                <HeroCompositionSkeleton />
              ) : hasMovement ? (
                <>
                  <div className="hero-value-grid">
                    <motion.p
                      animate={
                        volumeGlow
                          ? {
                              textShadow: "0 0 34px rgba(52, 211, 153, 0.45)",
                              filter: "drop-shadow(0 0 18px rgba(52, 211, 153, 0.35))",
                            }
                          : {
                              textShadow: "0 0 0 rgba(52, 211, 153, 0)",
                              filter: "drop-shadow(0 0 0 rgba(52, 211, 153, 0))",
                            }
                      }
                      transition={{ duration: 0.8, ease: "easeOut" }}
                      className={`hero-volume-value min-w-0 max-w-full font-semibold leading-none tracking-normal ${primaryTone}`}
                    >
                      <AnimatedCurrencyValue value={movementValue} />
                    </motion.p>
                    <div className="hero-timeframe-slot">
                      <TimeframeSwitcher
                        value={timeframe}
                        onChange={onTimeframeChange}
                        loading={refreshing}
                        compact
                      />
                    </div>
                  </div>
                  <CompositionBar composition={composition} />
                  <div className="mt-5 space-y-3">
                    {composition.map((asset) => (
                      <CompositionRow key={asset.symbol} asset={asset} />
                    ))}
                  </div>
                </>
              ) : (
                <HeroCompositionSkeleton />
              )}
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}

function AnimatedCurrencyValue({ value }) {
  const [displayValue, setDisplayValue] = useState(value);
  const currentValue = useRef(value);

  useEffect(() => {
    const controls = animate(currentValue.current, value, {
      duration: 0.9,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (latest) => {
        currentValue.current = latest;
        setDisplayValue(latest);
      },
    });

    return () => controls.stop();
  }, [value]);

  return <>{formatCompactCurrency(displayValue)}</>;
}

function buildComposition(movement) {
  const assets = movement?.assets || movement?.assetComposition || {};

  const grouped = new Map([
    ["AVAX", 0],
    ["USDT", 0],
    ["USDC", 0],
  ]);

  for (const [symbol, value] of Object.entries(assets)) {
    const normalizedSymbol = normalizeHeroAsset(symbol);
    if (grouped.has(normalizedSymbol)) {
      grouped.set(normalizedSymbol, (grouped.get(normalizedSymbol) || 0) + Number(value || 0));
    }
  }

  const total = [...grouped.values()].reduce((sum, value) => sum + Number(value || 0), 0);

  return [...grouped.entries()].map(([symbol, usdValue]) => ({
    symbol,
    usdValue,
    percent: total > 0 ? (usdValue / total) * 100 : 0,
    tone: getAssetTone(symbol),
  }));
}

function normalizeHeroAsset(symbol = "") {
  const normalized = String(symbol).trim().toUpperCase();
  if (normalized === "WAVAX") {
    return "AVAX";
  }
  if (normalized === "USDC.E" || normalized === "USDCE") {
    return "USDC";
  }
  return normalized;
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
  return "bg-slatecopy-muted";
}

function CompositionBar({ composition }) {
  return (
    <div className="mt-5 flex h-2.5 overflow-hidden rounded-full bg-white/[0.06] shadow-[0_0_24px_rgba(232,65,66,0.06)] sm:mt-6">
      {composition.map((asset) => (
        <motion.div
          key={asset.symbol}
          className={`${asset.tone} h-full opacity-85`}
          initial={false}
          animate={{ width: `${asset.percent > 0 ? Math.max(asset.percent, 1.5) : 0}%` }}
          transition={{ duration: 0.65, ease: "easeOut" }}
        />
      ))}
    </div>
  );
}

function CompositionRow({ asset }) {
  return (
    <div className="grid grid-cols-[0.8fr_1fr_0.45fr] items-center gap-3 border-t border-white/10 py-3 text-sm sm:gap-4">
      <div className="flex items-center gap-3">
        <span className={`h-2.5 w-2.5 rounded-full ${asset.tone} shadow-[0_0_14px_rgba(248,250,252,0.08)]`} />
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
