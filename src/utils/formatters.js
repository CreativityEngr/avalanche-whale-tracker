export function formatCompactCurrency(value = 0) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

export function formatThreshold(value = 50000) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: "compact",
    maximumFractionDigits: 0,
  }).format(value);
}

export function formatPrice(value) {
  if (!Number.isFinite(value) || value <= 0) {
    return "--";
  }

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatAvax(value = 0) {
  return `${new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value)} AVAX`;
}

export function formatTokenAmount(value = 0, asset = "AVAX") {
  return `${new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: value >= 1000 ? 1 : 2,
  }).format(value)} ${asset || "TOKEN"}`;
}

export function formatAddress(address = "") {
  if (!address || address.length < 12) {
    return address || "Scanning";
  }

  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

export function formatRelativeTime(timestamp) {
  if (!timestamp) {
    return "Live";
  }

  const seconds = Math.max(1, Math.floor((Date.now() - new Date(timestamp)) / 1000));
  if (seconds < 60) {
    return `${seconds}s ago`;
  }

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes}m ago`;
  }

  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }

  const days = Math.floor(hours / 24);
  if (days < 30) {
    return `${days}d ago`;
  }

  const months = Math.floor(days / 30);
  if (months < 12) {
    return `${months}mo ago`;
  }

  return `${Math.floor(months / 12)}y ago`;
}

export function getTypeTone(type) {
  const tones = {
    Accumulation: "text-emerald-300 bg-emerald-400/10 border-emerald-300/20",
    "Smart Accumulation": "text-emerald-300 bg-emerald-400/10 border-emerald-300/20",
    Distribution: "text-avax-red bg-avax-red/10 border-avax-red/25",
    "Distribution Pressure": "text-avax-red bg-avax-red/10 border-avax-red/25",
    "Whale Rotation": "text-amber-200 bg-amber-300/10 border-amber-300/20",
    "Exchange Routing": "text-sky-300 bg-sky-400/10 border-sky-300/20",
    "Exchange Movement": "text-slate-200 bg-white/5 border-white/10",
    "Stablecoin Transfer": "text-slate-200 bg-white/5 border-white/10",
    "Liquidity Movement": "text-violet-300 bg-violet-400/10 border-violet-300/20",
    "Smart Wallet Transfer": "text-sky-300 bg-sky-400/10 border-sky-300/20",
    "Treasury Movement": "text-amber-200 bg-amber-300/10 border-amber-300/20",
    "Whale Transfer": "text-cyan-300 bg-cyan-400/10 border-cyan-300/20",
    "Bridged Asset Flow": "text-violet-300 bg-violet-400/10 border-violet-300/20",
  };

  return tones[type] || "text-slatecopy-muted bg-white/5 border-white/10";
}

export function getMovementTone(type) {
  if (type === "Accumulation" || type === "Smart Accumulation") {
    return "text-emerald-300";
  }

  if (type === "Distribution" || type === "Distribution Pressure") {
    return "text-avax-red";
  }

  return "text-white";
}
