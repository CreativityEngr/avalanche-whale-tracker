import { motion } from "framer-motion";
import { whaleTransfers } from "../constants/mockData.js";
import { formatAvax, formatCompactCurrency } from "../utils/formatters.js";

export default function Hero() {
  const leadTransfer = whaleTransfers[0];

  return (
    <section
      id="top"
      className="relative flex min-h-screen items-center overflow-hidden bg-ink-950 pt-28"
    >
      <div className="absolute inset-0 bg-radial-red" />
      <div className="absolute inset-0 bg-cinematic-grid bg-[length:48px_48px] opacity-60" />
      <div className="absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-ink-950 to-transparent" />

      <div className="section-shell relative z-10 grid items-center gap-14 pb-20 lg:grid-cols-[1fr_0.84fr]">
        <motion.div
          initial={{ opacity: 0, y: 28 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, ease: "easeOut" }}
        >
          <p className="eyebrow">Avalanche whale intelligence</p>
          <h1 className="mt-6 max-w-4xl text-5xl font-semibold leading-tight tracking-normal text-white sm:text-6xl lg:text-7xl">
            Track Avalanche whale activity in real time.
          </h1>
          <p className="mt-7 max-w-2xl text-lg leading-8 text-slatecopy-muted sm:text-xl">
            Monitor major AVAX movements, smart money flows, and institutional
            wallet activity across the Avalanche ecosystem.
          </p>
          <div className="mt-10 flex flex-wrap gap-3">
            <a
              href="#feed"
              className="rounded-full bg-avax-red px-6 py-3 text-sm font-semibold text-white shadow-glow transition hover:bg-[#ff5253]"
            >
              View live feed
            </a>
            <a
              href="#chart"
              className="rounded-full border border-white/10 bg-white/[0.04] px-6 py-3 text-sm font-semibold text-white backdrop-blur-xl transition hover:bg-white/[0.08]"
            >
              Whale activity
            </a>
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: 0.15, duration: 0.8, ease: "easeOut" }}
          className="relative"
        >
          <div className="glass-panel rounded-[2rem] p-5">
            <div className="rounded-[1.5rem] border border-white/10 bg-ink-900/70 p-5">
              <div className="flex items-center justify-between border-b border-white/10 pb-5">
                <div>
                  <p className="text-xs uppercase tracking-[0.2em] text-slatecopy-muted">
                    Live threshold
                  </p>
                  <p className="mt-2 text-2xl font-semibold text-white">
                    $100,000+
                  </p>
                </div>
                <div className="rounded-full border border-avax-red/30 bg-avax-red/10 px-3 py-1 text-xs font-semibold text-avax-red">
                  C-Chain
                </div>
              </div>

              <div className="py-6">
                <p className="text-sm text-slatecopy-muted">
                  Largest movement detected
                </p>
                <p className="mt-3 text-4xl font-semibold text-white">
                  {formatAvax(leadTransfer.avaxAmount)}
                </p>
                <p className="mt-2 text-lg text-slatecopy-muted">
                  {formatCompactCurrency(leadTransfer.usdValue)}
                </p>
              </div>

              <div className="space-y-3">
                {whaleTransfers.map((transfer) => (
                  <div
                    key={transfer.id}
                    className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/[0.035] p-4"
                  >
                    <div>
                      <p className="text-sm font-medium text-white">
                        {transfer.type}
                      </p>
                      <p className="mt-1 text-xs text-slatecopy-muted">
                        {transfer.sender} to {transfer.receiver}
                      </p>
                    </div>
                    <p className="text-sm font-semibold text-white">
                      {formatCompactCurrency(transfer.usdValue)}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
