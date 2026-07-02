import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  formatAddress,
  formatCompactCurrency,
  formatRelativeTime,
  formatTokenAmount,
  getTypeTone,
} from "../utils/formatters.js";

export default function LiveWhaleFeed({ data, loading, error }) {
  const whales = data?.whales || [];
  const [activeFilter, setActiveFilter] = useState("all");
  const filteredWhales = useMemo(
    () => filterWhales(whales, activeFilter),
    [whales, activeFilter],
  );
  const visibleWhales = filteredWhales.slice(0, 12);

  return (
    <section id="feed" className="section-shell relative py-12 sm:py-16">
      <div className="relative z-30 mb-6 flex items-center justify-between border-b border-white/10 pb-4 sm:mb-10 sm:block sm:border-0 sm:pb-0 sm:text-center">
        <h2 className="text-base font-semibold uppercase tracking-[0.34em] text-slatecopy-muted sm:text-3xl sm:tracking-[0.28em] lg:text-4xl">
          Live whale feed
        </h2>
        <FeedFilter
          value={activeFilter}
          onChange={setActiveFilter}
          className="sm:absolute sm:right-0 sm:top-1/2 sm:-translate-y-1/2"
        />
      </div>

      {error ? (
        <div className="mb-6 rounded-3xl border border-avax-red/20 bg-avax-red/10 p-5 text-sm text-slatecopy-muted">
          Live data is temporarily unavailable. The terminal will keep retrying.
        </div>
      ) : null}

      <div className="relative z-0 grid gap-3.5 sm:gap-5 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {loading || !whales.length
          ? Array.from({ length: 12 }, (_, item) => <WhaleSkeleton key={item} />)
          : !visibleWhales.length ? (
              <FilterEmptyState />
            ) : visibleWhales.map((transfer, index) => (
              <WhaleCard
                key={`${transfer.hash}-${transfer.from}-${transfer.to}-${transfer.asset}-${transfer.amount}`}
                transfer={transfer}
                index={index}
              />
            ))}
      </div>
    </section>
  );
}

function FilterEmptyState() {
  return (
    <div className="glass-panel rounded-[1.35rem] p-5 text-sm text-slatecopy-muted md:col-span-2 xl:col-span-3 2xl:col-span-4">
      No matching whale flow in this window.
    </div>
  );
}

const FEED_FILTERS = [
  { value: "all", label: "All", tone: "bg-avax-red", text: "text-white" },
  { value: "accumulation", label: "Accumulation", tone: "bg-emerald-300", text: "text-emerald-200" },
  { value: "distribution", label: "Distribution", tone: "bg-avax-red", text: "text-avax-red" },
  { value: "whale-transfer", label: "Whale Transfer", tone: "bg-cyan-300", text: "text-cyan-200" },
  { value: "stablecoin", label: "Stablecoin", tone: "bg-sky-300", text: "text-sky-200" },
  { value: "exchange", label: "Exchange", tone: "bg-slate-300", text: "text-slate-200" },
  { value: "treasury", label: "Treasury", tone: "bg-amber-300", text: "text-amber-200" },
];

