import { useEffect, useState } from "react";
import {
  useHighValueActivity,
  useWhaleIntelligence,
} from "./utils/useWhaleIntelligence.js";
import Navbar from "./components/Navbar.jsx";
import Footer from "./components/Footer.jsx";
import Hero from "./sections/Hero.jsx";
import LiveWhaleFeed from "./sections/LiveWhaleFeed.jsx";
import NativeAvaxWhales from "./sections/NativeAvaxWhales.jsx";
import RecentWhaleMovements from "./sections/RecentWhaleMovements.jsx";
import TopHoldersPage from "./pages/TopHoldersPage.jsx";

export default function App() {
  const [timeframe, setTimeframe] = useState("24h");
  const [route, setRoute] = useState(() => window.location.pathname);
  const whaleIntel = useWhaleIntelligence(timeframe);
  const highValueActivity = useHighValueActivity();
  const holdersLoading =
    whaleIntel.loading && !whaleIntel.data?.topAvaxHolders?.length;
  const nativeWhalesLoading =
    whaleIntel.loading && !whaleIntel.data?.nativeAvaxWhales?.length;
  const liveRefreshActive = whaleIntel.loading || whaleIntel.refreshing;
  const isHoldersPage = route === "/holders";

  useEffect(() => {
    const handlePopState = () => setRoute(window.location.pathname);
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  function navigate(target) {
    const url = new URL(target, window.location.origin);
    const nextPath = url.pathname;
    const nextHash = url.hash;
    const nextLocation = `${nextPath}${nextHash}`;

    if (`${window.location.pathname}${window.location.hash}` !== nextLocation) {
      window.history.pushState({}, "", nextLocation);
      setRoute(nextPath);
    }

    if (nextHash) {
      window.requestAnimationFrame(() => {
        document
          .querySelector(nextHash)
          ?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    } else {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  return (
    <main className="app-premium-shell min-h-screen overflow-hidden text-slatecopy-primary">
      <Navbar data={whaleIntel.data} onNavigate={navigate} />
      {isHoldersPage ? (
        <TopHoldersPage data={whaleIntel.data} loading={holdersLoading} />
      ) : (
        <>
          <Hero
            data={whaleIntel.data}
            loading={whaleIntel.loading}
            timeframe={timeframe}
            onTimeframeChange={setTimeframe}
            refreshing={liveRefreshActive}
            onNavigate={navigate}
          />
          <LiveWhaleFeed {...whaleIntel} />
          <NativeAvaxWhales data={whaleIntel.data} loading={nativeWhalesLoading} />
          <RecentWhaleMovements
            data={highValueActivity.data}
            loading={highValueActivity.loading}
          />
        </>
      )}
      <Footer />
    </main>
  );
}
