import {
  formatAddress,
  formatCompactCurrency,
  formatRelativeTime,
  formatTokenAmount,
} from "../utils/formatters.js";

export default function TopAvaxHolders({ data, loading }) {
  const holders = data?.topAvaxHolders || [];

  return (
    <section id="wallets" className="section-shell py-16">
      <div className="mb-8">
        <h2 className="text-3xl font-semibold tracking-normal text-white sm:text-4xl">
          Top 50 AVAX Holders
        </h2>
      </div>

      <div className="overflow-hidden rounded-3xl border border-white/10 bg-ink-900/50">
        <div className="grid grid-cols-[0.4fr_1.55fr_1fr_1fr_1fr_0.8fr] gap-4 bg-white/[0.04] px-5 py-4 text-xs uppercase tracking-[0.18em] text-slatecopy-muted max-xl:hidden">
          <span>Rank</span>
          <span>Wallet</span>
          <span>Holdings</span>
          <span>7D Flow</span>
          <span>30D Flow</span>
          <span>Last Active</span>
        </div>

        {loading || !holders.length
          ? Array.from({ length: 12 }, (_, item) => <HolderSkeleton key={item} />)
          : holders.map((holder, index) => (
              <HolderRow key={holder.wallet} holder={holder} rank={index + 1} />
            ))}
      </div>
    </section>
  );
}

function HolderRow({ holder, rank }) {
  const genericNames = ["Unknown Wallet", "Unknown Whale", "Smart Wallet"];
  const resolvedName = holder.entityName || holder.walletLabel;
  const name =
    resolvedName && !genericNames.includes(resolvedName)
      ? resolvedName
      : formatAddress(holder.wallet);
  const hasVerifiedName = name !== formatAddress(holder.wallet);

  return (
    <div className="grid gap-4 border-t border-white/10 px-5 py-5 text-sm transition duration-300 hover:bg-white/[0.03] xl:grid-cols-[0.4fr_1.55fr_1fr_1fr_1fr_0.8fr]">
      <span className="font-semibold text-slatecopy-muted">#{rank}</span>
      <a
        href={`https://snowtrace.io/address/${holder.wallet}`}
        target="_blank"
        rel="noreferrer"
        className="premium-gold-link group min-w-0"
      >
        <span className="premium-gold-text block truncate font-semibold transition duration-500">
          {name}
        </span>
        {hasVerifiedName ? (
          <span className="mt-1 block truncate text-xs text-slatecopy-muted transition duration-300 group-hover:text-[#D9BE78]">
            {formatAddress(holder.wallet)}
          </span>
        ) : null}
      </a>
      <span>
        <span className="block font-medium text-white">
          {formatTokenAmount(holder.holdings.amount, "AVAX")}
        </span>
        <span className="mt-1 block text-xs text-slatecopy-muted">
          {formatCompactCurrency(holder.holdings.usdValue)}
        </span>
      </span>
      <FlowCell flow={holder.flow7d} />
      <FlowCell flow={holder.flow30d} />
      <span className="text-slatecopy-muted">
        {holder.lastActiveAt ? formatRelativeTime(holder.lastActiveAt) : "--"}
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
    <span className={`font-medium ${tone}`}>
      {prefix}{formatCompactCurrency(value)}
    </span>
  );
}

function HolderSkeleton() {
  return (
    <div className="grid gap-4 border-t border-white/10 px-5 py-5 xl:grid-cols-[0.4fr_1.55fr_1fr_1fr_1fr_0.8fr]">
      <div className="skeleton h-5 w-10" />
      <div className="space-y-2">
        <div className="skeleton h-5 w-36" />
        <div className="skeleton h-3 w-28" />
      </div>
      <div className="space-y-2">
        <div className="skeleton h-5 w-20" />
        <div className="skeleton h-3 w-16" />
      </div>
      <div className="skeleton h-5 w-16" />
      <div className="skeleton h-5 w-16" />
      <div className="skeleton h-5 w-16" />
    </div>
  );
}
