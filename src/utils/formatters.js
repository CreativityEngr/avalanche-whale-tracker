export function formatCompactCurrency(value) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

export function formatAvax(value) {
  return `${new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value)} AVAX`;
}

export function getTypeTone(type) {
  const tones = {
    Accumulation: "text-emerald-300 bg-emerald-400/10 border-emerald-300/20",
    Distribution: "text-avax-red bg-avax-red/10 border-avax-red/25",
    "Internal Movement": "text-sky-300 bg-sky-400/10 border-sky-300/20",
  };

  return tones[type] || "text-slatecopy-muted bg-white/5 border-white/10";
}
