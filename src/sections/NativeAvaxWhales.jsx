import {
  formatAddress,
  formatCompactCurrency,
  formatRelativeTime,
  formatTokenAmount,
} from "../utils/formatters.js";

export default function NativeAvaxWhales({ data, loading }) {
  const whales = data?.nativeAvaxWhales || [];

  return (
    <section id="native-whales" className="section-shell scroll-mt-28 py-14">
      <div className="mb-7">
        <h2 className="text-2xl font-semibold tracking-normal text-white sm:text-3xl">
          Top 10 Native Whales
        </h2>
      </div>

      <div className="overflow-hidden rounded-2xl border border-white/10 bg-ink-900/45 shadow-[0_0_50px_rgba(232,65,66,0.035)]">
        <div className="grid grid-cols-[0.4fr_1.45fr_1.05fr_0.9fr_0.9fr_0.75fr] gap-4 bg-white/[0.035] px-5 py-3 text-[11px] uppercase tracking-[0.18em] text-slatecopy-muted max-lg:hidden">
          <span>Rank</span>
          <span>Wallet</span>
          <span>Holdings</span>
          <span>30D Flow</span>
          <span>1Y Flow</span>
          <span>Last Active</span>
        </div>

        {loading || !whales.length
          ? Array.from({ length: 10 }, (_, item) => <NativeWhaleSkeleton key={item} />)
          : whales.map((whale, index) => (
              <NativeWhaleRow key={whale.wallet} whale={whale} rank={index + 1} />
            ))}
      </div>
    </section>
  );
}

function NativeWhaleRow({ whale, rank }) {
  return (
    <div className="grid gap-4 border-t border-white/10 px-5 py-4 text-sm transition duration-300 hover:bg-white/[0.03] lg:grid-cols-[0.4fr_1.45fr_1.05fr_0.9fr_0.9fr_0.75fr]">
      <span className="font-semibold text-slatecopy-muted">#{rank}</span>
      <a
        href={`https://snowtrace.io/address/${whale.wallet}`}
        target="_blank"
        rel="noreferrer"
        className="premium-gold-link group min-w-0"
      >
        <span className="premium-gold-text block truncate font-semibold">
          {formatAddress(whale.wallet)}
        </span>
      </a>
      <span>
        <span className="block font-semibold text-white">
          {formatTokenAmount(whale.holdings.amount, "AVAX")}
        </span>
        <span className="mt-1 block text-xs text-slatecopy-muted">
          {formatCompactCurrency(whale.holdings.usdValue)}
        </span>
      </span>
      <FlowCell flow={whale.flow30d} />
      <FlowCell flow={whale.flow1y} />
      <span className="text-slatecopy-muted">
        {whale.lastActiveAt ? formatRelativeTime(whale.lastActiveAt) : "--"}
      </span>
    </div>
  );
}

function FlowCell({ flow }) {
  const value = flow?.usdValue || 0;
  const tone =
    value > 0 ? "text-emerald-300" : value < 0 ? "text-avax-red" : "text-slatecopy-muted";
  const prefix = value > 0 ? "+" : "";

  return (
    <span className={`font-semibold ${tone}`}>
      {prefix}{formatCompactCurrency(value)}
    </span>
  );
}

function NativeWhaleSkeleton() {
  return (
    <div className="grid gap-4 border-t border-white/10 px-5 py-4 lg:grid-cols-[0.4fr_1.45fr_1.05fr_0.9fr_0.9fr_0.75fr]">
      <div className="skeleton h-5 w-10" />
      <div className="space-y-2">
        <div className="skeleton h-5 w-32" />
        <div className="skeleton h-3 w-28" />
      </div>
      <div className="space-y-2">
        <div className="skeleton h-5 w-20" />
        <div className="skeleton h-3 w-16" />
      </div>
      <div className="skeleton h-5 w-20" />
      <div className="skeleton h-5 w-20" />
      <div className="skeleton h-5 w-16" />
    </div>
  );
}
