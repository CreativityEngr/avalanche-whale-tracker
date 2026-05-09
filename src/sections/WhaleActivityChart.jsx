import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import SectionHeader from "../components/SectionHeader.jsx";
import { activitySeries } from "../constants/mockData.js";

export default function WhaleActivityChart() {
  return (
    <section id="chart" className="section-shell py-24">
      <SectionHeader
        eyebrow="Whale activity chart"
        title="Inflow, outflow, and spike intensity in one calm view."
        description="A single premium chart keeps the page focused on directional whale pressure."
      />

      <div className="glass-panel h-[420px] rounded-3xl p-4 sm:p-6">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={activitySeries} margin={{ left: 0, right: 12 }}>
            <defs>
              <linearGradient id="inflow" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#34D399" stopOpacity={0.45} />
                <stop offset="95%" stopColor="#34D399" stopOpacity={0} />
              </linearGradient>
              <linearGradient id="outflow" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#E84142" stopOpacity={0.42} />
                <stop offset="95%" stopColor="#E84142" stopOpacity={0} />
              </linearGradient>
              <linearGradient id="spikes" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#93C5FD" stopOpacity={0.34} />
                <stop offset="95%" stopColor="#93C5FD" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
            <XAxis dataKey="time" stroke="#64748B" tickLine={false} axisLine={false} />
            <YAxis stroke="#64748B" tickLine={false} axisLine={false} width={36} />
            <Tooltip
              cursor={{ stroke: "rgba(248,250,252,0.18)" }}
              contentStyle={{
                background: "rgba(5, 8, 22, 0.92)",
                border: "1px solid rgba(255,255,255,0.1)",
                borderRadius: "18px",
                color: "#F8FAFC",
              }}
            />
            <Area
              type="monotone"
              dataKey="inflow"
              stroke="#34D399"
              fill="url(#inflow)"
              strokeWidth={2}
            />
            <Area
              type="monotone"
              dataKey="outflow"
              stroke="#E84142"
              fill="url(#outflow)"
              strokeWidth={2}
            />
            <Area
              type="monotone"
              dataKey="spikes"
              stroke="#93C5FD"
              fill="url(#spikes)"
              strokeWidth={2}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}