function FeedFilter({ value, onChange, className = "" }) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);
  const active = FEED_FILTERS.find((filter) => filter.value === value) || FEED_FILTERS[0];

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    function handlePointerDown(event) {
      if (menuRef.current && !menuRef.current.contains(event.target)) {
        setOpen(false);
      }
    }

    function handleKeyDown(event) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={menuRef} className={`relative z-50 inline-flex justify-end ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className="inline-flex h-9 items-center gap-2 rounded-full border border-avax-red/30 bg-avax-red/10 px-3 text-xs font-semibold text-white shadow-[0_0_28px_rgba(232,65,66,0.14)] backdrop-blur-2xl transition hover:border-avax-red/60 hover:bg-avax-red/15 hover:shadow-[0_0_34px_rgba(232,65,66,0.22)]"
        aria-label="Filter live whale feed"
        aria-expanded={open}
      >
        <span className="text-avax-red">
          <FilterIcon />
        </span>
        <span className="hidden sm:inline">{active.label}</span>
      </button>
      {open ? (
        <div className="absolute right-0 top-11 z-50 w-56 overflow-hidden rounded-2xl border border-avax-red/25 bg-[#090d18]/98 p-1.5 text-left shadow-[0_22px_70px_rgba(0,0,0,0.56),0_0_36px_rgba(232,65,66,0.14)] backdrop-blur-2xl">
          {FEED_FILTERS.map((filter) => {
            const selected = filter.value === value;

            return (
              <button
                key={filter.value}
                type="button"
                onClick={() => {
                  onChange(filter.value);
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-xs font-semibold transition ${
                  selected
                    ? "bg-avax-red/16 text-white shadow-[inset_0_0_0_1px_rgba(232,65,66,0.18)]"
                    : "text-slatecopy-muted hover:bg-white/[0.06] hover:text-white"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <span className={`h-2 w-2 rounded-full ${filter.tone} ${selected ? "shadow-[0_0_14px_rgba(232,65,66,0.7)]" : "opacity-75"}`} />
                  <span className={selected ? filter.text : ""}>{filter.label}</span>
                </span>
                {selected ? <span className="h-1.5 w-1.5 rounded-full bg-avax-red shadow-[0_0_12px_rgba(232,65,66,0.8)]" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function FilterIcon() {
  return (
    <svg
      className="h-4 w-4"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M4.5 6.5h15M7.5 12h9M10 17.5h4"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function filterWhales(whales, filter) {
  if (filter === "all") {
    return whales;
  }

  return whales.filter((transfer) => {
    const type = String(transfer.type || "").toLowerCase();
    const asset = String(transfer.asset || "").toUpperCase();

    if (filter === "accumulation") {
      return type.includes("accumulation");
    }

    if (filter === "distribution") {
      return type.includes("distribution");
    }

    if (filter === "whale-transfer") {
      return type.includes("whale transfer") || type.includes("smart wallet transfer");
    }

    if (filter === "stablecoin") {
      return type.includes("stablecoin") || ["USDC", "USDC.E", "USDT"].includes(asset);
    }

    if (filter === "exchange") {
      return type.includes("exchange");
    }

    if (filter === "treasury") {
      return type.includes("treasury");
    }

    return true;
  });
}

function WhaleCard({ transfer, index }) {
  const movementTone = getFeedMovementTone(transfer);
  const secondary = isStableAsset(transfer.asset);

  return (
    <motion.article
      initial={{ opacity: 0, y: 22 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-80px" }}
      transition={{ delay: index * 0.05, duration: 0.55 }}
      className={`glass-panel min-h-0 rounded-[1.35rem] p-4 transition duration-300 hover:-translate-y-0.5 hover:border-white/15 hover:bg-white/[0.06] sm:min-h-[280px] sm:rounded-3xl sm:p-5 xl:min-h-[292px] 2xl:min-h-[280px] ${secondary ? "opacity-90 hover:opacity-100" : "hover:shadow-[0_0_44px_rgba(232,65,66,0.08)]"}`}
    >
      <div className="flex items-center justify-between gap-3">
        <span
          className={`rounded-full border px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.08em] sm:py-1 sm:normal-case sm:tracking-normal ${getTypeTone(
            transfer.type,
          )}`}
        >
          {transfer.type}
        </span>
        <span className="text-xs text-slatecopy-muted">
          {formatRelativeTime(transfer.timestamp)}
        </span>
      </div>

      <div className="mt-5 flex items-center gap-4 sm:mt-6 sm:items-start">
        <AssetIcon asset={transfer.asset} />
        <div className="min-w-0">
          <p className={`truncate text-3xl font-semibold leading-tight ${movementTone} sm:text-4xl 2xl:text-[2.65rem]`}>
            {formatTokenAmount(transfer.amount, transfer.asset)}
          </p>
          <p className="mt-1.5 text-base text-slatecopy-muted sm:text-lg">
            {formatCompactCurrency(transfer.usdValue)}
          </p>
        </div>
      </div>

      <div className="mt-5 space-y-2.5 border-t border-white/10 pt-4 sm:mt-7 sm:space-y-3 sm:pt-5">
        <AddressRow label="From" address={transfer.from} value={getIdentityName(transfer, "from")} />
        <AddressRow label="To" address={transfer.to} value={getIdentityName(transfer, "to")} />
      </div>

      <a
        href={`https://snowtrace.io/tx/${transfer.hash}`}
        target="_blank"
        rel="noreferrer"
        className="mt-4 inline-flex text-sm font-semibold text-white/90 transition hover:text-avax-red sm:mt-5"
      >
        View transaction
      </a>
    </motion.article>
  );
}

