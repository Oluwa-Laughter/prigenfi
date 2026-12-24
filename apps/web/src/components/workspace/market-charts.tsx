"use client";
import { useState } from "react";
import { MarketPair, usd } from "@/lib/markets";
import {
  BarRows,
  type BarRow,
  ChartCard,
  Segmented,
  signedPercent,
} from "@/components/charts/chart-kit";

const WINDOWS = [
  { id: "m5", label: "5 min" },
  { id: "h1", label: "1 hour" },
  { id: "h6", label: "6 hours" },
  { id: "h24", label: "24 hours" },
] as const;
type Window = (typeof WINDOWS)[number]["id"];

const pairName = (p: MarketPair) =>
  `${p.base.slice(0, 10)}/${p.quote.slice(0, 10)}`;
const compactUsd = (v: number) =>
  usd(v, { notation: "compact", maximumFractionDigits: 1 });

function Table({ rows, valueLabel }: { rows: BarRow[]; valueLabel: string }) {
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">Pool</th>
          <th scope="col">{valueLabel}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <td>
              {r.label}
              {r.sublabel ? ` (${r.sublabel})` : ""}
            </td>
            <td className="numeric">{r.display}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Charts for one public market search, all from the same DEX Screener
 * snapshot as the table above: how prices moved over the provider's rolling
 * windows, and where volume and liquidity sit. Research only.
 */
export function MarketCharts({
  pairs,
  network,
  fetchedAt,
  compact = false,
}: {
  pairs: MarketPair[];
  network: string;
  fetchedAt?: string;
  compact?: boolean;
}) {
  const [span, setSpan] = useState<Window>("h24");
  const limit = compact ? 6 : 8;
  const source = `DEX Screener snapshot, ${network}${
    fetchedAt ? `, ${new Date(fetchedAt).toLocaleTimeString()}` : ""
  }`;
  const label = WINDOWS.find((w) => w.id === span)?.label ?? "";

  const moves: BarRow[] = pairs
    .filter((p) => typeof p.changes?.[span] === "number")
    .sort((a, b) => (b.changes?.[span] ?? 0) - (a.changes?.[span] ?? 0))
    .slice(0, limit)
    .map((p) => ({
      key: p.pairAddress,
      label: pairName(p),
      sublabel: p.dex,
      value: p.changes?.[span] ?? 0,
      display: signedPercent(p.changes?.[span] ?? 0),
    }));
  const ranked = (pick: (p: MarketPair) => number | null): BarRow[] =>
    pairs
      .filter((p) => (pick(p) ?? 0) > 0)
      .sort((a, b) => (pick(b) ?? 0) - (pick(a) ?? 0))
      .slice(0, 6)
      .map((p) => ({
        key: p.pairAddress,
        label: pairName(p),
        sublabel: p.dex,
        value: pick(p) ?? 0,
        display: compactUsd(pick(p) ?? 0),
      }));
  const volume = ranked((p) => p.volume24hUsd);
  const liquidity = ranked((p) => p.liquidityUsd);

  return (
    <div className={"market-chart-grid" + (compact ? " is-compact" : "")}>
      <ChartCard
        id="market-moves"
        title="How these markets moved"
        description={`Price change over the last ${label.toLowerCase()}, highest first. Blue rose, red fell.`}
        source={source}
        controls={
          <Segmented
            label="Price change window"
            options={WINDOWS}
            value={span}
            onChange={setSpan}
          />
        }
        table={<Table rows={moves} valueLabel={`Change, ${label}`} />}
      >
        {moves.length ? (
          <BarRows
            rows={moves}
            diverging
            ariaLabel={`Price change over ${label}`}
          />
        ) : (
          <p className="chart-empty">
            The provider gave no price change for this window.
          </p>
        )}
      </ChartCard>
      {!compact && (
        <>
          <ChartCard
            id="market-volume"
            title="24h market volume"
            description="Traded volume per pool, largest first. USD."
            source={source}
            table={<Table rows={volume} valueLabel="Volume, 24 hours" />}
          >
            {volume.length ? (
              <BarRows rows={volume} ariaLabel="24 hour volume by pool" />
            ) : (
              <p className="chart-empty">No volume data in this snapshot.</p>
            )}
          </ChartCard>
          <ChartCard
            id="market-liquidity"
            title="Pool liquidity mix"
            description="Liquidity per pool, deepest first. USD."
            source={source}
            table={<Table rows={liquidity} valueLabel="Liquidity" />}
          >
            {liquidity.length ? (
              <BarRows rows={liquidity} ariaLabel="Liquidity by pool" />
            ) : (
              <p className="chart-empty">No liquidity data in this snapshot.</p>
            )}
          </ChartCard>
        </>
      )}
    </div>
  );
}
