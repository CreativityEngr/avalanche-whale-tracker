import { motion } from "framer-motion";
import SectionHeader from "../components/SectionHeader.jsx";
import {
  formatAddress,
  formatCompactCurrency,
  formatRelativeTime,
  formatTokenAmount,
} from "../utils/formatters.js";

export default function SmartWalletSpotlight({ data, loading }) {
  const spotlights = data?.spotlights || [];
  const hasRealSpotlights = spotlights.every(isRealSpotlight);
  const skeletonCount = Math.max(0, 3 - spotlights.length);

  return (
    <section id="wallets" className="section-shell py-16">
      <SectionHeader
        eyebrow="Smart wallet spotlight"
        title="Whale Intelligence"
        description="Capital movement intelligence"
      />

      <div className="grid min-h-[260px] gap-5 lg:grid-cols-3">
        {loading || !spotlights.length || !hasRealSpotlights
          ? [0, 1, 2].map((item) => <SpotlightSkeleton key={item} />)
          : [
              ...spotlights.map((wallet, index) => (
                <WhaleIntelligenceCard
                  key={wallet.title}
                  wallet={wallet}
                  index={index}
                  timeframeLabel={data?.timeframeLabel}
                />
              )),
              ...Array.from({ length: skeletonCount }, (_, index) => (
                <SpotlightSkeleton key={`qualifying-${index}`} />
              )),
            ]}
      </div>
    </section>
  );
}

