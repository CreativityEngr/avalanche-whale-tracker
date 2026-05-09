import { marketPulse } from "../constants/mockData.js";

export default function MarketPulseStrip() {
  return (
    <section id="pulse" className="section-shell py-8">
      <div className="grid gap-px overflow-hidden rounded-3xl border border-white/10 bg-white/10 sm:grid-cols-2 lg:grid-cols-4">
        {marketPulse.map((metric) => (
          <div key={metric.label} className="bg-ink-900/90 p-6">
            <p className="text-xs uppercase tracking-[0.22em] text-slatecopy-muted">
              {metric.label}
            </p>
            <div className="mt-4 flex items-end justify-between gap-3">
              <p className="text-2xl font-semibold text-white">
                {metric.value}
              </p>
              <span className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-xs font-semibold text-slatecopy-muted">
                {metric.delta}
              </span>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
