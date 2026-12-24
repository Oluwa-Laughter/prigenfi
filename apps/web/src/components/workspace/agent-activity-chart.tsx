"use client";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { CHART, ChartCard, LegendKeys } from "@/components/charts/chart-kit";
import { SignInPrompt } from "./sign-in-prompt";
import { useOwnerJson } from "./use-owner-json";

type Day = {
  date: string;
  proposed: number;
  approved: number;
  rejected: number;
  closed: number;
  linked: number;
};
type Timeline = { owner: { address: string; chainId: number }; days: Day[] };

// Fixed order: colour follows the series, never its rank.
const SERIES = [
  { key: "proposed", label: "Proposed", color: CHART.series[0] },
  { key: "approved", label: "Approved by you", color: CHART.series[1] },
  { key: "rejected", label: "Rejected by you", color: CHART.series[2] },
  { key: "closed", label: "Expired or withdrawn", color: CHART.series[3] },
] as const;

const dayLabel = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

/**
 * What agents proposed and what the owner decided, per day over 30 days,
 * from the owner's own records. Counts only: no amounts, trades or P&L.
 */
export function AgentActivityChart() {
  const { phase, data } = useOwnerJson<Timeline>("/api/activity/timeline");
  if (!data)
    return phase === "connect" ? null : (
      <section className="chart-card" aria-label="Agent activity">
        {phase === "sign-in" ? (
          <SignInPrompt phase={phase} what="see your agents' activity" />
        ) : (
          <p className="chart-empty">
            {phase === "loading"
              ? "Loading your agents' activity…"
              : "Agent activity is unavailable right now. Nothing is shown in its place."}
          </p>
        )}
      </section>
    );

  const days = data.days;
  const totals = Object.fromEntries(
    [...SERIES.map((s) => s.key), "linked" as const].map((key) => [
      key,
      days.reduce((sum, d) => sum + d[key], 0),
    ]),
  ) as Record<(typeof SERIES)[number]["key"] | "linked", number>;
  const any = SERIES.some((s) => totals[s.key] > 0);

  return (
    <ChartCard
      id="agent-activity"
      title="Agent activity"
      description="Proposals from your agents and your decisions, per day, last 30 days (UTC)."
      source="Your PrigenFi records"
      table={
        any ? (
          <table>
            <thead>
              <tr>
                <th scope="col">Day</th>
                {SERIES.map((s) => (
                  <th key={s.key} scope="col">
                    {s.label}
                  </th>
                ))}
                <th scope="col">Transactions linked</th>
              </tr>
            </thead>
            <tbody>
              {days
                .filter(
                  (d) =>
                    d.proposed + d.approved + d.rejected + d.closed + d.linked >
                    0,
                )
                .reverse()
                .map((d) => (
                  <tr key={d.date}>
                    <td>{dayLabel(d.date)}</td>
                    {SERIES.map((s) => (
                      <td key={s.key} className="numeric">
                        {d[s.key]}
                      </td>
                    ))}
                    <td className="numeric">{d.linked}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        ) : undefined
      }
    >
      <dl className="chart-totals">
        {SERIES.map((s) => (
          <div key={s.key}>
            <dt>
              <span
                className="chart-legend-key"
                style={{ background: s.color }}
                aria-hidden="true"
              />
              {s.label}
            </dt>
            <dd>{totals[s.key]}</dd>
          </div>
        ))}
        <div>
          <dt>Transactions you linked</dt>
          <dd>{totals.linked}</dd>
        </div>
      </dl>
      {any ? (
        <>
          <div className="chart-plot is-short">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={days}
                margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                barCategoryGap="30%"
              >
                <CartesianGrid stroke={CHART.grid} vertical={false} />
                <XAxis
                  dataKey="date"
                  tickFormatter={dayLabel}
                  tick={{ fill: CHART.inkSecondary, fontSize: 11 }}
                  axisLine={{ stroke: CHART.axis }}
                  tickLine={false}
                  minTickGap={24}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fill: CHART.inkSecondary, fontSize: 11 }}
                  width={28}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: CHART.grid, opacity: 0.6 }}
                  labelFormatter={(d) => dayLabel(String(d))}
                />
                {SERIES.map((s, i) => (
                  <Bar
                    key={s.key}
                    dataKey={s.key}
                    name={s.label}
                    stackId="decisions"
                    fill={s.color}
                    stroke={CHART.surface}
                    strokeWidth={2}
                    maxBarSize={18}
                    radius={i === SERIES.length - 1 ? [4, 4, 0, 0] : 0}
                    isAnimationActive={false}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
          <LegendKeys items={SERIES.map((s) => ({ ...s }))} />
        </>
      ) : (
        <p className="chart-empty">
          No proposals in the last 30 days.{" "}
          <Link href="/settings#prigenfi-agent" className="ws-text-link">
            Turn on the PrigenFi agent <ArrowUpRight size={14} />
          </Link>
        </p>
      )}
    </ChartCard>
  );
}
