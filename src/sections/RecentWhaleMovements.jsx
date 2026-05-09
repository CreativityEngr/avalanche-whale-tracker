import SectionHeader from "../components/SectionHeader.jsx";
import { recentMovements } from "../constants/mockData.js";
import { getTypeTone } from "../utils/formatters.js";

export default function RecentWhaleMovements() {
  return (
    <section className="section-shell py-24">
      <SectionHeader
        eyebrow="Recent movements"
        title="A quiet ledger of the latest high-value flow."
      />

      <div className="overflow-hidden rounded-3xl border border-white/10">
        <div className="grid grid-cols-[1.2fr_1fr_0.8fr_0.8fr] gap-4 bg-white/[0.04] px-5 py-4 text-xs uppercase tracking-[0.2em] text-slatecopy-muted max-md:hidden">
          <span>Type</span>
          <span>Wallet</span>
          <span>Value</span>
          <span>Time</span>
        </div>
        {recentMovements.map(([type, wallet, value, time]) => (
          <div
            key={`${type}-${wallet}-${time}`}
            className="grid gap-4 border-t border-white/10 px-5 py-5 md:grid-cols-[1.2fr_1fr_0.8fr_0.8fr]"
          >
            <span>
              <span
                className={`inline-flex rounded-full border px-3 py-1 text-xs font-semibold ${getTypeTone(
                  type,
                )}`}
              >
                {type}
              </span>
            </span>
            <span className="font-medium text-white">{wallet}</span>
            <span className="text-slatecopy-muted">{value}</span>
            <span className="text-slatecopy-muted">{time}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
