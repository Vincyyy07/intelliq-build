import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  BarChart3,
  Clock3,
  ListOrdered,
  PieChart as PieIcon,
  TrendingUp,
} from "lucide-react";
import { PanelHeading } from "@/components/ui";
import { analyticsService } from "@/services/analyticsService";

type Data = ReturnType<typeof analyticsService.summarize>;
const axis = {
  fontSize: 11,
  fill: "#7b7d90",
  fontFamily: "DM Sans, sans-serif",
};
const chartGrid = (
  <CartesianGrid strokeDasharray="3 4" vertical={false} stroke="#e9e9f1" />
);
const tip = (
  <Tooltip
    contentStyle={{
      border: "1px solid #e4e3ee",
      borderRadius: 8,
      fontSize: 12,
    }}
    cursor={{ fill: "#f4f3fc" }}
  />
);
export function QueueChart({ data }: { data: Data }) {
  return (
    <section className="panel chart-panel">
      <PanelHeading icon={ListOrdered} title="Queue length by counter" />
      <p>Customers currently waiting or called</p>
      <div className="chart-box">
        <ResponsiveContainer width="100%" height={200} minWidth={0}>
          <BarChart
            data={data.counters}
            margin={{ left: -22, right: 12, top: 10 }}
            accessibilityLayer
          >
            {chartGrid}
            <XAxis
              dataKey="name"
              tick={axis}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tick={axis}
              axisLine={false}
              tickLine={false}
              allowDecimals={false}
            />
            {tip}
            <Bar
              dataKey="queue"
              name="Customers"
              fill="#6856db"
              radius={[5, 5, 0, 0]}
              maxBarSize={38}
              isAnimationActive={false}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}
export function AnalyticsCharts({ data }: { data: Data }) {
  return (
    <div className="charts-grid">
      <QueueChart data={data} />
      <section className="panel chart-panel">
        <PanelHeading icon={TrendingUp} title="Customer arrivals by hour" />
        <p>Visits grouped by local arrival hour</p>
        <div className="chart-box">
          <ResponsiveContainer width="100%" height={200} minWidth={0}>
            <BarChart
              data={data.hours}
              margin={{ left: -22, right: 10 }}
              accessibilityLayer
            >
              {chartGrid}
              <XAxis
                dataKey="hour"
                interval={3}
                tick={axis}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tick={axis}
                allowDecimals={false}
                axisLine={false}
                tickLine={false}
              />
              {tip}
              <Bar
                dataKey="arrivals"
                name="Arrivals"
                fill="#9385ec"
                radius={[3, 3, 0, 0]}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
      <section className="panel chart-panel">
        <PanelHeading icon={PieIcon} title="Completed vs. missed" />
        <p>Final outcomes of visits in this period</p>
        <div className="chart-box">
          {data.outcomes.some((x) => x.value) ? (
            <ResponsiveContainer width="100%" height={215} minWidth={0}>
              <PieChart>
                <Pie
                  data={data.outcomes}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={48}
                  outerRadius={73}
                  paddingAngle={3}
                  isAnimationActive={false}
                >
                  {data.outcomes.map((d, i) => (
                    <Cell key={d.name} fill={i ? "#efb476" : "#6b60d8"} />
                  ))}
                </Pie>
                {tip}
                <Legend
                  iconType="circle"
                  iconSize={8}
                  wrapperStyle={{ fontSize: 12 }}
                />
              </PieChart>
            </ResponsiveContainer>
          ) : (
            <div className="chart-empty">
              No completed or missed visits in this period.
            </div>
          )}
        </div>
      </section>
      <section className="panel chart-panel">
        <PanelHeading icon={Clock3} title="Waiting-time trends" />
        <p>Average entry prediction and recorded wait, in minutes</p>
        <div className="chart-box">
          <ResponsiveContainer width="100%" height={215} minWidth={0}>
            <LineChart
              data={data.hours}
              margin={{ left: -22, right: 14, top: 12 }}
              accessibilityLayer
            >
              {chartGrid}
              <XAxis
                dataKey="hour"
                interval={3}
                tick={axis}
                axisLine={false}
                tickLine={false}
              />
              <YAxis tick={axis} axisLine={false} tickLine={false} />
              {tip}
              <Legend iconSize={9} wrapperStyle={{ fontSize: 11 }} />
              <Line
                dataKey="predicted"
                name="Predicted"
                type="monotone"
                stroke="#6553d9"
                strokeWidth={2.5}
                connectNulls
                isAnimationActive={false}
              />
              <Line
                dataKey="actual"
                name="Actual"
                type="monotone"
                stroke="#3a9d8d"
                strokeWidth={2}
                connectNulls
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </section>
      <section className="panel chart-panel chart-wide">
        <PanelHeading icon={BarChart3} title="Counter utilization" />
        <p>
          Recorded billing time as a percentage of elapsed time in the selected
          period
        </p>
        <div className="chart-box">
          <ResponsiveContainer
            width="100%"
            height={Math.max(145, data.counters.length * 36)}
            minWidth={0}
          >
            <BarChart
              layout="vertical"
              data={data.counters}
              margin={{ left: 12, right: 30 }}
              accessibilityLayer
            >
              <CartesianGrid
                horizontal={false}
                strokeDasharray="3 4"
                stroke="#e9e9f1"
              />
              <XAxis
                type="number"
                unit="%"
                tick={axis}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                type="category"
                dataKey="name"
                width={80}
                tick={axis}
                axisLine={false}
                tickLine={false}
              />
              {tip}
              <Bar
                dataKey="utilization"
                name="Utilization (%)"
                fill="#7c70dd"
                maxBarSize={16}
                radius={[0, 3, 3, 0]}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
    </div>
  );
}
