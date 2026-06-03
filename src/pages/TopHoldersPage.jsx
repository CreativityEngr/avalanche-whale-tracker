import TopAvaxHolders from "../sections/TopAvaxHolders.jsx";

export default function TopHoldersPage({ data, loading }) {
  return (
    <div className="relative min-h-screen overflow-hidden bg-ink-950 pt-28">
      <div className="absolute inset-0 bg-radial-red opacity-70" />
      <div className="absolute inset-0 bg-cinematic-grid bg-[length:48px_48px] opacity-40" />
      <div className="relative z-10">
        <TopAvaxHolders data={data} loading={loading} />
      </div>
    </div>
  );
}
