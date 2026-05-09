import { motion } from "framer-motion";
import SectionHeader from "../components/SectionHeader.jsx";
import { whaleTransfers } from "../constants/mockData.js";
import {
  formatAvax,
  formatCompactCurrency,
  getTypeTone,
} from "../utils/formatters.js";

export default function LiveWhaleFeed() {
  return (
    <section id="feed" className="section-shell py-24">
      <SectionHeader
        eyebrow="Live whale feed"
        title="Major AVAX movements, stripped down to signal."
        description="A focused stream of high-value transfers above the V1 whale threshold."
      />

      <div className="grid gap-5 lg:grid-cols-3">
        {whaleTransfers.map((transfer, index) => (
          <motion.article
            key={transfer.id}
            initial={{ opacity: 0, y: 22 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: "-80px" }}
            transition={{ delay: index * 0.08, duration: 0.55 }}
            className="glass-panel rounded-3xl p-6"
          >
            <div className="flex items-center justify-between gap-4">
              <span
                className={`rounded-full border px-3 py-1 text-xs font-semibold ${getTypeTone(
                  transfer.type,
                )}`}
              >
                {transfer.type}
              </span>
              <span className="text-xs text-slatecopy-muted">
                {transfer.timestamp}
              </span>
            </div>

            <div className="mt-8">
              <p className="text-3xl font-semibold text-white">
                {formatAvax(transfer.avaxAmount)}
              </p>
              <p className="mt-2 text-lg text-slatecopy-muted">
                {formatCompactCurrency(transfer.usdValue)}
              </p>
            </div>

            <div className="mt-8 space-y-4 border-t border-white/10 pt-6">
              <AddressRow label="Sender" value={transfer.sender} />
              <AddressRow label="Receiver" value={transfer.receiver} />
              <AddressRow label="Label" value={transfer.label} />
            </div>

            <a
              href={transfer.txUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-6 inline-flex text-sm font-semibold text-white/90 transition hover:text-avax-red"
            >
              View transaction
            </a>
          </motion.article>
        ))}
      </div>
    </section>
  );
}

function AddressRow({ label, value }) {
  return (
    <div className="flex items-center justify-between gap-4 text-sm">
      <span className="text-slatecopy-muted">{label}</span>
      <span className="truncate text-right font-medium text-white">{value}</span>
    </div>
  );
}
