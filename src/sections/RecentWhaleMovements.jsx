import {
  formatCompactCurrency,
  formatRelativeTime,
  getMovementTone,
} from "../utils/formatters.js";

export default function RecentWhaleMovements({ data, loading }) {
  const movements = data?.highValueActivity || data?.whales || [];

  return (
    <section id="recent-high-movements" className="section-shell scroll-mt-28 py-14 sm:py-16">
      <div className="mb-10 text-center sm:mb-12">
        <h2 className="mx-auto max-w-5xl text-3xl font-semibold uppercase leading-tight tracking-[0.18em] text-slatecopy-muted sm:text-4xl sm:tracking-[0.24em]">
          Other Recent High Movements
        </h2>
      </div>

      <div className="overflow-hidden rounded-3xl border border-white/10">
        <div className="grid grid-cols-[0.55fr_1.45fr_0.7fr_0.55fr_0.25fr] gap-5 bg-white/[0.04] px-6 py-4 text-xs uppercase tracking-[0.2em] text-slatecopy-muted max-md:hidden">
          <span>Asset</span>
          <span>From &rarr; To</span>
          <span>Value</span>
          <span>Time</span>
          <span className="text-right">Tx</span>
        </div>
        {loading || !movements.length
          ? [0, 1, 2, 3, 4].map((item) => <MovementSkeleton key={item} />)
          : movements.slice(0, 8).map((movement) => (
              <MovementRow
                key={`${movement.hash}-${movement.from}-${movement.to}-${movement.asset}-${movement.amount}`}
                movement={movement}
              />
            ))}
      </div>
    </section>
  );
}

function MovementRow({ movement }) {
  const txHref = movement.hash
    ? `https://snowtrace.io/tx/${movement.hash}`
    : "https://snowtrace.io";

  return (
    <div className="grid gap-4 border-t border-white/10 px-5 py-5 transition duration-300 hover:bg-white/[0.04] sm:px-6 md:grid-cols-[0.55fr_1.45fr_0.7fr_0.55fr_0.25fr] md:items-center md:gap-5">
      <span className="flex items-center justify-between gap-4 font-semibold text-white md:block">
        <span className="text-xs uppercase tracking-[0.18em] text-slatecopy-muted md:hidden">
          Asset
        </span>
        {movement.asset || "AVAX"}
      </span>
      <FlowLine movement={movement} />
      <span className={`flex items-center justify-between gap-4 font-semibold ${getMovementTone(movement.type)} md:block`}>
        <span className="text-xs uppercase tracking-[0.18em] text-slatecopy-muted md:hidden">
          Value
        </span>
        {formatCompactCurrency(movement.usdValue)}
      </span>
      <span className="flex items-center justify-between gap-4 text-slatecopy-muted md:block">
        <span className="text-xs uppercase tracking-[0.18em] text-slatecopy-muted md:hidden">
          Time
        </span>
        {formatRelativeTime(movement.timestamp)}
      </span>
      <a
        href={txHref}
        target="_blank"
        rel="noreferrer"
        aria-label="View transaction on Snowtrace"
        className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-white/[0.065] text-slate-100 shadow-[0_0_20px_rgba(248,250,252,0.08)] transition hover:border-avax-red/60 hover:bg-avax-red/10 hover:text-white hover:shadow-[0_0_22px_rgba(232,65,66,0.22)] md:justify-self-end"
      >
        <ExternalLinkIcon />
      </a>
    </div>
  );
}

function FlowLine({ movement }) {
  const from = getDisplayIdentity(movement, "from");
  const to = getDisplayIdentity(movement, "to");
  const arrowTone = getArrowTone(movement.asset, from, to);

  return (
    <div className="flex min-w-0 items-center gap-1.5 text-white">
      <span className="mr-auto text-xs uppercase tracking-[0.18em] text-slatecopy-muted md:hidden">
        Flow
      </span>
      <AddressLink identity={from} />
      <span
        className={`shrink-0 text-sm font-black leading-none ${arrowTone}`}
        aria-hidden="true"
      >
        &rarr;
      </span>
      <AddressLink identity={to} />
    </div>
  );
}

function AddressLink({ identity }) {
  return (
    <a
      href={`https://snowtrace.io/address/${identity.address}`}
      target="_blank"
      rel="noreferrer"
      className="min-w-0 truncate font-medium transition hover:text-avax-red"
    >
      {identity.label}
    </a>
  );
}

function getDisplayIdentity(movement, side) {
  const address = movement[side] || "";
  const identity = movement[`${side}Identity`];
  const directLabel = movement[`${side}Label`];
  const label = getPreferredLabel(identity, directLabel, address);

  return {
    address,
    label,
    entityType: identity?.entityType,
    rawLabel: identity?.label || directLabel,
  };
}

function getPreferredLabel(identity, directLabel, address) {
  const short = formatTightAddress(address);
  const label = identity?.label || directLabel || short;
  const cleanLabel = String(label).trim();

  if (
    !cleanLabel ||
    cleanLabel === "Unknown Wallet" ||
    cleanLabel === "Unknown Whale" ||
    cleanLabel === "Smart Wallet" ||
    cleanLabel === "Exchange Wallet" ||
    isAddressLikeLabel(cleanLabel)
  ) {
    return short;
  }

  return cleanLabel;
}

function formatTightAddress(address = "") {
  const normalized = String(address || "").trim();

  if (!normalized || normalized.length < 8) {
    return address || "Scanning";
  }

  return `${normalized.slice(0, 6)}...`;
}

function isAddressLikeLabel(label = "") {
  return /^0x[a-fA-F0-9]{4,}(?:\.\.\.[a-fA-F0-9]{2,})?$/.test(label);
}

function getArrowTone(asset, from, to) {
  if (!isNativeAvaxAsset(asset)) {
    return "text-slatecopy-muted/70";
  }

  const fromExchange = isExchangeIdentity(from);
  const toExchange = isExchangeIdentity(to);

  if (fromExchange && !toExchange) {
    return "text-emerald-300";
  }

  if (!fromExchange && toExchange) {
    return "text-avax-red";
  }

  return "text-slatecopy-muted/70";
}

function isNativeAvaxAsset(asset = "") {
  const symbol = String(asset || "").trim().toUpperCase();
  return symbol === "AVAX" || symbol === "WAVAX";
}

function isExchangeIdentity(identity) {
  if (identity?.entityType === "exchange") {
    return true;
  }

  const label = String(identity?.rawLabel || identity?.label || "").toLowerCase();

  return [
    "binance",
    "bybit",
    "coinbase",
    "kraken",
    "kucoin",
    "okx",
    "bitget",
    "mexc",
    "gate",
    "upbit",
    "bithumb",
    "bitfinex",
    "btcturk",
    "bitbank",
    "crypto.com",
    "htx",
    "huobi",
    "ace",
  ].some((exchange) => label.includes(exchange));
}

function ExternalLinkIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-4 w-4"
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <path strokeLinecap="round" strokeLinejoin="round" d="M7 17 17 7" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 7h8v8" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 17v3H4V9h3" />
    </svg>
  );
}

function MovementSkeleton() {
  return (
    <div className="grid gap-4 border-t border-white/10 px-6 py-5 md:grid-cols-[0.55fr_1.45fr_0.7fr_0.55fr_0.25fr] md:items-center md:gap-5">
      <div className="skeleton h-5 w-20" />
      <div className="skeleton h-8 w-full" />
      <div className="skeleton h-5 w-24" />
      <div className="skeleton h-5 w-16" />
      <div className="skeleton h-9 w-9 rounded-full md:justify-self-end" />
    </div>
  );
}

