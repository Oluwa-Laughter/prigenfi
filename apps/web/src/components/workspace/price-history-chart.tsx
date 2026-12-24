"use client";
import { useEffect, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type {
  MarketHistory,
  MarketHistoryRange,
} from "@prigenfi/shared/market-history";
import { priceUsd } from "@/lib/markets";
import {
  CHART,
  ChartCard,
  Segmented,
  signedPercent,
} from "@/components/charts/chart-kit";

const RANGES = [
  { id: "24h", label: "24 hours" },
  { id: "7d", label: "7 days" },
  { id: "30d", label: "30 days" },
] as const;

function timeLabel(t: number, range: MarketHistoryRange) {
  const d = new Date(t);
  return range === "30d"
    ? d.toLocaleDateString(undefined, { month: "short", day: "numeric" })
    : range === "7d"
      ? d.toLocaleDateString(undefined, { weekday: "short", hour: "2-digit" })
      : d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}
function compactPrice(v: number) {
  if (v >= 1000) return `$${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}K`;
  if (v >= 1) return `$${v.toFixed(2)}`;
  return `$${v.toPrecision(3)}`;
}

/**
 * Price history for one public pool. Data comes from /api/markets/history
 * (GeckoTerminal, fetched on the server). Gaps and failures stay visible.
 */
export function PriceHistoryChart({
  chain,
  pairAddress,
  base,
  baseAddress,
}: {
  chain: string;
  pairAddress: string;
  base: string;
  baseAddress: string;
}) {
  const [range, setRange] = useState<MarketHistoryRange>("7d");
  const [attempt, setAttempt] = useState(0);
  const [history, setHistory] = useState<MarketHistory | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "unavailable">(
    "loading",
  );

  useEffect(() => {
    void attempt;
    const controller = new AbortController();
    setState((s) => (s === "ready" ? "ready" : "loading"));
    fetch(
      `/api/markets/history?chain=${encodeURIComponent(chain)}&pair=${encodeURIComponent(pairAddress)}&token=${encodeURIComponent(baseAddress)}&range=${range}`,
      { signal: controller.signal },
    )
      .then((r) => {
        if (!r.ok) throw new Error("unavailable");
        return r.json() as Promise<MarketHistory>;
      })
      .then((data) => {
        setHistory(data);
        setState(data.points.length >= 2 ? "ready" : "unavailable");
      })
      .catch(() => {
        if (!controller.signal.aborted) setState("unavailable");
      });
    return () => controller.abort();
  }, [chain, pairAddress, baseAddress, range, attempt]);

  const points = history?.range === range ? history.points : [];
  const first = points[0];
  const last = points.at(-1);
  const change =
    first && last ? ((last.close - first.close) / first.close) * 100 : null;
  const label = RANGES.find((r) => r.id === range)?.label ?? "";

  return (
    <ChartCard
      id="price-history"
      title={`${base} price`}
      description={
        change !== null && last
          ? `${priceUsd(String(last.close))} now, ${signedPercent(change)} over ${label.toLowerCase()}.`
          : `Price in USD over ${label.toLowerCase()}.`
      }
      source={
        history?.fetchedAt
          ? `GeckoTerminal, fetched ${new Date(history.fetchedAt).toLocaleTimeString()}`
          : "GeckoTerminal"
      }
      controls={
        <Segmented
          label="Price history range"
          options={RANGES}
          value={range}
          onChange={setRange}
        />
      }
      table={
        points.length ? (
          <table>
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Close (USD)</th>
              </tr>
            </thead>
            <tbody>
              {[...points].reverse().map((p) => (
                <tr key={p.t}>
                  <td>{new Date(p.t).toLocaleString()}</td>
                  <td className="numeric">{priceUsd(String(p.close))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : undefined
      }
    >
      {state === "unavailable" ? (
        <p className="chart-empty">
          Price history is unavailable for this pool right now. Nothing is drawn
          in its place.
        </p>
      ) : (
        <div
          className="chart-plot"
          data-state={state}
          aria-busy={state === "loading"}
        >
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={points}
              margin={{ top: 12, right: 12, left: 4, bottom: 4 }}
            >
              <defs>
                <linearGradient id="price-wash" x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="0%"
                    stopColor={CHART.accent}
                    stopOpacity={0.14}
                  />
                  <stop
                    offset="100%"
                    stopColor={CHART.accent}
                    stopOpacity={0.02}
                  />
                </linearGradient>
              </defs>
              <CartesianGrid stroke={CHART.grid} vertical={false} />
              <XAxis
                dataKey="t"
                type="number"
                domain={["dataMin", "dataMax"]}
                scale="time"
                tickFormatter={(t: number) => timeLabel(t, range)}
                tick={{ fill: CHART.inkSecondary, fontSize: 11 }}
                axisLine={{ stroke: CHART.axis }}
                tickLine={false}
                minTickGap={28}
              />
              <YAxis
                dataKey="close"
                domain={["auto", "auto"]}
                tickFormatter={compactPrice}
                tick={{ fill: CHART.inkSecondary, fontSize: 11 }}
                width={58}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                cursor={{ stroke: CHART.axis, strokeWidth: 1 }}
                labelFormatter={(t) => new Date(Number(t)).toLocaleString()}
                formatter={(v) => [priceUsd(String(v)), "Close"]}
              />
              <Area
                type="monotone"
                dataKey="close"
                stroke={CHART.accent}
                strokeWidth={2}
                fill="url(#price-wash)"
                activeDot={{ r: 5, stroke: CHART.surface, strokeWidth: 2 }}
                dot={false}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </ChartCard>
  );
}
