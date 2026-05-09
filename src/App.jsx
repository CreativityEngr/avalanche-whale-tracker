import Navbar from "./components/Navbar.jsx";
import Footer from "./components/Footer.jsx";
import Hero from "./sections/Hero.jsx";
import LiveWhaleFeed from "./sections/LiveWhaleFeed.jsx";
import MarketPulseStrip from "./sections/MarketPulseStrip.jsx";
import WhaleActivityChart from "./sections/WhaleActivityChart.jsx";
import SmartWalletSpotlight from "./sections/SmartWalletSpotlight.jsx";
import RecentWhaleMovements from "./sections/RecentWhaleMovements.jsx";

export default function App() {
  return (
    <main className="min-h-screen overflow-hidden bg-ink-950 text-slatecopy-primary">
      <Navbar />
      <Hero />
      <LiveWhaleFeed />
      <MarketPulseStrip />
      <WhaleActivityChart />
      <SmartWalletSpotlight />
      <RecentWhaleMovements />
      <Footer />
    </main>
  );
}