function AddressRow({ label, address, value }) {
  return (
    <div className="flex items-center justify-between gap-4 text-sm">
      <span className="text-slatecopy-muted">{label}</span>
      <a
        href={`https://snowtrace.io/address/${address}`}
        target="_blank"
        rel="noreferrer"
        className="truncate text-right font-medium text-white transition hover:text-avax-red"
      >
        {value}
      </a>
    </div>
  );
}

function AssetIcon({ asset = "AVAX" }) {
  const normalized = asset === "WAVAX" ? "AVAX" : asset;

  return (
    <span
      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] shadow-[0_0_24px_rgba(255,255,255,0.05)] sm:h-14 sm:w-14"
      aria-hidden="true"
    >
      {normalized === "AVAX" ? <AvaxIcon /> : null}
      {normalized === "USDC" ? <UsdcIcon /> : null}
      {normalized === "USDT" ? <UsdtIcon /> : null}
      {normalized !== "AVAX" && normalized !== "USDC" && normalized !== "USDT" ? (
        <span className="text-[10px] font-bold text-slatecopy-muted">
          {asset.slice(0, 3)}
        </span>
      ) : null}
    </span>
  );
}

function AvaxIcon() {
  return (
    <svg viewBox="0 0 8382 8382" className="h-full w-full">
      <circle cx="4191" cy="4191" r="4191" fill="#fff" />
      <path
        d="M8384 4191c0,2316 -1877,4193 -4193,4193 -2316,0 -4193,-1877 -4193,-4193 0,-2316 1877,-4193 4193,-4193 2316,0 4193,1877 4193,4193zm-5381 1669l0 0 -814 0c-171,0 -255,0 -307,-33 -56,-36 -90,-96 -94,-162 -3,-61 39,-135 124,-283l2009 -3542c85,-150 129,-226 183,-253 59,-30 129,-30 187,0 55,28 98,103 183,253l413 721 2 4c92,161 139,243 160,329 23,94 23,193 0,286 -21,87 -67,169 -161,333l-1055 1866 -3 5c-93,163 -140,245 -205,307 -71,68 -157,117 -250,145 -86,24 -181,24 -373,24zm2055 0l0 0 1166 0c172,0 259,0 310,-34 56,-36 91,-97 94,-163 3,-59 -38,-130 -119,-270 -3,-5 -6,-10 -8,-15l-584 -999 -7 -11c-82,-139 -124,-209 -177,-236 -59,-30 -128,-30 -186,0 -54,28 -97,101 -182,248l-582 999 -2 3c-85,147 -128,221 -125,281 4,66 38,127 94,163 50,33 137,33 309,33z"
        fill="#E84142"
        fillRule="evenodd"
        clipRule="evenodd"
      />
    </svg>
  );
}

function UsdcIcon() {
  return (
    <svg viewBox="0 0 96 96" className="h-full w-full" fill="none">
      <path
        d="M48 95C73.9574 95 95 73.9574 95 48C95 22.0426 73.9574 1 48 1C22.0426 1 1 22.0426 1 48C1 73.9574 22.0426 95 48 95Z"
        fill="#0B53BF"
      />
      <path
        d="M56.4609 13.7778V19.8291C68.5341 23.4716 77.3759 34.6928 77.3759 47.9997C77.3759 61.3066 68.5341 72.5278 56.4609 76.1703V82.2216C71.8534 78.4616 83.2509 64.5672 83.2509 47.9997C83.2509 31.4322 71.8534 17.5378 56.4609 13.7778Z"
        fill="#fff"
      />
      <path
        d="M18.625 47.9997C18.625 34.6928 27.4669 23.4716 39.54 19.8291V13.7778C24.1475 17.5378 12.75 31.4322 12.75 47.9997C12.75 64.5672 24.1475 78.4616 39.54 82.2216V76.1703C27.4669 72.5572 18.625 61.3066 18.625 47.9997Z"
        fill="#fff"
      />
      <path
        d="M60.6319 54.5506C60.6319 42.5362 41.8025 47.4713 41.8025 40.8325C41.8025 38.4531 43.7119 36.9256 47.3544 36.9256C51.7019 36.9256 53.2 39.0406 53.67 41.89H59.6625C59.1279 36.5426 56.0588 33.1662 50.9382 32.1604V27.4375H45.0632V31.9918C39.4534 32.7062 35.9275 35.973 35.9275 40.8325C35.9275 52.9056 54.7863 48.3819 54.7863 54.9031C54.7863 57.3706 52.4069 59.0156 48.3825 59.0156C43.1244 59.0156 41.3913 56.695 40.745 53.4931H34.8994C35.2781 59.3502 38.8897 63.0159 45.0632 63.9307V68.5625H50.9382V63.9923C56.9633 63.2139 60.6319 59.7089 60.6319 54.5506Z"
        fill="#fff"
      />
    </svg>
  );
}

