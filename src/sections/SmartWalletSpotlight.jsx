import { motion } from "framer-motion";
import SectionHeader from "../components/SectionHeader.jsx";
import { walletSpotlights } from "../constants/mockData.js";

export default function SmartWalletSpotlight() {
  return (
    <section id="wallets" className="section-shell py-24">
      <SectionHeader
        eyebrow="Smart wallet spotlight"
        title="Three wallets worth watching right now."
        description="Rotating intelligence cards for accumulator behavior, activity density, and transfer size."
      />

      <div className="grid gap-5 lg:grid-cols-3">
        {walletSpotlights.map((wallet, index) => (
          <motion.article
            key={wallet.title}
            initial={{ opacity: 0, y: 22 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: "-80px" }}
            transition={{ delay: index * 0.08, duration: 0.55 }}
            className="glass-panel rounded-3xl p-6"
          >
            <p className="text-xs uppercase tracking-[0.22em] text-slatecopy-muted">
              {wallet.title}
            </p>
            <p className="mt-6 text-3xl font-semibold text-white">
              {wallet.value}
            </p>
            <p className="mt-3 font-medium text-avax-red">{wallet.wallet}</p>
            <p className="mt-6 leading-7 text-slatecopy-muted">
              {wallet.context}
            </p>
          </motion.article>
        ))}
      </div>
    </section>
  );
}
