import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { formatPrice } from "../utils/formatters.js";
import WhaleFinLogo from "./WhaleFinLogo.jsx";

const navItems = [
  { label: "Home", href: "/" },
  { label: "High Moves", href: "/#recent-high-movements" },
  { label: "Wallets", href: "/holders", route: true },
];

export default function Navbar({ data, onNavigate }) {
  const price = data?.price?.price;
  const change24h = data?.price?.change24h;
  const hasPrice = Number.isFinite(price) && price > 0;

  return (
    <motion.header
      initial={{ y: -24, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ duration: 0.7, ease: "easeOut" }}
      className="fixed left-0 right-0 top-3 z-50 px-3 sm:top-4 sm:px-5"
    >
      <nav className="mx-auto flex max-w-6xl items-center justify-between gap-2 rounded-full border border-white/10 bg-ink-950/78 px-3 py-3 shadow-glass backdrop-blur-2xl transition duration-300 hover:border-white/15 sm:gap-4 sm:px-5">
        <a
          href="/"
          onClick={(event) => {
            if (onNavigate) {
              event.preventDefault();
              onNavigate("/");
            }
          }}
          className="flex min-w-0 items-center gap-2.5 sm:gap-3"
        >
          <WhaleFinLogo className="h-10 w-10 shrink-0 sm:h-7 sm:w-7" />
          <span className="min-w-0 leading-tight text-white">
            <span className="block truncate text-sm font-semibold tracking-tight sm:hidden">
              Avalanche
            </span>
            <span className="block truncate text-xs font-medium text-slatecopy-muted sm:hidden">
              Whale Tracker
            </span>
            <span className="hidden text-sm font-semibold tracking-normal sm:block">
              Avalanche Whale Tracker
            </span>
          </span>
        </a>

        <div className="hidden items-center gap-5 lg:flex">
          <div className="flex items-center gap-5">
            {navItems.map((item) => (
              <a
                key={item.label}
                href={item.href}
                onClick={(event) => {
                  if (onNavigate) {
                    event.preventDefault();
                    onNavigate(item.href);
                  }
                }}
                className="text-sm text-slatecopy-muted transition duration-300 hover:text-white"
              >
                {item.label}
              </a>
            ))}
          </div>
          <MarketIndicator
            price={price}
            change24h={change24h}
            hasPrice={hasPrice}
          />
        </div>

        <div className="lg:hidden">
          <MarketIndicator
            compact
            price={price}
            change24h={change24h}
            hasPrice={hasPrice}
          />
        </div>

        <a
          href="/#feed"
          className="rounded-full border border-avax-red/40 bg-avax-red/10 px-3 py-2 text-sm font-semibold text-white transition duration-300 hover:border-avax-red/60 hover:bg-avax-red/20 hover:shadow-[0_0_28px_rgba(232,65,66,0.14)] sm:px-4"
        >
          Live feed
        </a>
      </nav>
    </motion.header>
  );
}

function MarketIndicator({ price, change24h, hasPrice, compact = false }) {
  const hasChange = hasPrice && Number.isFinite(change24h);
  const changeTone = change24h >= 0 ? "text-emerald-300" : "text-avax-red";
  const priceDirection = usePriceDirection(price);
  const isUp = priceDirection === "up";
  const isDown = priceDirection === "down";

  return (
    <motion.div
      animate={{
        boxShadow: isUp
          ? "0 0 30px rgba(52, 211, 153, 0.16)"
          : isDown
            ? "0 0 30px rgba(232, 65, 66, 0.18)"
            : "0 0 24px rgba(232, 65, 66, 0.08)",
        borderColor: isUp
          ? "rgba(52, 211, 153, 0.24)"
          : isDown
            ? "rgba(232, 65, 66, 0.28)"
            : "rgba(255, 255, 255, 0.1)",
      }}
      transition={{ duration: 0.85, ease: "easeOut" }}
      className={`flex items-center gap-2 rounded-full border bg-white/[0.035] py-2 text-xs ${compact ? "px-2.5" : "px-3"}`}
    >
      <span className="relative flex h-2 w-2">
        <motion.span
          animate={{
            scale: priceDirection ? [1, 1.85, 1] : 1,
            opacity: priceDirection ? [0.28, 0.48, 0.28] : 0.35,
            backgroundColor: isUp ? "#34D399" : "#E84142",
          }}
          transition={{ duration: 0.9, ease: "easeOut" }}
          className="absolute inline-flex h-full w-full rounded-full"
        />
        <motion.span
          animate={{ backgroundColor: isUp ? "#34D399" : "#E84142" }}
          transition={{ duration: 0.6, ease: "easeOut" }}
          className="relative inline-flex h-2 w-2 rounded-full"
        />
      </span>
      <span className="font-semibold text-white">AVAX</span>
      <motion.span
        animate={{
          color: isUp ? "#34D399" : isDown ? "#E84142" : "#94A3B8",
          textShadow: isUp
            ? "0 0 18px rgba(52, 211, 153, 0.28)"
            : isDown
              ? "0 0 18px rgba(232, 65, 66, 0.3)"
              : "0 0 0 rgba(0, 0, 0, 0)",
        }}
        transition={{ duration: 0.9, ease: "easeOut" }}
        className="font-medium tabular-nums text-slatecopy-muted"
      >
        {formatPrice(price)}
      </motion.span>
      {hasChange ? (
        <span className={`font-semibold tabular-nums ${changeTone}`}>
          {change24h >= 0 ? "+" : ""}
          {change24h.toFixed(2)}%
        </span>
      ) : hasPrice ? (
        <span className="font-semibold text-slatecopy-muted">
          &bull; Live
        </span>
      ) : null}
    </motion.div>
  );
}

function usePriceDirection(price) {
  const previousPrice = useRef(null);
  const timeoutRef = useRef(null);
  const [direction, setDirection] = useState(null);

  useEffect(() => {
    if (!Number.isFinite(price) || price <= 0) {
      return undefined;
    }

    if (previousPrice.current === null) {
      previousPrice.current = price;
      return undefined;
    }

    if (price === previousPrice.current) {
      return undefined;
    }

    setDirection(price > previousPrice.current ? "up" : "down");
    previousPrice.current = price;

    window.clearTimeout(timeoutRef.current);
    timeoutRef.current = window.setTimeout(() => {
      setDirection(null);
    }, 900);

    return () => {
      window.clearTimeout(timeoutRef.current);
    };
  }, [price]);

  return direction;
}


