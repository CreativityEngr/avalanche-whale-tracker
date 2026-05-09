export const marketPulse = [
  { label: "AVAX price", value: "$38.42", delta: "+2.8%" },
  { label: "Whale sentiment", value: "Accumulating", delta: "Bullish" },
  { label: "24h whale volume", value: "$184.7M", delta: "+18.4%" },
  { label: "Largest transfer", value: "$12.8M", delta: "C-Chain" },
];

export const whaleTransfers = [
  {
    id: "0x9f2a",
    type: "Accumulation",
    avaxAmount: 332000,
    usdValue: 12755440,
    sender: "0x71A2...8E1B",
    receiver: "0xC04D...91F2",
    timestamp: "2 min ago",
    label: "Institutional custody",
    txUrl: "https://snowtrace.io/tx/0x9f2a",
  },
  {
    id: "0x41bc",
    type: "Internal Movement",
    avaxAmount: 148500,
    usdValue: 5705370,
    sender: "0x8dA9...7B0C",
    receiver: "0x19F0...AA42",
    timestamp: "6 min ago",
    label: "Smart wallet cluster",
    txUrl: "https://snowtrace.io/tx/0x41bc",
  },
  {
    id: "0xa882",
    type: "Distribution",
    avaxAmount: 92400,
    usdValue: 3549408,
    sender: "0xB81C...990E",
    receiver: "0x77E4...1D01",
    timestamp: "14 min ago",
    label: "Exchange deposit",
    txUrl: "https://snowtrace.io/tx/0xa882",
  },
];

export const activitySeries = [
  { time: "00:00", inflow: 24, outflow: 18, spikes: 8 },
  { time: "03:00", inflow: 34, outflow: 21, spikes: 14 },
  { time: "06:00", inflow: 28, outflow: 32, spikes: 11 },
  { time: "09:00", inflow: 76, outflow: 29, spikes: 42 },
  { time: "12:00", inflow: 58, outflow: 44, spikes: 28 },
  { time: "15:00", inflow: 92, outflow: 38, spikes: 51 },
  { time: "18:00", inflow: 69, outflow: 61, spikes: 36 },
  { time: "21:00", inflow: 84, outflow: 46, spikes: 47 },
];

export const walletSpotlights = [
  {
    title: "Top Accumulator",
    wallet: "0xC04D...91F2",
    value: "+332K AVAX",
    context: "Cluster increased exposure across three large inbound transfers.",
  },
  {
    title: "Most Active Whale",
    wallet: "0x19F0...AA42",
    value: "18 tx",
    context: "High-frequency internal routing with no exchange exit detected.",
  },
  {
    title: "Largest Transfer",
    wallet: "0x71A2...8E1B",
    value: "$12.8M",
    context: "Single C-Chain movement above the V1 whale threshold.",
  },
];

export const recentMovements = [
  ["Accumulation", "0xC04D...91F2", "$12.8M", "2 min ago"],
  ["Internal Movement", "0x19F0...AA42", "$5.7M", "6 min ago"],
  ["Distribution", "0x77E4...1D01", "$3.5M", "14 min ago"],
  ["Accumulation", "0xA91B...4C72", "$1.9M", "22 min ago"],
  ["Internal Movement", "0x04E8...F20A", "$1.2M", "31 min ago"],
];