function WhaleIntelligenceCard({ wallet, index, timeframeLabel }) {
  const view = getCardView(wallet, timeframeLabel);

  return (
    <motion.article
      initial={{ opacity: 0, y: 22 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-80px" }}
      transition={{ delay: index * 0.08, duration: 0.55 }}
      className="glass-panel rounded-3xl p-6 transition duration-300 hover:border-white/15 hover:bg-white/[0.06] hover:shadow-[0_0_44px_rgba(232,65,66,0.08)]"
    >
      <div className="flex items-start justify-between gap-4">
        <p className="text-xs uppercase tracking-[0.22em] text-slatecopy-muted">
          {wallet.title}
        </p>
        <span className="rounded-full border border-emerald-300/15 bg-emerald-300/10 px-3 py-1 text-xs font-semibold text-emerald-300">
          {view.badge}
        </span>
      </div>

      <p className="mt-8 text-4xl font-semibold tracking-normal text-white">
        {view.primary}
      </p>

      <div className="mt-5 space-y-2">
        <p className="text-base font-medium text-emerald-300">
          {view.secondary}
        </p>
        <p className="text-sm text-slatecopy-muted">
          {view.tertiary}
        </p>
      </div>

      <a
        href={`https://snowtrace.io/address/${wallet.wallet}`}
        target="_blank"
        rel="noreferrer"
        className="mt-8 inline-flex text-sm font-medium text-slatecopy-muted transition hover:text-avax-red"
      >
        {formatAddress(wallet.wallet)}
      </a>
    </motion.article>
  );
}

function getCardView(wallet, timeframeLabel = "24H") {
  if (wallet.title === "Top Accumulator") {
    const primary = wallet.holdings
      ? formatTokenAmount(wallet.holdings.amount, "AVAX")
      : wallet.value;
    const secondaryValue = Math.max(0, wallet.accumulation?.usdValue || 0);

    return {
      badge: "Accumulating",
      primary,
      secondary: secondaryValue > 0
        ? `+${formatCompactCurrency(secondaryValue)} accumulated`
        : "Whale positioning active",
      tertiary: getLastActiveLine(wallet),
    };
  }

  if (wallet.title === "Smart Rotation") {
    const movedValue =
      Math.abs(wallet.accumulation?.usdValue || 0) ||
      (wallet.rotation?.inflowUsd || 0) + (wallet.rotation?.outflowUsd || 0);

    return {
      badge: (wallet.rotation?.bias || "").includes("Accumulation")
        ? "Bullish flow"
        : "Rotation",
      primary: `+${formatCompactCurrency(movedValue)} moved`,
      secondary: getRotationLine(wallet),
      tertiary: "Rotation activity increasing",
    };
  }

  const count = Number(wallet.txCount) || Number.parseInt(wallet.value, 10) || 1;

  return {
    badge: "High activity",
    primary: `${count} whale ${count === 1 ? "transfer" : "transfers"}`,
    secondary: `Highest activity in ${timeframeLabel}`,
    tertiary: getLastActiveLine(wallet),
  };
}

function getLastActiveLine(wallet) {
  return wallet.lastSeenAt
    ? `Last active ${formatRelativeTime(wallet.lastSeenAt)}`
    : "Live activity";
}

function getRotationLine(wallet) {
  if ((wallet.rotation?.inflowUsd || 0) > (wallet.rotation?.outflowUsd || 0)) {
    return "Exchange outflow detected";
  }

  if ((wallet.rotation?.outflowUsd || 0) > (wallet.rotation?.inflowUsd || 0)) {
    return "Distribution pressure detected";
  }

  return "Directional balance shifting";
}

function isRealSpotlight(wallet) {
  const value = `${wallet.value || ""} ${wallet.wallet || ""}`.toLowerCase();
  if (/(pending|scanning|detecting|building|watching)/.test(value)) {
    return false;
  }

  if (wallet.title === "Top Accumulator") {
    return (
      (wallet.holdings?.usdValue || 0) > 0 &&
      (wallet.accumulation?.usdValue || 0) > 0
    );
  }

  if (wallet.title === "Smart Rotation") {
    return (
      Math.abs(wallet.accumulation?.usdValue || 0) > 0 ||
      (wallet.rotation?.inflowUsd || 0) + (wallet.rotation?.outflowUsd || 0) > 0
    );
  }

  return Number(wallet.txCount) > 0;
}

function SpotlightSkeleton() {
  return (
    <div className="glass-panel relative overflow-hidden rounded-3xl p-6 shadow-[0_0_54px_rgba(232,65,66,0.06)]">
      <div className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-avax-red/50 to-transparent" />

      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 animate-pulse rounded-full bg-avax-red shadow-[0_0_18px_rgba(232,65,66,0.8)]" />
          <div className="skeleton h-3 w-24" />
        </div>
        <div className="skeleton h-5 w-14" />
      </div>

      <div className="mt-7 rounded-2xl border border-white/10 bg-white/[0.025] p-4">
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-3">
            <div className="skeleton h-3 w-28" />
            <div className="skeleton h-5 w-40" />
          </div>
          <div className="grid h-10 w-10 place-items-center rounded-full border border-avax-red/20 bg-avax-red/10">
            <span className="h-2 w-2 animate-pulse rounded-full bg-avax-red" />
          </div>
        </div>
      </div>

      <div className="mt-5 space-y-3">
        {[72, 54, 82].map((width, index) => (
          <div
            key={width}
            className="flex items-center justify-between gap-4 rounded-xl border border-white/5 bg-white/[0.025] px-3 py-2.5"
          >
            <div className="flex items-center gap-3">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  index === 1 ? "bg-white/30" : "animate-pulse bg-avax-red"
                }`}
              />
              <div className="skeleton h-3 w-24" />
            </div>
            <div className="h-1.5 w-20 overflow-hidden rounded-full bg-white/[0.06]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-avax-red/70 to-white/25"
                style={{ width: `${width}%` }}
              />
            </div>
          </div>
        ))}
      </div>

      <div className="mt-6 grid grid-cols-4 gap-2">
        {[45, 68, 38, 76].map((height) => (
          <div key={height} className="flex h-12 items-end rounded-lg bg-white/[0.025] p-1">
            <div
              className="w-full rounded-md bg-avax-red/35 shadow-[0_0_18px_rgba(232,65,66,0.12)]"
              style={{ height: `${height}%` }}
            />
          </div>
        ))}
      </div>

      <div className="mt-5 flex items-center justify-between">
        <div className="skeleton h-3 w-20" />
        <div className="flex gap-1.5">
          {[0, 1, 2].map((item) => (
            <span
              key={item}
              className="h-1.5 w-1.5 animate-pulse rounded-full bg-avax-red/70"
              style={{ animationDelay: `${item * 160}ms` }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