function UsdtIcon() {
  return (
    <svg viewBox="0 0 800 800" className="h-full w-full">
      <circle cx="400" cy="400" r="400" fill="#009393" />
      <path
        d="M400.49 428.59c68.79 0 126.28-11.63 140.33-27.17-11.93-13.18-55.08-23.56-109.88-26.4v32.83c-9.81.51-20.01.76-30.46.76s-20.65-.25-30.48-.76v-32.83c-54.78 2.84-97.95 13.22-109.88 26.4 14.07 15.54 71.57 27.17 140.36 27.17ZM522.71 274.06v45.21h-91.77v31.35c64.46 3.35 112.83 17.13 113.19 33.62v34.38c-.36 16.49-48.73 30.24-113.19 33.6v76.94h-60.93v-76.94c-64.46-3.35-112.81-17.11-113.17-33.6v-34.38c.36-16.49 48.71-30.27 113.17-33.62v-31.35h-91.77v-45.21h244.48ZM242.15 202.11h322.16c7.7 0 14.79 4.05 18.63 10.63l93.85 161.16c4.86 8.36 3.42 18.91-3.52 25.68L414.93 651.76c-8.38 8.17-21.84 8.17-30.2 0L126.71 399.92c-7.09-6.94-8.43-17.79-3.2-26.19l100.33-161.49c3.91-6.28 10.85-10.12 18.32-10.12Z"
        fill="#fff"
        fillRule="evenodd"
        clipRule="evenodd"
      />
    </svg>
  );
}

function getFeedMovementTone(transfer) {
  if (transfer.type === "Accumulation" || transfer.type === "Smart Accumulation") {
    return "text-emerald-300";
  }

  if (transfer.type === "Distribution" || transfer.type === "Distribution Pressure") {
    return "text-avax-red";
  }

  if (transfer.type === "Treasury Movement" || transfer.type === "Whale Rotation") {
    return "text-amber-200";
  }

  if (transfer.type === "Bridged Asset Flow") {
    return "text-violet-200";
  }

  if (transfer.type === "Stablecoin Transfer" || transfer.type === "Exchange Movement") {
    return "text-slatecopy-primary";
  }

  if (transfer.type === "Liquidity Movement") {
    return "text-violet-200";
  }

  return isStableAsset(transfer.asset) ? "text-slatecopy-primary" : "text-sky-200";
}

function getIdentityName(transfer, side) {
  const label = side === "from" ? transfer.fromLabel : transfer.toLabel;
  const address = side === "from" ? transfer.from : transfer.to;

  if (
    !label ||
    ["Unknown Wallet", "Unknown Whale", "Smart Wallet", "Exchange Wallet"].includes(label) ||
    isRawContractLabel(label)
  ) {
    return formatAddress(address);
  }

  return label;
}

function isRawContractLabel(label = "") {
  return /(proxy|router|pair|pool|token|wrapped avax|gnosissafe|contract|erc20|wavax)/i.test(label);
}

function isStableAsset(asset = "") {
  return ["USDC", "USDT", "USDC.e", "DAI.e", "DAI"].includes(asset);
}

function WhaleSkeleton() {
  return (
    <div className="glass-panel min-h-0 rounded-[1.35rem] p-4 shadow-[0_0_48px_rgba(232,65,66,0.05)] sm:min-h-[280px] sm:rounded-3xl sm:p-5 xl:min-h-[292px] 2xl:min-h-[280px]">
      <div className="flex justify-between">
        <div className="skeleton h-7 w-32" />
        <div className="skeleton h-4 w-20" />
      </div>
      <div className="mt-5 space-y-3 sm:mt-7">
        <div className="skeleton h-9 w-44" />
        <div className="skeleton h-5 w-28" />
      </div>
      <div className="mt-5 space-y-3 border-t border-white/10 pt-4 sm:mt-7 sm:pt-5">
        <div className="flex items-center justify-between">
          <div className="skeleton h-3 w-16" />
          <div className="skeleton h-4 w-28" />
        </div>
        <div className="flex items-center justify-between">
          <div className="skeleton h-3 w-20" />
          <div className="skeleton h-4 w-32" />
        </div>
      </div>
    </div>
  );
}
