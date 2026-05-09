import { motion } from "framer-motion";

const navItems = ["Feed", "Pulse", "Chart", "Wallets"];

export default function Navbar() {
  return (
    <motion.header
      initial={{ y: -24, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ duration: 0.7, ease: "easeOut" }}
      className="fixed left-0 right-0 top-4 z-50 px-5"
    >
      <nav className="mx-auto flex max-w-6xl items-center justify-between rounded-full border border-white/10 bg-ink-950/70 px-4 py-3 shadow-glass backdrop-blur-2xl sm:px-6">
        <a href="#top" className="flex items-center gap-3">
          <span className="grid h-8 w-8 place-items-center rounded-full bg-avax-red text-sm font-black text-white">
            A
          </span>
          <span className="hidden text-sm font-semibold tracking-normal text-white sm:block">
            Avalanche Whale Tracker
          </span>
        </a>
        <div className="hidden items-center gap-6 md:flex">
          {navItems.map((item) => (
            <a
              key={item}
              href={`#${item.toLowerCase()}`}
              className="text-sm text-slatecopy-muted transition hover:text-white"
            >
              {item}
            </a>
          ))}
        </div>
        <a
          href="#feed"
          className="rounded-full border border-avax-red/40 bg-avax-red/10 px-4 py-2 text-sm font-semibold text-white transition hover:bg-avax-red/20"
        >
          Live feed
        </a>
      </nav>
    </motion.header>
  );
}
