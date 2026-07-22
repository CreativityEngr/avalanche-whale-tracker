import { motion } from "framer-motion";

const TIMEFRAMES = [
  { value: "24h", label: "24H" },
  { value: "7d", label: "7D" },
  { value: "30d", label: "30D" },
];

export default function TimeframeSwitcher({ value, onChange, loading, compact = false }) {
  const shellClass = compact
    ? "flex justify-start sm:justify-end"
    : "section-shell pb-4 pt-2";
  const wrapClass = compact ? "" : "flex justify-center";
  const buttonSize = compact ? "h-8 w-[3.15rem] text-xs" : "h-9 w-16 text-sm";
  const dotClass = compact ? "ml-0.5 mr-1.5" : "ml-1 mr-2";

  return (
    <section className={shellClass}>
      <div className={wrapClass}>
        <div className="relative flex items-center gap-0.5 rounded-full border border-white/10 bg-[#111827]/72 p-1 shadow-[0_0_34px_rgba(232,65,66,0.1),inset_0_1px_0_rgba(255,255,255,0.04)] backdrop-blur-2xl">
          {TIMEFRAMES.map((timeframe) => {
            const active = timeframe.value === value;

            return (
              <button
                key={timeframe.value}
                type="button"
                onClick={() => onChange(timeframe.value)}
                className={`relative rounded-full font-semibold tabular-nums transition duration-300 ${buttonSize} ${
                  active ? "text-white" : "text-slatecopy-muted hover:text-white"
                }`}
              >
                {active ? (
                  <motion.span
                    layoutId="timeframe-active"
                    className="absolute inset-0 rounded-full border border-avax-red/40 bg-avax-red/16 shadow-[0_0_24px_rgba(232,65,66,0.22)]"
                    transition={{ type: "spring", stiffness: 420, damping: 34 }}
                  />
                ) : null}
                <span className="relative z-10">{timeframe.label}</span>
              </button>
            );
          })}
          <span
            className={`${dotClass} h-1.5 w-1.5 rounded-full bg-avax-red transition duration-300 ${
              loading ? "opacity-95 shadow-[0_0_14px_rgba(232,65,66,0.6)]" : "opacity-75"
            }`}
          />
        </div>
      </div>
    </section>
  );
}
